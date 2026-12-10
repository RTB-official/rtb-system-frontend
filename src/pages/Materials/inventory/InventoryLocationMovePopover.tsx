import { useEffect, useMemo, useRef, useState } from "react";
import Button from "../../../components/common/Button";
import Input from "../../../components/common/Input";
import {
    type InventoryLocation,
    type InventorySite,
    type InventoryStock,
} from "../../../lib/inventoryApi";
import { LocationCascadePicker } from "./InventoryItemForm";

export type InventoryStockMoveDraft = {
    id?: string;
    locationId: string | null;
    slotCode: string;
    quantity: number;
};

/** 일부 수량만 다른 위치로 옮길 때 재고 행 재구성 (잔량은 기존 위치 유지) */
export function buildSplitLocationStocks(
    stocks: InventoryStock[],
    sourceStockId: string,
    targetLocationId: string | null,
    moveQty: number
): InventoryStockMoveDraft[] {
    const source = stocks.find((s) => s.id === sourceStockId);
    if (!source) throw new Error("재고를 찾을 수 없습니다.");
    if (!Number.isFinite(moveQty) || moveQty <= 0) {
        throw new Error("옮길 수량을 확인해 주세요.");
    }
    if (moveQty > source.quantity) {
        throw new Error("옮길 수량이 현재 수량보다 많습니다.");
    }

    const srcLoc = source.locationId || null;
    const tgtLoc = targetLocationId || null;
    if (srcLoc === tgtLoc) {
        throw new Error("다른 위치를 선택해 주세요.");
    }

    const remaining = source.quantity - moveQty;
    const targetExisting = stocks.find(
        (s) => s.id !== sourceStockId && (s.locationId || null) === tgtLoc
    );

    const next: InventoryStockMoveDraft[] = [];

    for (const s of stocks) {
        if (s.id === sourceStockId) {
            if (remaining > 0) {
                next.push({
                    id: s.id,
                    locationId: srcLoc,
                    slotCode: s.slotCode,
                    quantity: remaining,
                });
            } else if (!targetExisting) {
                next.push({
                    id: s.id,
                    locationId: tgtLoc,
                    slotCode: "",
                    quantity: moveQty,
                });
            }
            continue;
        }
        if (targetExisting && s.id === targetExisting.id) {
            next.push({
                id: s.id,
                locationId: tgtLoc,
                slotCode: s.slotCode,
                quantity: s.quantity + moveQty,
            });
            continue;
        }
        next.push({
            id: s.id,
            locationId: s.locationId,
            slotCode: s.slotCode,
            quantity: s.quantity,
        });
    }

    if (remaining > 0 && !targetExisting) {
        next.push({
            locationId: tgtLoc,
            slotCode: "",
            quantity: moveQty,
        });
    }

    return next.filter((s) => s.quantity > 0);
}

interface InventoryLocationMovePopoverProps {
    open: boolean;
    onClose: () => void;
    locations: InventoryLocation[];
    preferredSite: InventorySite;
    /** 아이템의 전체 재고 (분할·병합 계산용) */
    stocks: InventoryStock[];
    sourceStock: InventoryStock;
    unit: string;
    disabled?: boolean;
    saving?: boolean;
    onConfirm: (nextStocks: InventoryStockMoveDraft[]) => void | Promise<void>;
}

