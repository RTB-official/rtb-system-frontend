import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    confirmInventoryTransfer,
    fetchInventoryItemDetail,
    inferInventoryTransferType,
    inventoryLocationTeamRoot,
    inventoryStockRef,
    resolveInventoryCategoryImagePath,
    resolveInventoryCategoryImageUrl,
    returnInventoryTransfer,
    type InventoryCategory,
    type InventoryItemDetail,
    type InventoryItemListRow,
    type InventoryLocation,
    type InventorySite,
    type InventoryStock,
    type InventoryTransferResult,
    type InventoryTransferScope,
} from "../../../../lib/inventoryApi";
import {
    deriveFromEndpointFromLines,
    encodeTransferEndpoint,
    endpointSite,
    formatStockLocationLabel,
    resolveDestination,
    stockMatchesFromEndpoint,
    type TransferEndpoint,
} from "./transferEndpoints";
import {
    ambiguousStorageKey,
    type AmbiguousTransferSnapshot,
    clearAmbiguousSnapshot,
    readAmbiguousSnapshot,
    writeAmbiguousSnapshot,
} from "./transferAmbiguousStore";

export type CartLine = {
    key: string;
    itemId: string;
    fromStockId: string;
    expectedRevision: number;
    name: string;
    spec: string;
    unit: string;
    /** 품목 사진(목록에서 카테고리로 이미 대체된 경우 포함) */
    thumbUrl: string | null;
    /** 카테고리(상위 상속 포함) 생김새. 품목 사진 없을 때·로드 실패 시 사용 */
    categoryThumbUrl: string | null;
    /** 주소를 미리 받지 않은 목록(재고 현황)에서 온 줄은 저장 경로로 보일 때 받는다 */
    thumbPath?: string | null;
    categoryThumbPath?: string | null;
    availableQty: number;
    quantity: number;
    /** 입력 중 표시용. 확정 수량은 quantity */
    qtyText?: string;
    fromLocationId: string | null;
    fromSlotCode: string;
    fromSite: InventorySite;
    fromLabel: string;
    error?: string;
    /** 재조회 후 새 revision 후보. 사용자 확인 전 적용하지 않음 */
    pendingRevision?: number;
    /** pendingRevision 적용 전 표시용 이전 보유 수량 */
    previousAvailableQty?: number;
};

export type TransferSummary = {
    itemCount: number;
    locationCount: number;
    lineCount: number;
    byUnit: Array<{ unit: string; quantity: number }>;
    label: string;
};

export type TransferCartAdapters = {
    fetchDetail?: (
        itemId: string,
        opts: { categories: [] }
    ) => Promise<InventoryItemDetail>;
    confirmTransfer?: typeof confirmInventoryTransfer;
    returnTransfer?: typeof returnInventoryTransfer;
};

function cartKey(itemId: string, fromStockId: string) {
    return `${itemId}|${fromStockId}`;
}

function defaultQty(available: number, unit: string): number {
    if (!(available > 0)) return 0;
    if (unit.toUpperCase() === "EA") return Math.min(1, Math.floor(available));
    return Math.min(1, available);
}

/** 표시용 소수 정리 (0.30000000000000004 방지) */
export function trimNum(n: number): string {
    if (!Number.isFinite(n)) return "0";
    if (Number.isInteger(n)) return String(n);
    const rounded = Math.round((n + Number.EPSILON) * 1e9) / 1e9;
    let s = String(rounded);
    if (/e/i.test(s)) s = rounded.toFixed(9);
    return s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function addDecimal(a: number, b: number): number {
    return Math.round((a + b) * 1e9) / 1e9;
}

export function parseQty(text: string, unit: string): number | null {
    const raw = String(text).replace(/,/g, "").trim();
    if (raw === "" || raw === "." || raw === "0.") return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n >= Number.POSITIVE_INFINITY) return null;
    if (unit.toUpperCase() === "EA" && n !== Math.trunc(n)) return null;
    return n;
}

/** 입력 중 허용: "", "0.", ".5", "1.2" 등 (EA는 숫자·빈값만) */
export function isQtyDraftAllowed(text: string, unit: string): boolean {
    const raw = String(text).replace(/,/g, "").trim();
    if (raw === "") return true;
    if (unit.toUpperCase() === "EA") return /^\d+$/.test(raw);
    return /^\d*\.?\d*$/.test(raw) && raw !== ".";
}

