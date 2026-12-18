import { useEffect, useState } from "react";
import { MapPin, Minus, Plus, ShoppingBasket } from "lucide-react";
import Button from "../../../../components/common/Button";
import BaseModal from "../../../../components/ui/BaseModal";
import InventorySignedImage from "../InventorySignedImage";
import { isQtyDraftAllowed, parseQty, trimNum } from "./useInventoryTransferCart";

export type TransferQtyPick = {
    itemId: string;
    stockId: string;
    name: string;
    spec: string;
    unit: string;
    maxQty: number;
    fromLabel: string;
    thumbUrl: string | null;
    categoryThumbUrl: string | null;
    /** 주소가 없을 때 보일 때 받을 저장 경로 */
    thumbPath?: string | null;
    categoryThumbPath?: string | null;
};

interface InventoryTransferQtyModalProps {
    pick: TransferQtyPick | null;
    onClose: () => void;
    onConfirm: (quantity: number) => void;
}

export default function InventoryTransferQtyModal({
    pick,
    onClose,
    onConfirm,
}: InventoryTransferQtyModalProps) {
    const maxQty = pick?.maxQty ?? 1;
    const unit = pick?.unit ?? "EA";
    const step = unit.toUpperCase() === "EA" ? 1 : 0.1;
    const [text, setText] = useState("1");
    const [primaryFailed, setPrimaryFailed] = useState(false);
    const [categoryFailed, setCategoryFailed] = useState(false);

    useEffect(() => {
        if (pick) {
            setText("1");
            setPrimaryFailed(false);
            setCategoryFailed(false);
        }
    }, [pick?.itemId, pick?.stockId, pick?.maxQty]);

    const quantity = parseQty(text, unit) ?? 0;
    const atMin = quantity <= (unit.toUpperCase() === "EA" ? 1 : Number.EPSILON);
    const atMax = quantity >= maxQty;
    const canConfirm = quantity > 0 && quantity <= maxQty;

    const primaryUrl = pick?.thumbUrl ?? null;
    const categoryThumbUrl = pick?.categoryThumbUrl ?? null;
    const primaryPath = pick?.thumbPath ?? null;
    const categoryThumbPath = pick?.categoryThumbPath ?? null;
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
        <BaseModal
            isOpen={!!pick}
            onClose={onClose}
            title={
                <div className="flex min-w-0 items-start gap-3 pr-1">
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-100">
                        {imageKey ? (
                            <InventorySignedImage
                                key={imageKey}
                                src={imageUrl}
                                storagePath={imagePath}
                                alt={pick?.name ?? ""}
                                className="h-full w-full object-contain"
                                onLoadError={() => {
                                    if (usePrimary) setPrimaryFailed(true);
                                    else setCategoryFailed(true);
                                }}
                            />
                        ) : (
                            <span className="px-1 text-center text-[10px] leading-tight text-gray-400">
                                사진 없음
                            </span>
                        )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1 pt-0.5">
                        <p className="truncate text-[15px] font-semibold leading-tight text-gray-900">
                            {pick?.name ?? ""}
                        </p>
                        <p className="truncate text-sm font-semibold leading-tight text-orange-500">
                            {pick?.spec?.trim() ? pick.spec : "—"}
                        </p>
                        {pick?.fromLabel ? (
                            <p className="flex min-w-0 items-center gap-1 text-xs text-gray-500">
                                <MapPin
                                    className="h-3.5 w-3.5 shrink-0 text-gray-400"
                                    aria-hidden
                                />
                                <span className="truncate">{pick.fromLabel}</span>
                            </p>
                        ) : null}
                    </div>
                </div>
            }
            maxWidth="max-w-[320px]"
            className="!gap-0 !rounded-2xl !p-4"
            footer={
                <Button
                    variant="primary"
                    size="lg"
                    fullWidth
                    disabled={!canConfirm}
                    icon={<ShoppingBasket className="h-5 w-5" aria-hidden />}
                    className="!h-11 min-h-11 !rounded-xl !bg-slate-900 hover:!bg-slate-800"
                    onClick={() => {
                        if (!canConfirm) return;
                        onConfirm(quantity);
                    }}
                >
                    담기
                </Button>
            }
        >
            <div className="-mx-0 border-t border-gray-100 pt-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-gray-900">이동 수량</p>
                    <p className="text-sm text-gray-500">
                        보유 {trimNum(maxQty)} {unit}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-label="수량 감소"
                        disabled={atMin}
                        onClick={() => {
                            const next = Math.max(step, quantity - step);
                            setText(trimNum(next));
                        }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-gray-50 text-gray-700 disabled:opacity-40"
                    >
                        <Minus className="h-4 w-4" />
                    </button>
                    <input
                        value={text}
                        inputMode="decimal"
                        aria-label="이동 수량"
                        onChange={(e) => {
                            const next = e.target.value;
                            if (!isQtyDraftAllowed(next, unit)) return;
                            setText(next);
                        }}
                        onBlur={() => {
                            const parsed = parseQty(text, unit);
                            if (parsed == null || parsed <= 0) {
                                setText("1");
                                return;
                            }
                            const clamped = Math.min(parsed, maxQty);
                            setText(
                                trimNum(
                                    unit.toUpperCase() === "EA"
                                        ? Math.floor(clamped)
                                        : clamped
                                )
                            );
                        }}
                        className="h-11 min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-2 text-center text-base font-semibold text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                    <button
                        type="button"
                        aria-label="수량 증가"
                        disabled={atMax}
                        onClick={() => {
                            const next = Math.min(maxQty, (quantity || 0) + step);
                            setText(trimNum(next));
                        }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
                    >
                        <Plus className="h-4 w-4" />
                    </button>
                    <Button
                        type="button"
                        variant="outline"
                        size="md"
                        disabled={atMax}
                        className="!h-11 min-h-11 shrink-0 !rounded-xl !border-sky-300 !px-3 !text-sm !font-semibold !text-sky-600 hover:!bg-sky-50"
                        onClick={() => setText(trimNum(maxQty))}
                    >
                        전량
                    </Button>
                </div>
            </div>
        </BaseModal>
    );
}
