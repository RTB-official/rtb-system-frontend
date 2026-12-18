import { useEffect, useState } from "react";
import { Minus, Plus, X } from "lucide-react";
import Button from "../../../../components/common/Button";
import Chip from "../../../../components/ui/Chip";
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
    const categoryThumbUrl = line.categoryThumbUrl ?? null;
    const [primaryFailed, setPrimaryFailed] = useState(false);
    const [categoryFailed, setCategoryFailed] = useState(false);

    useEffect(() => {
        setPrimaryFailed(false);
        setCategoryFailed(false);
    }, [line.thumbUrl, categoryThumbUrl]);

    const primaryUrl = line.thumbUrl;
    const primaryPath = line.thumbPath ?? null;
    const categoryThumbPath = line.categoryThumbPath ?? null;
    // 주소가 없어도 저장 경로가 있으면 사진 부품이 보일 때 받아 온다
    const usePrimary = !!(primaryUrl || primaryPath) && !primaryFailed;
    const useCategory =
        !usePrimary &&
        !!(categoryThumbUrl || categoryThumbPath) &&
        (categoryThumbUrl ?? categoryThumbPath) !== (primaryUrl ?? primaryPath) &&
        !categoryFailed;
    const imageUrl = usePrimary ? primaryUrl : useCategory ? categoryThumbUrl : null;
    const imagePath = usePrimary ? primaryPath : useCategory ? categoryThumbPath : null;
    const imageKey = imageUrl ?? imagePath;

    return (
        <div
            data-cart-line-stock={line.fromStockId}
            data-cart-line-item={line.itemId}
            className={`relative rounded-[10px] border bg-white p-2 ${
                line.error || hasPending
                    ? "border-red-300 bg-red-50/40"
                    : "border-gray-200"
            }`}
        >
            <button
                type="button"
                aria-label="바구니에서 제거"
                disabled={disabled}
                onClick={onRemove}
                className="absolute right-1 top-1 z-10 flex h-8 w-8 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40"
            >
                <X className="h-3.5 w-3.5" />
            </button>

            <div className="flex min-h-[64px] items-center gap-2 pr-6">
                {/* 좌측: 품목 사진 56×64 */}
                <div className="flex h-16 w-14 shrink-0 items-center justify-center self-center overflow-hidden rounded-[6px] bg-gray-100">
                    {imageKey ? (
                        <InventorySignedImage
                            key={imageKey}
                            src={imageUrl}
                            storagePath={imagePath}
                            alt={line.name}
                            className="h-full w-full object-contain"
                            onLoadError={() => {
                                if (usePrimary) setPrimaryFailed(true);
                                else setCategoryFailed(true);
                            }}
                        />
                    ) : (
                        <span className="px-0.5 text-center text-[10px] leading-tight text-gray-400">
                            사진 없음
                        </span>
                    )}
                </div>

                {/* 중앙: 품목 정보 */}
                <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="truncate text-sm font-semibold leading-tight text-gray-900">
                        {line.name}
                    </p>
                    <p className="truncate text-xs font-medium leading-tight text-orange-500">
                        {line.spec || "—"}
                    </p>
                    <div className="flex min-w-0 items-center gap-1">
                        <Chip color="gray-400" variant="solid" size="sm" className="!shrink-0">
                            출발지
                        </Chip>
                        <span className="min-w-0 truncate text-[11px] leading-tight text-gray-600">
                            {line.fromLabel}
                        </span>
                    </div>
                    <p className="text-[11px] leading-tight text-gray-500">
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
                    </p>
                </div>

                {/* 우측: 연결형 수량 조절 + 전량 (세로 중앙) */}
                <div className="flex shrink-0 items-center self-center">
                    <div className="flex h-8 items-stretch overflow-hidden rounded-md border border-gray-200 bg-white sm:h-7">
                        <button
                            type="button"
                            disabled={disabled || atMin || hasPending}
                            aria-label="수량 감소"
                            onClick={() =>
                                onChangeQuantity(Math.max(step, line.quantity - step))
                            }
                            className="flex w-8 items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-40 sm:w-7"
                        >
                            <Minus className="h-3 w-3" />
                        </button>
                        <input
                            value={line.qtyText ?? String(line.quantity)}
                            onChange={(e) => onChangeQuantityText(e.target.value)}
                            disabled={disabled || hasPending}
                            inputMode="decimal"
                            aria-label="이동 수량"
                            className="w-8 border-x border-gray-200 bg-white px-0.5 text-center text-xs text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500/30 disabled:opacity-40 sm:w-7"
                        />
                        <button
                            type="button"
                            disabled={disabled || atMax || hasPending}
                            aria-label="수량 증가"
                            onClick={() =>
                                onChangeQuantity(
                                    Math.min(line.availableQty, line.quantity + step)
                                )
                            }
                            className="flex w-8 items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-40 sm:w-7"
                        >
                            <Plus className="h-3 w-3" />
                        </button>
                    </div>
                    <div className="mx-1 h-4 w-px shrink-0 bg-gray-200" aria-hidden />
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={disabled || atMax || hasPending}
                        onClick={onMax}
                        className="!h-8 shrink-0 !min-h-0 !px-1.5 !text-[11px] text-sky-700 sm:!h-7"
                    >
                        전량
                    </Button>
                </div>
            </div>

            {line.error ? (
                <p className="mt-1 text-[11px] text-red-600">{line.error}</p>
            ) : null}
            {hasPending && onAcceptRevision ? (
                <div className="mt-1.5 space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2">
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
    );
}