export function summarizeCart(lines: CartLine[]): TransferSummary {
    const itemIds = new Set(lines.map((l) => l.itemId));
    const locKeys = new Set(
        lines.map((l) => `${l.fromLocationId ?? "null"}|${l.fromSlotCode}`)
    );
    const byUnitMap = new Map<string, number>();
    for (const line of lines) {
        byUnitMap.set(line.unit, addDecimal(byUnitMap.get(line.unit) ?? 0, line.quantity));
    }
    const byUnit = [...byUnitMap.entries()].map(([unit, quantity]) => ({ unit, quantity }));
    const itemCount = itemIds.size;
    const locationCount = locKeys.size;
    let label = "0품목";
    if (itemCount > 0) {
        const unitPart = byUnit.map((u) => `${trimNum(u.quantity)} ${u.unit}`).join(" / ");
        label =
            locationCount > itemCount
                ? `${itemCount}품목 · ${locationCount}개 위치 · 총 ${unitPart}`
                : `${itemCount}품목 · 총 ${unitPart}`;
    }
    return { itemCount, locationCount, lineCount: lines.length, byUnit, label };
}

export function buildRequestFingerprint(input: {
    from: TransferEndpoint | null;
    to: TransferEndpoint | null;
    toSlotCode: string;
    memo: string;
    lines: Array<{
        fromStockId: string;
        itemId: string;
        expectedRevision: number;
        quantity: number;
        fromLocationId: string | null;
        fromSlotCode: string;
    }>;
}): string {
    const lines = [...input.lines]
        .map((l) => ({
            fromStockId: l.fromStockId,
            itemId: l.itemId,
            expectedRevision: l.expectedRevision,
            quantity: trimNum(l.quantity),
            fromLocationId: l.fromLocationId,
            fromSlotCode: l.fromSlotCode.trim(),
        }))
        .sort((a, b) =>
            `${a.fromStockId}|${a.quantity}`.localeCompare(`${b.fromStockId}|${b.quantity}`)
        );
    return JSON.stringify({
        from: input.from,
        to: input.to,
        toSlotCode: input.toSlotCode.trim(),
        memo: input.memo,
        lines,
    });
}

