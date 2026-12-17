import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { InventoryLocation, InventoryStock, InventorySite } from "../../../../lib/inventoryApi";
import { formatStockLocationLabel } from "./transferEndpoints";

interface InventoryTransferStockPickerProps {
    open: boolean;
    itemName: string;
    itemSite: InventorySite;
    stocks: InventoryStock[];
    locations: InventoryLocation[];
    selectedStockIds: Set<string>;
    anchorRect: DOMRect | null;
    /** 모바일: 하단 시트 */
    mobile?: boolean;
    onPick: (stockId: string) => void;
    onClose: () => void;
}

export default function InventoryTransferStockPicker({
    open,
    itemName,
    itemSite,
    stocks,
    locations,
    selectedStockIds,
    anchorRect,
    mobile = false,
    onPick,
    onClose,
}: InventoryTransferStockPickerProps) {
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent | TouchEvent) => {
            if (ref.current?.contains(e.target as Node)) return;
            onClose();
        };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("touchstart", onDown);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("touchstart", onDown);
        };
    }, [open, onClose]);

    if (!open) return null;

    const list = (
        <ul className="max-h-56 space-y-1 overflow-y-auto">
            {stocks.map((stock) => {
                const selected = selectedStockIds.has(stock.id);
                return (
                    <li key={stock.id}>
                        <button
                            type="button"
                            onClick={() => onPick(stock.id)}
                            className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-sm ${
                                selected
                                    ? "bg-sky-50 text-sky-900 ring-1 ring-sky-300"
                                    : "hover:bg-gray-50"
                            }`}
                        >
                            <span className="min-w-0 truncate">
                                {formatStockLocationLabel(stock, itemSite, locations)}
                            </span>
                            <span className="shrink-0 tabular-nums font-semibold">
                                {stock.quantity}
                            </span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );

    if (mobile) {
        return createPortal(
            <>
                <button
                    type="button"
                    className="fixed inset-0 z-[95] bg-black/35"
                    aria-label="닫기"
                    onClick={onClose}
                />
                <div
                    ref={ref}
                    className="fixed inset-x-0 bottom-0 z-[96] max-h-[70dvh] rounded-t-2xl border border-gray-200 bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl"
                    role="dialog"
                    aria-label="출발 재고 선택"
                    data-testid="inventory-transfer-stock-picker"
                >
                    <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-gray-200" />
                    <p className="px-1 py-1.5 text-sm font-semibold text-gray-800">
                        {itemName} · 출발 위치 선택
                    </p>
                    {list}
                </div>
            </>,
            document.body
        );
    }

    const top = Math.min(
        (anchorRect?.bottom ?? 80) + 8,
        typeof window !== "undefined" ? window.innerHeight - 280 : 80
    );
    const left = Math.min(
        anchorRect?.left ?? 24,
        typeof window !== "undefined" ? window.innerWidth - 320 : 24
    );

    return (
        <div
            ref={ref}
            className="fixed z-[60] w-[300px] max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white p-2 shadow-lg"
            style={{ top, left }}
            role="dialog"
            aria-label="출발 재고 선택"
            data-testid="inventory-transfer-stock-picker"
        >
            <p className="px-2 py-1.5 text-xs font-semibold text-gray-700">
                {itemName} · 출발 위치 선택
            </p>
            {list}
        </div>
    );
}
