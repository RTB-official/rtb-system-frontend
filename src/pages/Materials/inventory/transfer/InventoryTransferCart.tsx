import { useEffect, useLayoutEffect, useRef } from "react";
import { ShoppingBasket, Trash2 } from "lucide-react";
import Button from "../../../../components/common/Button";
import Input from "../../../../components/common/Input";
import type { InventoryLocation } from "../../../../lib/inventoryApi";
import type { TransferEndpoint } from "./transferEndpoints";
import InventoryTransferCartItem from "./InventoryTransferCartItem";
import InventoryTransferDestinationPicker from "./InventoryTransferDestinationPicker";
import { trimNum, type CartLine, type TransferSummary } from "./useInventoryTransferCart";

/** 브라우저 하단 최소 여백 */
const BOTTOM_GAP_PX = 16;

const LIST_SCROLLBAR =
    "min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-300 hover:[&::-webkit-scrollbar-thumb]:bg-gray-400";

interface InventoryTransferCartProps {
    locations: InventoryLocation[];
    to: TransferEndpoint | null;
    lines: CartLine[];
    memo: string;
    summary: TransferSummary;
    routeError: string | null;
    canSubmit: boolean;
    submitting: boolean;
    onToChange: (endpoint: TransferEndpoint | null) => void;
    onMemoChange: (memo: string) => void;
    onClearLinesRequest: () => void;
    onRemoveLine: (key: string) => void;
    onChangeQuantity: (key: string, quantity: number) => void;
    onChangeQuantityText: (key: string, text: string) => void;
    onMax: (key: string) => void;
    onAcceptRevision?: (key: string) => void;
    resultAmbiguous?: boolean;
    onConfirmClick: () => void;
    onCancelClick: () => void;
}

function summaryCompact(summary: TransferSummary): string {
    if (summary.itemCount <= 0) return "0품목";
    const unitPart = summary.byUnit
        .map((u) => `${trimNum(u.quantity)} ${u.unit}`)
        .join(" / ");
    return `${summary.itemCount}품목 · ${unitPart}`;
}

export default function InventoryTransferCart({
    locations,
    to,
    lines,
    memo,
    summary,
    routeError,
    canSubmit,
    submitting,
    onToChange,
    onMemoChange,
    onClearLinesRequest,
    onRemoveLine,
    onChangeQuantity,
    onChangeQuantityText,
    onMax,
    onAcceptRevision,
    resultAmbiguous,
    onConfirmClick,
    onCancelClick,
}: InventoryTransferCartProps) {
    const inputsLocked = !!resultAmbiguous || submitting;
    const asideRef = useRef<HTMLElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const prevLineCountRef = useRef(0);

    /** 현재 상단 위치 → viewport 하단 16px 까지 max-height */
    useLayoutEffect(() => {
        const el = asideRef.current;
        if (!el) return;

        const updateMaxHeight = () => {
            const top = el.getBoundingClientRect().top;
            const available = window.innerHeight - top - BOTTOM_GAP_PX;
            el.style.maxHeight = `${Math.max(240, Math.floor(available))}px`;
        };

        updateMaxHeight();
        window.addEventListener("resize", updateMaxHeight);
        const scrollParent = el.closest(".overflow-y-auto");
        scrollParent?.addEventListener("scroll", updateMaxHeight, { passive: true });
        const ro =
            typeof ResizeObserver !== "undefined"
                ? new ResizeObserver(updateMaxHeight)
                : null;
        if (scrollParent) ro?.observe(scrollParent);

        return () => {
            window.removeEventListener("resize", updateMaxHeight);
            scrollParent?.removeEventListener("scroll", updateMaxHeight);
            ro?.disconnect();
        };
    }, []);

    useEffect(() => {
        const prev = prevLineCountRef.current;
        prevLineCountRef.current = lines.length;
        if (lines.length <= prev) return;
        const el = listRef.current;
        if (!el) return;
        requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight;
        });
    }, [lines.length]);

    return (
        <aside
            ref={asideRef}
            className="flex w-full flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white"
            data-inventory-transfer-cart
            data-testid="inventory-transfer-cart"
        >
            {/* 상단 고정 */}
            <div className="shrink-0 space-y-3 border-b border-gray-100 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                        <ShoppingBasket className="h-5 w-5 shrink-0 text-sky-600" />
                        <h2 className="truncate text-base font-semibold text-gray-900">
                            이동 바구니
                        </h2>
                    </div>
                    <span className="shrink-0 text-sm font-medium text-gray-500">
                        {summary.itemCount}품목
                    </span>
                </div>

                <div>
                    <InventoryTransferDestinationPicker
                        locations={locations}
                        value={to}
                        onChange={onToChange}
                        disabled={inputsLocked}
                    />
                </div>
            </div>

            {resultAmbiguous ? (
                <div
                    data-testid="inventory-transfer-ambiguous-banner"
                    className="mx-4 mt-3 shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900"
                >
                    이동 결과를 확인할 수 없습니다. 같은 내용으로만 다시 시도하세요.
                    수량·위치·메모 변경 및 바구니 비우기는 차단됩니다.
                </div>
            ) : null}

            <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-2.5">
                <p className="text-sm font-semibold text-gray-900">
                    선택 품목 {summary.itemCount}
                </p>
                <button
                    type="button"
                    onClick={onClearLinesRequest}
                    disabled={lines.length === 0 || inputsLocked}
                    className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800 disabled:opacity-40"
                >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    전체 비우기
                </button>
            </div>

            {/* 중앙 스크롤: 품목 카드 */}
            <div ref={listRef} className={`${LIST_SCROLLBAR} space-y-1.5 px-4 pb-2`}>
                {lines.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-200 px-3 py-6 text-center">
                        <ShoppingBasket className="h-7 w-7 text-gray-300" />
                        <p className="text-sm text-gray-500">이동할 공구·자재를 선택해 주세요.</p>
                    </div>
                ) : (
                    lines.map((line) => (
                        <InventoryTransferCartItem
                            key={line.key}
                            line={line}
                            disabled={inputsLocked}
                            onChangeQuantity={(q) => onChangeQuantity(line.key, q)}
                            onChangeQuantityText={(t) => onChangeQuantityText(line.key, t)}
                            onMax={() => onMax(line.key)}
                            onRemove={() => onRemoveLine(line.key)}
                            onAcceptRevision={
                                line.pendingRevision != null && onAcceptRevision
                                    ? () => onAcceptRevision(line.key)
                                    : undefined
                            }
                        />
                    ))
                )}
            </div>

            {/* 하단 고정 */}
            <div className="shrink-0 space-y-2.5 border-t border-gray-100 px-4 py-3">
                <Input
                    value={memo}
                    onChange={onMemoChange}
                    placeholder="이동 메모 (선택)"
                    className="!h-9 text-sm"
                    disabled={inputsLocked}
                />
                <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-gray-500">총 이동 수량</span>
                    <span className="font-semibold text-gray-900">{summaryCompact(summary)}</span>
                </div>
                {routeError && lines.length > 0 ? (
                    <p className="text-xs text-amber-700">{routeError}</p>
                ) : null}
                <div className="grid grid-cols-[7fr_3fr] gap-2">
                    <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        disabled={!canSubmit}
                        loading={submitting}
                        className="!bg-slate-900 hover:!bg-slate-800"
                        onClick={onConfirmClick}
                    >
                        이동 확정
                    </Button>
                    <Button
                        variant="outline"
                        size="lg"
                        fullWidth
                        disabled={submitting}
                        onClick={onCancelClick}
                    >
                        취소
                    </Button>
                </div>
            </div>
        </aside>
    );
}
