import { Minus, Plus, X } from "lucide-react";
import Button from "../../../../components/common/Button";
import Input from "../../../../components/common/Input";
import InventorySignedImage from "../InventorySignedImage";
import { trimNum, type CartLine } from "./useInventoryTransferCart";

interface InventoryTransferCartItemProps {
    line: CartLine;
    disabled?: boolean;
    onChangeQuantity: (quantity: number) => void;
    onChangeQuantityText: (text: string) => void;
    onMax: () => void;
    onRemove: () => void;
    onAcceptRevision?: () => void;
}

export default function InventoryTransferCartItem({
    line,
    disabled,
    onChangeQuantity,
    onChangeQuantityText,
    onMax,
    onRemove,
    onAcceptRevision,
}: InventoryTransferCartItemProps) {
    const atMin = line.quantity <= (line.unit.toUpperCase() === "EA" ? 1 : Number.EPSILON);
    const atMax = line.quantity >= line.availableQty;
    const step = line.unit.toUpperCase() === "EA" ? 1 : 0.1;
    const hasPending = line.pendingRevision != null;

    return (
        <div
            data-cart-line-stock={line.fromStockId}
            data-cart-line-item={line.itemId}
            className={`rounded-xl border bg-white p-2.5 ${
                line.error || hasPending
                    ? "border-red-300 bg-red-50/40"
                    : "border-gray-200"
            }`}
        >
            <div className="flex gap-2.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100">
                    {line.thumbUrl ? (
                        <InventorySignedImage
                            src={line.thumbUrl}
                            alt={line.name}
                            className="h-full w-full object-contain"
                        />
                    ) : (
                        <span className="text-[10px] text-gray-400">없음</span>
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-gray-900">{line.name}</p>
                            <p className="truncate text-xs font-medium text-orange-500">
                                {line.spec || "—"}
                            </p>
                        </div>
                        <button
                            type="button"
                            aria-label="장바구니에서 제거"
                            disabled={disabled}
                            onClick={onRemove}
                            className="min-h-10 min-w-10 rounded p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                    <p className="mt-0.5 text-[11px] text-gray-500">
                        {hasPending && line.previousAvailableQty != null ? (
                            <>
                                보유 {trimNum(line.previousAvailableQty)} →{" "}
                                {trimNum(line.availableQty)} {line.unit}
                            </>
                        ) : (
                            <>
                                보유 {trimNum(line.availableQty)} {line.unit}
                            </>
                        )}
                        {" · "}
                        {line.fromLabel}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5">
                        <button
                            type="button"
                            disabled={disabled || atMin || hasPending}
                            aria-label="수량 감소"
                            onClick={() => onChangeQuantity(Math.max(step, line.quantity - step))}
                            className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 text-gray-700 disabled:opacity-40"
                        >
                            <Minus className="h-3.5 w-3.5" />
                        </button>
                        <Input
                            value={line.qtyText ?? String(line.quantity)}
                            onChange={onChangeQuantityText}
                            disabled={disabled || hasPending}
                            className="!h-10 w-16 text-center text-sm"
                        />
                        <button
                            type="button"
                            disabled={disabled || atMax || hasPending}
                            aria-label="수량 증가"
                            onClick={() =>
                                onChangeQuantity(Math.min(line.availableQty, line.quantity + step))
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 text-gray-700 disabled:opacity-40"
                        >
                            <Plus className="h-3.5 w-3.5" />
                        </button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={disabled || atMax || hasPending}
                            onClick={onMax}
                            className="!px-2 text-xs text-sky-700"
                        >
                            전량
                        </Button>
                    </div>
                    {line.error ? (
                        <p className="mt-1 text-[11px] text-red-600">{line.error}</p>
                    ) : null}
                    {hasPending && onAcceptRevision ? (
                        <div className="mt-2 space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2">
                            <p className="text-[11px] text-amber-900">
                                재고가 변경되었습니다. 최신 보유량을 확인한 뒤 적용해 주세요.
                                {line.quantity > line.availableQty
                                    ? ` 적용 시 이동 수량이 ${trimNum(line.availableQty)} ${line.unit}로 조정됩니다.`
                                    : ""}
                            </p>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={disabled}
                                onClick={onAcceptRevision}
                                className="w-full !border-amber-300 !text-amber-900"
                            >
                                최신 재고 적용
                            </Button>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