export function useInventoryTransferCart(options: {
    locations: InventoryLocation[];
    itemsById: Map<string, InventoryItemListRow>;
    categories?: InventoryCategory[];
    showError: (message: string) => void;
    showSuccess: (message: string) => void;
    adapters?: TransferCartAdapters;
    persistenceKey: { userKey: string; siteKey: string };
}) {
    const {
        locations,
        itemsById,
        categories = [],
        showError,
        showSuccess,
        adapters,
        persistenceKey,
    } = options;
    const fetchDetail = adapters?.fetchDetail ?? fetchInventoryItemDetail;
    const confirmFn = adapters?.confirmTransfer ?? confirmInventoryTransfer;
    const returnFn = adapters?.returnTransfer ?? returnInventoryTransfer;
    const { userKey, siteKey } = persistenceKey;

    const [enabled, setEnabled] = useState(false);
    const [from, setFromState] = useState<TransferEndpoint | null>(null);
    const [to, setToState] = useState<TransferEndpoint | null>(null);
    const [toSlotCode, setToSlotCodeState] = useState("");
    const [lines, setLines] = useState<CartLine[]>([]);
    const [memo, setMemoState] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
    const [swapConfirmOpen, setSwapConfirmOpen] = useState(false);
    const [abandonConfirmOpen, setAbandonConfirmOpen] = useState(false);

    const ambiguousPending = useRef<AmbiguousTransferSnapshot | null>(null);
    const [resultAmbiguous, setResultAmbiguous] = useState(false);
    const generationRef = useRef(0);
    const addingStockIds = useRef(new Set<string>());
    const submitLock = useRef(false);
    const restoredRef = useRef(false);

    const bumpGeneration = useCallback(() => {
        generationRef.current += 1;
        addingStockIds.current.clear();
    }, []);

    const guardAmbiguousMutation = useCallback(() => {
        if (submitLock.current) return true;
        if (!ambiguousPending.current) return false;
        showError("이동 결과가 확인될 때까지 같은 요청만 다시 시도할 수 있습니다.");
        return true;
    }, [showError]);

    const restore = useCallback((snap: AmbiguousTransferSnapshot) => {
        bumpGeneration();
        ambiguousPending.current = snap;
        setResultAmbiguous(true);
        setEnabled(true);
        setFromState(snap.from);
        setToState(snap.to);
        setToSlotCodeState(snap.toSlotCode);
        setMemoState(snap.memo);
        setLines(snap.lines);
        setConfirmOpen(false);
    }, [bumpGeneration]);

    useEffect(() => {
        if (restoredRef.current || !userKey) return;
        restoredRef.current = true;
        try {
            const snap = readAmbiguousSnapshot(userKey, siteKey);
            if (!snap) return;
            restore(snap);
            showError("이전에 결과가 확인되지 않은 이동 요청이 있습니다. 같은 요청으로 재시도하세요.");
        } catch {
            showError("이동 요청 저장소를 확인할 수 없습니다. 관리자에게 문의하세요.");
        }
    }, [restore, showError, siteKey, userKey]);

    const setFrom = useCallback(
        (endpoint: TransferEndpoint | null) => {
            if (guardAmbiguousMutation()) return;
            setFromState(endpoint);
            bumpGeneration();
        },
        [guardAmbiguousMutation, bumpGeneration]
    );
    const setTo = useCallback(
        (endpoint: TransferEndpoint | null) => {
            if (guardAmbiguousMutation()) return;
            setToState(endpoint);
        },
        [guardAmbiguousMutation]
    );
    const setToSlotCode = useCallback(
        (slot: string) => {
            if (guardAmbiguousMutation()) return;
            setToSlotCodeState(slot);
        },
        [guardAmbiguousMutation]
    );
    const setMemo = useCallback(
        (value: string) => {
            if (guardAmbiguousMutation()) return;
            setMemoState(value);
        },
        [guardAmbiguousMutation]
    );

    const summary = useMemo(() => summarizeCart(lines), [lines]);
    const selectedStockIds = useMemo(
        () => new Set(lines.map((l) => l.fromStockId)),
        [lines]
    );

    const clearLines = useCallback(() => {
        if (guardAmbiguousMutation()) return;
        bumpGeneration();
        setLines([]);
        setMemoState("");
    }, [bumpGeneration, guardAmbiguousMutation]);

    const removeLine = useCallback(
        (key: string) => {
            if (guardAmbiguousMutation()) return;
            setLines((prev) => prev.filter((l) => l.key !== key));
        },
        [guardAmbiguousMutation]
    );

    const setLineQuantity = useCallback(
        (key: string, quantity: number) => {
            if (guardAmbiguousMutation()) return;
            setLines((prev) =>
                prev.map((l) => {
                    if (l.key !== key) return l;
                    if (!(quantity > 0) || quantity > l.availableQty) {
                        return { ...l, error: "이동 수량을 확인해 주세요.", qtyText: undefined };
                    }
                    if (l.unit.toUpperCase() === "EA" && quantity !== Math.trunc(quantity)) {
                        return {
                            ...l,
                            error: "EA 단위는 정수만 입력할 수 있습니다.",
                            qtyText: undefined,
                        };
                    }
                    return {
                        ...l,
                        quantity,
                        qtyText: undefined,
                        error: undefined,
                    };
                })
            );
        },
        [guardAmbiguousMutation]
    );

    const setLineQuantityText = useCallback(
        (key: string, text: string) => {
            if (guardAmbiguousMutation()) return;
            setLines((prev) =>
                prev.map((l) => {
                    if (l.key !== key) return l;
                    if (!isQtyDraftAllowed(text, l.unit)) return l;
                    const parsed = parseQty(text, l.unit);
                    if (parsed == null) {
                        return {
                            ...l,
                            qtyText: text,
                            error:
                                text.trim() === "" || text.trim() === "0."
                                    ? undefined
                                    : "이동 수량을 확인해 주세요.",
                        };
                    }
                    if (parsed > l.availableQty) {
                        return {
                            ...l,
                            qtyText: text,
                            error: "보유 수량을 초과할 수 없습니다.",
                        };
                    }
                    return {
                        ...l,
                        quantity: parsed,
                        qtyText: text,
                        error: undefined,
                    };
                })
            );
        },
        [guardAmbiguousMutation]
    );

    const setMaxQuantity = useCallback(
        (key: string) => {
            if (guardAmbiguousMutation()) return;
            setLines((prev) =>
                prev.map((l) =>
                    l.key === key
                        ? {
                              ...l,
                              quantity: l.availableQty,
                              qtyText: undefined,
                              error: undefined,
                          }
                        : l
                )
            );
        },
        [guardAmbiguousMutation]
    );

    const buildLine = useCallback(
        (
            item: InventoryItemListRow | InventoryItemDetail,
            stock: InventoryStock,
            revision: number
        ): CartLine | null => {
            if (!(stock.quantity > 0)) return null;
            const qty = defaultQty(stock.quantity, item.unit);
            if (!(qty > 0)) return null;
            const fromSite =
                stock.locationSite ??
                (stock.locationId
                    ? locations.find((l) => l.id === stock.locationId)?.site
                    : item.site) ??
                item.site;
            const categoryThumbUrl = resolveInventoryCategoryImageUrl(
                categories,
                item.categoryId
            );
            return {
                key: cartKey(item.id, stock.id),
                itemId: item.id,
                fromStockId: stock.id,
                expectedRevision: revision,
                name: item.name,
                spec: item.spec,
                unit: item.unit,
                thumbUrl: item.thumbUrl,
                categoryThumbUrl,
                thumbPath: item.thumbPath ?? null,
                categoryThumbPath: resolveInventoryCategoryImagePath(
                    categories,
                    item.categoryId
                ),
                availableQty: stock.quantity,
                quantity: qty,
                fromLocationId: stock.locationId,
                fromSlotCode: stock.slotCode,
                fromSite,
                fromLabel: formatStockLocationLabel(stock, item.site, locations),
            };
        },
        [categories, locations]
    );

    const addStock = useCallback(
        async (itemId: string, stockId: string, quantity?: number) => {
            if (guardAmbiguousMutation()) return;
            if (addingStockIds.current.has(stockId)) return;
            const gen = generationRef.current;
            const listItem = itemsById.get(itemId);
            if (!listItem) {
                showError("품목을 찾을 수 없습니다.");
                return;
            }
            addingStockIds.current.add(stockId);
            try {
                const detail = await fetchDetail(itemId, { categories: [] });
                if (gen !== generationRef.current || !enabled) return;
                const stock = detail.stocks.find((s) => s.id === stockId);
                if (!stock || !(stock.quantity > 0)) {
                    showError("선택할 수 있는 재고가 없습니다.");
                    return;
                }
                if (from && !stockMatchesFromEndpoint(stock, detail.site, from, locations)) {
                    showError("출발지 범위에 없는 재고입니다. 출발지를 확인하세요.");
                    return;
                }
                const revision = inventoryStockRef(stock).revision;
                const line = buildLine(detail, stock, revision);
                if (!line) {
                    showError("이동 수량을 확인할 수 없습니다.");
                    return;
                }
                if (quantity != null && Number.isFinite(quantity) && quantity > 0) {
                    const isEa = line.unit.toUpperCase() === "EA";
                    let next = Math.min(quantity, line.availableQty);
                    if (isEa) next = Math.floor(next);
                    if (!(next > 0)) {
                        showError("이동 수량을 확인할 수 없습니다.");
                        return;
                    }
                    line.quantity = next;
                    line.qtyText = String(next);
                }
                if (gen !== generationRef.current || !enabled) return;
                setLines((prev) => {
                    if (prev.some((l) => l.fromStockId === stockId)) return prev;
                    return [...prev, line];
                });
            } catch (error) {
                if (gen === generationRef.current) {
                    showError(
                        error instanceof Error ? error.message : "재고를 불러오지 못했습니다."
                    );
                }
            } finally {
                addingStockIds.current.delete(stockId);
            }
        },
        [
            buildLine,
            enabled,
            fetchDetail,
            from,
            guardAmbiguousMutation,
            itemsById,
            locations,
            showError,
        ]
    );

    const toggleOrPickStocks = useCallback(
        (
            itemId: string,
            preferredStockId: string | null
        ): { action: "toggled" | "need_pick" | "none"; stocks: InventoryStock[] } => {
            if (ambiguousPending.current || submitLock.current) {
                showError(
                    "결과 미확인 상태에서는 품목을 추가·해제할 수 없습니다."
                );
                return { action: "none", stocks: [] };
            }
            const item = itemsById.get(itemId);
            if (!item) return { action: "none", stocks: [] };
            const positive = item.stocks.filter((s) => s.quantity > 0);
            const inScope = from
                ? positive.filter((s) => stockMatchesFromEndpoint(s, item.site, from, locations))
                : positive;
            if (inScope.length === 0) return { action: "none", stocks: [] };

            const toggleOff = (stockId: string) => {
                setLines((prev) => prev.filter((l) => l.fromStockId !== stockId));
            };

            if (preferredStockId) {
                const preferred = inScope.find((s) => s.id === preferredStockId);
                if (preferred) {
                    if (selectedStockIds.has(preferred.id)) {
                        toggleOff(preferred.id);
                        return { action: "toggled", stocks: [] };
                    }
                    if (addingStockIds.current.has(preferred.id)) {
                        return { action: "toggled", stocks: [] };
                    }
                    void addStock(itemId, preferred.id);
                    return { action: "toggled", stocks: [] };
                }
            }

            if (inScope.length === 1) {
                const only = inScope[0]!;
                if (selectedStockIds.has(only.id)) {
                    toggleOff(only.id);
                    return { action: "toggled", stocks: [] };
                }
                if (addingStockIds.current.has(only.id)) {
                    return { action: "toggled", stocks: [] };
                }
                void addStock(itemId, only.id);
                return { action: "toggled", stocks: [] };
            }

            const allSelected = inScope.every((s) => selectedStockIds.has(s.id));
            if (allSelected) {
                const ids = new Set(inScope.map((s) => s.id));
                setLines((prev) => prev.filter((l) => !ids.has(l.fromStockId)));
                return { action: "toggled", stocks: [] };
            }

            return { action: "need_pick", stocks: inScope };
        },
        [addStock, from, itemsById, locations, selectedStockIds, showError]
    );

    const linesMatchFrom = useCallback(
        (endpoint: TransferEndpoint | null, current: CartLine[]) => {
            if (!endpoint) return current.length === 0;
            return current.every((line) => {
                const stock: InventoryStock = {
                    id: line.fromStockId,
                    locationId: line.fromLocationId,
                    locationName: null,
                    locationSite: line.fromSite,
                    slotCode: line.fromSlotCode,
                    quantity: line.availableQty,
                    revision: line.expectedRevision,
                };
                const item = itemsById.get(line.itemId);
                return stockMatchesFromEndpoint(
                    stock,
                    item?.site ?? line.fromSite,
                    endpoint,
                    locations
                );
            });
        },
        [itemsById, locations]
    );

    const routeError = useMemo(() => {
        if (!to) return lines.length > 0 ? "도착지를 선택해 주세요." : null;
        const dest = resolveDestination(to);
        if (!dest) return "도착지는 실제 위치를 선택해 주세요.";
        if (lines.length === 0) return null;
        if (lines.some((l) => l.error || (l.qtyText != null && parseQty(l.qtyText, l.unit) == null))) {
            return "이동 수량을 확인해 주세요.";
        }
        const sites = new Set(lines.map((l) => l.fromSite));
        if (sites.size > 1) {
            return "출발 사이트가 다른 재고는 한 번에 이동할 수 없습니다. 사이트별로 나눠 이동해 주세요.";
        }
        const toSite = endpointSite(to, locations);
        let transferType: ReturnType<typeof inferInventoryTransferType> | null = null;
        for (const line of lines) {
            let nextType: ReturnType<typeof inferInventoryTransferType>;
            try {
                nextType = inferInventoryTransferType(
                    line.fromSite,
                    toSite,
                    inventoryLocationTeamRoot(locations, line.fromLocationId),
                    inventoryLocationTeamRoot(locations, dest.locationId)
                );
            } catch {
                return "지원하지 않는 이동 경로입니다.";
            }
            if (transferType && transferType !== nextType) {
                return "서로 다른 이동 유형이 섞여 있어 한 번에 처리할 수 없습니다. 같은 유형끼리 나눠 이동해 주세요.";
            }
            transferType = nextType;
            if (
                line.fromLocationId === dest.locationId &&
                line.fromSlotCode.trim() === toSlotCode.trim()
            ) {
                return "같은 위치와 슬롯으로는 이동할 수 없습니다.";
            }
        }
        const derivedFrom = deriveFromEndpointFromLines(lines, locations);
        if (
            derivedFrom &&
            encodeTransferEndpoint(derivedFrom) === encodeTransferEndpoint(to) &&
            !toSlotCode.trim()
        ) {
            return "출발지와 도착지가 같습니다.";
        }
        return null;
    }, [to, toSlotCode, lines, locations]);

    const canSubmit = !!userKey && (!routeError || resultAmbiguous) && !submitting && lines.length > 0;

    const requestSwap = useCallback(() => {
        if (guardAmbiguousMutation()) return;
        if (!from || !to) return;
        if (from.kind === "factory_all") {
            showError("공장 전체는 도착지로 바꿀 수 없습니다.");
            return;
        }
        if (to.kind === "factory_all") return;
        if (lines.length > 0) {
            setSwapConfirmOpen(true);
            return;
        }
        setFromState(to);
        setToState(from);
        bumpGeneration();
    }, [from, to, lines.length, showError, bumpGeneration, guardAmbiguousMutation]);

    const confirmSwap = useCallback(() => {
        if (guardAmbiguousMutation()) {
            setSwapConfirmOpen(false);
            return;
        }
        if (!from || !to) {
            setSwapConfirmOpen(false);
            return;
        }
        bumpGeneration();
        setLines([]);
        setMemoState("");
        setFromState(to);
        setToState(from);
        setSwapConfirmOpen(false);
    }, [bumpGeneration, from, to, guardAmbiguousMutation]);

    const requestEnable = useCallback(() => {
        setEnabled(true);
    }, []);

    const requestDisable = useCallback(() => {
        if (submitLock.current) return;
        if (ambiguousPending.current) {
            setAbandonConfirmOpen(true);
            return;
        }
        if (lines.length > 0) {
            setExitConfirmOpen(true);
            return;
        }
        bumpGeneration();
        setEnabled(false);
        clearLines();
    }, [bumpGeneration, clearLines, lines.length]);

    const confirmDisable = useCallback(() => {
        if (submitLock.current) return;
        if (ambiguousPending.current) {
            setExitConfirmOpen(false);
            setAbandonConfirmOpen(true);
            return;
        }
        bumpGeneration();
        setExitConfirmOpen(false);
        setEnabled(false);
        clearLines();
        setConfirmOpen(false);
        setSwapConfirmOpen(false);
    }, [bumpGeneration, clearLines]);

    const refreshLineErrors = useCallback(async () => {
        const gen = generationRef.current;
        const next = await Promise.all(
            lines.map(async (line) => {
                try {
                    const detail = await fetchDetail(line.itemId, { categories: [] });
                    if (gen !== generationRef.current) return line;
                    const stock = detail.stocks.find((s) => s.id === line.fromStockId);
                    if (!stock) {
                        return {
                            ...line,
                            error: "출발 재고를 찾을 수 없습니다. 최신 재고를 적용할 수 없습니다.",
                            availableQty: 0,
                            previousAvailableQty: line.availableQty,
                            pendingRevision: undefined,
                        };
                    }
                    const revision = inventoryStockRef(stock).revision;
                    const locChanged =
                        stock.locationId !== line.fromLocationId ||
                        stock.slotCode !== line.fromSlotCode;
                    const qtyChanged = stock.quantity < line.quantity;
                    const revChanged = revision !== line.expectedRevision;
                    if (!locChanged && !qtyChanged && !revChanged) {
                        return {
                            ...line,
                            availableQty: stock.quantity,
                            fromLabel: formatStockLocationLabel(stock, detail.site, locations),
                            error: undefined,
                            pendingRevision: undefined,
                            previousAvailableQty: undefined,
                        };
                    }
                    const reasons: string[] = [];
                    if (!stock.quantity || stock.quantity <= 0) reasons.push("재고가 없습니다");
                    else if (qtyChanged) reasons.push("보유 수량이 부족합니다");
                    if (locChanged) reasons.push("출발 위치가 변경되었습니다");
                    if (revChanged) reasons.push("재고가 변경되었습니다");
                    const canProposeRevision =
                        revChanged &&
                        stock.quantity > 0 &&
                        !locChanged;
                    return {
                        ...line,
                        availableQty: stock.quantity,
                        previousAvailableQty: line.availableQty,
                        // 위치/삭제는 표시만 갱신하고 revision 자동 제안하지 않음
                        fromLocationId: locChanged ? line.fromLocationId : stock.locationId,
                        fromSlotCode: locChanged ? line.fromSlotCode : stock.slotCode,
                        fromLabel: formatStockLocationLabel(
                            locChanged
                                ? {
                                      ...stock,
                                      locationId: line.fromLocationId,
                                      slotCode: line.fromSlotCode,
                                      quantity: stock.quantity,
                                  }
                                : stock,
                            detail.site,
                            locations
                        ),
                        error: reasons.join(". ") || "재고 상태를 확인해 주세요.",
                        pendingRevision: canProposeRevision ? revision : undefined,
                    };
                } catch {
                    return { ...line, error: "재고를 다시 조회하지 못했습니다." };
                }
            })
        );
        if (gen !== generationRef.current) return;
        const anyTagged = next.some((l) => l.error);
        if (!anyTagged) {
            setLines((prev) =>
                prev.map((l) => ({ ...l, error: "이동을 처리할 수 없습니다. 다시 확인해 주세요." }))
            );
            return;
        }
        setLines(next);
    }, [fetchDetail, lines, locations]);

    const acceptPendingRevision = useCallback(
        (key: string): { ok: boolean; message?: string; qtyClamped?: boolean } => {
            if (ambiguousPending.current) {
                return {
                    ok: false,
                    message:
                        "결과 미확인 상태에서는 요청 내용을 변경할 수 없습니다. 같은 내용으로만 다시 시도하세요.",
                };
            }
            const line = lines.find((l) => l.key === key);
            if (!line || line.pendingRevision == null) {
                return { ok: false, message: "적용할 재고 변경이 없습니다." };
            }
            if (!(line.availableQty > 0)) {
                return {
                    ok: false,
                    message: "보유 수량이 없어 최신 재고를 적용할 수 없습니다.",
                };
            }
            const qtyClamped = line.quantity > line.availableQty;
            setLines((prev) =>
                prev.map((l) =>
                    l.key === key
                        ? {
                              ...l,
                              expectedRevision: l.pendingRevision!,
                              pendingRevision: undefined,
                              previousAvailableQty: undefined,
                              error: undefined,
                              quantity: Math.min(l.quantity, l.availableQty),
                              qtyText: undefined,
                          }
                        : l
                )
            );
            return { ok: true, qtyClamped };
        },
        [lines]
    );

    type Draft = Pick<AmbiguousTransferSnapshot, "from" | "to" | "lines" | "memo" | "toSlotCode">;

    async function send(draft: Draft, quick: boolean): Promise<InventoryTransferResult | null> {
        if (submitLock.current || submitting || !userKey) return null;
        submitLock.current = true;
        setSubmitting(true);
        bumpGeneration();
        try {
            if (!navigator.locks) throw new Error("Web Locks unavailable");
            return await navigator.locks.request(
                ambiguousStorageKey(userKey, siteKey), { ifAvailable: true }, async lock => {
                    if (!lock) {
                        showError("다른 탭에서 위치이동을 처리 중입니다.");
                        return null;
                    }
                    return sendLocked(draft, quick);
                }
            );
        } catch {
            showError("이동 요청 저장소 또는 브라우저 잠금을 확인할 수 없습니다. 새로고침 후 관리자에게 문의하세요.");
            return null;
        } finally {
            setConfirmOpen(false);
            setSubmitting(false);
            submitLock.current = false;
        }
    }

    async function sendLocked(draft: Draft, quick: boolean) {
        const { from, to, lines, memo, toSlotCode } = draft;
        if (!from || !to || !lines.length) return null;
        const dest = resolveDestination(to);
        if (!dest) return null;
        const saved = readAmbiguousSnapshot(userKey, siteKey);
        const pending = ambiguousPending.current;
        if (saved?.requestId !== pending?.requestId) {
            if (saved) restore(saved);
            showError("다른 탭에서 요청 상태가 변경되었습니다. 새로고침 후 다시 확인하세요.");
            return null;
        }
        if (!saved && !linesMatchFrom(from, lines)) {
            showError("바구니 품목이 현재 출발지 범위와 맞지 않습니다.");
            return null;
        }
        const fingerprint = buildRequestFingerprint(draft);
        if (saved && (quick || saved.fingerprint !== fingerprint ||
            pending?.fingerprint !== fingerprint || buildRequestFingerprint(saved) !== fingerprint ||
            pending.transferType !== saved.transferType)) {
            showError("결과 미확인 상태에서는 최초 요청과 동일한 내용으로만 다시 시도할 수 있습니다.");
            return null;
        }
        const transferType = saved?.transferType ?? inferInventoryTransferType(
            lines[0].fromSite, endpointSite(to, locations),
            inventoryLocationTeamRoot(locations, lines[0].fromLocationId),
            inventoryLocationTeamRoot(locations, dest.locationId)
        );
        const requestId = saved?.requestId ?? crypto.randomUUID();
        const snapshot = {
            ...draft, requestId, fingerprint, transferType, userKey, siteKey,
            lockedAt: saved?.lockedAt ?? new Date().toISOString(),
        };
        writeAmbiguousSnapshot(snapshot);
        let result: InventoryTransferResult;
        try {
            const uniqueFromLocs = new Set(lines.map((l) => l.fromLocationId ?? "__null__"));
            let fromScope: InventoryTransferScope;
            let fromLocationId: string | null = null;
            if (uniqueFromLocs.size === 1) {
                const only = lines[0]!.fromLocationId;
                if (only == null) fromScope = "unlocated";
                else {
                    fromScope = "location";
                    fromLocationId = only;
                }
            } else {
                fromScope = "site";
            }

            const payloadLines = lines.map((l) => ({
                fromStockId: l.fromStockId,
                itemId: l.itemId,
                expectedRevision: l.expectedRevision,
                fromLocationId: l.fromLocationId,
                fromSlotCode: l.fromSlotCode,
                toLocationId: dest.locationId,
                toSlotCode: toSlotCode.trim(),
                quantity: l.quantity,
            }));

            result =
                transferType === "inbound"
                    ? await returnFn({
                          requestId,
                          toLocationId: dest.locationId,
                          memo,
                          lines: payloadLines.map((l) => ({
                              fromStockId: l.fromStockId,
                              itemId: l.itemId,
                              expectedRevision: l.expectedRevision,
                              fromLocationId: l.fromLocationId,
                              fromSlotCode: l.fromSlotCode,
                              quantity: l.quantity,
                              toSlotCode: l.toSlotCode,
                          })),
                      })
                    : await confirmFn({
                          requestId,
                          transferType,
                          fromScope,
                          fromLocationId,
                          toScope: dest.scope,
                          toLocationId: dest.locationId,
                          memo,
                          lines: payloadLines,
                      });

            if (!result?.transferId || !result.transferNo) throw new Error("전표 응답 누락");
        } catch (error) {
            const message = error instanceof Error ? error.message : "이동을 처리할 수 없습니다.";
            const code = (error as { code?: string })?.code;
            // Permission loss or an ID conflict during replay does not disprove
            // an earlier commit. Unknown errors always retain the original ID.
            const rejected = ["IV002","P0001","P0002","23514","22023"].includes(code ?? "") ||
                (!saved && code === "42501");
            if (!rejected) {
                restore(snapshot);
                showError(`결과를 확인할 수 없습니다. 같은 요청으로만 다시 시도하세요. 요청 ID: ${requestId}`);
            } else {
                clearAmbiguousSnapshot(userKey, siteKey, requestId);
                ambiguousPending.current = null;
                setResultAmbiguous(false);
                showError(message);
                if (quick) return null;
                const failStockIds = Array.isArray(
                    (error as { failStockIds?: unknown })?.failStockIds
                )
                    ? ((error as { failStockIds: string[] }).failStockIds)
                    : [];
                if (failStockIds.length > 0) {
                    setLines((prev) =>
                        prev.map((l) =>
                            failStockIds.includes(l.fromStockId)
                                ? { ...l, error: message }
                                : { ...l, error: undefined }
                        )
                    );
                } else {
                    await refreshLineErrors();
                }
            }
            return null;
        }
        clearAmbiguousSnapshot(userKey, siteKey, requestId);
        ambiguousPending.current = null;
        setResultAmbiguous(false);
        if (!quick) {
            showSuccess(`${summary.itemCount}품목의 위치이동이 완료되었습니다.\n전표번호 ${result.transferNo}`);
            setLines([]);
            setMemoState("");
            setEnabled(false);
        }
        return result;
    }

    function submit() {
        if (!canSubmit || !to) return null;
        const derivedFrom = deriveFromEndpointFromLines(lines, locations) ?? from;
        if (!derivedFrom) {
            showError("출발지를 확인할 수 없습니다. 품목을 다시 선택해 주세요.");
            return null;
        }
        return send({ from: derivedFrom, to, toSlotCode, memo, lines }, false);
    }

    async function submitSingle(item: InventoryItemDetail, stock: InventoryStock,
        target: string | null, quantity: number) {
        if (enabled || guardAmbiguousMutation()) return false;
        const line = buildLine(item, stock, inventoryStockRef(stock).revision);
        if (!line || !(quantity > 0 && quantity <= stock.quantity)) return false;
        const endpoint = (id: string | null): TransferEndpoint =>
            id ? { kind: "location", locationId: id } : { kind: "unlocated" };
        return !!(await send({
            from: endpoint(stock.locationId), to: endpoint(target), memo: "", toSlotCode: "",
            lines: [{ ...line, quantity }],
        }, true));
    }

    return {
        enabled,
        from,
        to,
        toSlotCode,
        lines,
        memo,
        summary,
        submitting,
        confirmOpen,
        exitConfirmOpen,
        swapConfirmOpen,
        abandonConfirmOpen,
        routeError,
        canSubmit,
        selectedStockIds,
        resultAmbiguous,
        setFrom,
        setTo,
        setToSlotCode,
        setMemo,
        setConfirmOpen,
        setExitConfirmOpen,
        setSwapConfirmOpen,
        setAbandonConfirmOpen,
        requestEnable,
        requestDisable,
        confirmDisable,
        submitSingle,
        requestId: ambiguousPending.current?.requestId,
        clearLines,
        removeLine,
        setLineQuantity,
        setLineQuantityText,
        setMaxQuantity,
        addStock,
        toggleOrPickStocks,
        requestSwap,
        confirmSwap,
        submit,
        acceptPendingRevision,
        refreshLineErrors,
        linesMatchFrom,
    };
}

export type InventoryTransferCartApi = ReturnType<typeof useInventoryTransferCart>;