export default function InventoryLocationMovePopover({
    open,
    onClose,
    locations,
    preferredSite,
    stocks,
    sourceStock,
    unit,
    disabled = false,
    saving = false,
    onConfirm,
}: InventoryLocationMovePopoverProps) {
    const panelRef = useRef<HTMLDivElement>(null);
    const initialSite =
        (sourceStock.locationId
            ? locations.find((l) => l.id === sourceStock.locationId)?.site
            : null) ?? preferredSite;

    const [site, setSite] = useState<InventorySite>(initialSite);
    const [locationId, setLocationId] = useState(sourceStock.locationId ?? "");
    const [qtyText, setQtyText] = useState(
        String(sourceStock.quantity > 0 ? 1 : 0)
    );
    const [error, setError] = useState("");

    useEffect(() => {
        if (!open) return;
        const nextSite =
            (sourceStock.locationId
                ? locations.find((l) => l.id === sourceStock.locationId)?.site
                : null) ?? preferredSite;
        setSite(nextSite);
        setLocationId(sourceStock.locationId ?? "");
        setQtyText(String(sourceStock.quantity > 0 ? 1 : 0));
        setError("");
    }, [open, sourceStock, locations, preferredSite]);

    useEffect(() => {
        if (!open) return;
        const onPointerDown = (e: MouseEvent | TouchEvent) => {
            const target = e.target as Node | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (
                target instanceof Element &&
                (target.closest("[data-location-badge]") ||
                    target.closest("[data-location-move-panel]"))
            ) {
                return;
            }
            onClose();
        };
        document.addEventListener("mousedown", onPointerDown);
        document.addEventListener("touchstart", onPointerDown);
        return () => {
            document.removeEventListener("mousedown", onPointerDown);
            document.removeEventListener("touchstart", onPointerDown);
        };
    }, [open, onClose]);

    const moveQty = Number(qtyText.replace(/,/g, ""));
    const remaining =
        sourceStock.quantity - (Number.isFinite(moveQty) ? moveQty : 0);
    const targetChanged =
        (locationId || null) !== (sourceStock.locationId || null);

    const hint = useMemo(() => {
        if (!targetChanged) return "다른 위치를 선택해 주세요.";
        if (!Number.isFinite(moveQty) || moveQty <= 0) {
            return "옮길 수량을 입력해 주세요.";
        }
        if (moveQty > sourceStock.quantity) {
            return `최대 ${sourceStock.quantity}${unit}까지 옮길 수 있습니다.`;
        }
        if (remaining > 0) {
            return `기존 위치에 ${remaining}${unit} 남고, 새 위치로 ${moveQty}${unit} 이동합니다.`;
        }
        return `전량(${moveQty}${unit})을 새 위치로 이동합니다.`;
    }, [targetChanged, moveQty, sourceStock.quantity, remaining, unit]);

    const canSubmit =
        !disabled &&
        !saving &&
        targetChanged &&
        Number.isFinite(moveQty) &&
        moveQty > 0 &&
        moveQty <= sourceStock.quantity;

    if (!open) return null;

    return (
        <div
            ref={panelRef}
            className="w-full shrink-0 border-b border-gray-200 bg-gray-50 px-4 py-3 sm:px-6"
            role="dialog"
            aria-label="보관 위치 변경"
            data-location-move-panel
        >
            <div className="mb-2.5 flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">
                        위치 바로 변경
                    </p>
                    <p className="mt-0.5 text-[11px] text-gray-500">
                        현재 {sourceStock.quantity}
                        {unit}
                        {sourceStock.locationName
                            ? ` · ${sourceStock.locationName}`
                            : ""}
                    </p>
                </div>
                <button
                    type="button"
                    className="rounded-md px-2 py-1 text-xs text-gray-400 hover:bg-white hover:text-gray-700"
                    onClick={onClose}
                >
                    닫기
                </button>
            </div>

            <LocationCascadePicker
                locations={locations}
                value={locationId}
                site={site}
                preferredSite={preferredSite}
                disabled={disabled || saving}
                onSiteChange={(next) => {
                    setSite(next);
                    setLocationId("");
                }}
                onChange={setLocationId}
            />

            <div className="mt-3">
                <Input
                    label={`옮길 수량 (${unit})`}
                    type="number"
                    min={1}
                    max={sourceStock.quantity}
                    value={qtyText}
                    onChange={(v) => {
                        setQtyText(v);
                        setError("");
                    }}
                    disabled={disabled || saving}
                />
                <p className="mt-1.5 text-[11px] leading-relaxed text-gray-500">
                    {hint}
                </p>
                {error ? (
                    <p className="mt-1 text-[11px] text-red-500">{error}</p>
                ) : null}
            </div>

            <div className="mt-3 flex justify-end gap-2">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={onClose}
                >
                    취소
                </Button>
                <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={!canSubmit}
                    loading={saving}
                    onClick={() => {
                        try {
                            const next = buildSplitLocationStocks(
                                stocks,
                                sourceStock.id,
                                locationId || null,
                                moveQty
                            );
                            void onConfirm(next);
                        } catch (e) {
                            setError(
                                e instanceof Error
                                    ? e.message
                                    : "위치를 변경하지 못했습니다."
                            );
                        }
                    }}
                >
                    적용
                </Button>
            </div>
        </div>
    );
}
