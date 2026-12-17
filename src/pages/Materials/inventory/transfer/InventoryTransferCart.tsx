import { ArrowDownUp, ShoppingBasket } from "lucide-react";
import Button from "../../../../components/common/Button";
import Input from "../../../../components/common/Input";
import Select from "../../../../components/common/Select";
import type { InventoryLocation } from "../../../../lib/inventoryApi";
import {
    buildTransferEndpointOptions,
    decodeTransferEndpoint,
    encodeTransferEndpoint,
    endpointLabel,
    type TransferEndpoint,
} from "./transferEndpoints";
import InventoryTransferCartItem from "./InventoryTransferCartItem";
import type { CartLine, TransferSummary } from "./useInventoryTransferCart";

interface InventoryTransferCartProps {
    locations: InventoryLocation[];
    from: TransferEndpoint | null;
    to: TransferEndpoint | null;
    toSlotCode: string;
    lines: CartLine[];
    memo: string;
    summary: TransferSummary;
    routeError: string | null;
    canSubmit: boolean;
    submitting: boolean;
    onFromChange: (endpoint: TransferEndpoint | null) => void;
    onToChange: (endpoint: TransferEndpoint | null) => void;
    onToSlotChange: (slot: string) => void;
    onSwapRequest: () => void;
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

export default function InventoryTransferCart({
    locations,
    from,
    to,
    toSlotCode,
    lines,
    memo,
    summary,
    routeError,
    canSubmit,
    submitting,
    onFromChange,
    onToChange,
    onToSlotChange,
    onSwapRequest,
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
    const options = buildTransferEndpointOptions(locations);
    const fromOptions = options.map((o) => ({ value: o.value, label: o.label }));
    const toOptions = options
        .filter((o) => o.asDestination)
        .map((o) => ({ value: o.value, label: o.label }));
    const inputsLocked = !!resultAmbiguous || submitting;

    return (
        <aside
            className="flex w-full max-h-[min(70vh,36rem)] flex-col rounded-2xl border border-gray-200 bg-white lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)]"
            data-inventory-transfer-cart
            data-testid="inventory-transfer-cart"
        >
            <div className="space-y-2 border-b border-gray-100 px-3 py-3">
                <div>
                    <p className="text-[11px] font-semibold tracking-wide text-gray-400">FROM</p>
                    <Select
                        value={from ? encodeTransferEndpoint(from) : ""}
                        onChange={(value) => onFromChange(decodeTransferEndpoint(value))}
                        options={[{ value: "", label: "출발지 선택" }, ...fromOptions]}
                        size="sm"
                        fullWidth
                        className="mt-1 w-full"
                        disabled={inputsLocked}
                    />
                </div>
                <div className="flex justify-center">
                    <button
                        type="button"
                        aria-label="출발지와 도착지 바꾸기"
                        disabled={inputsLocked}
                        onClick={onSwapRequest}
                        className="rounded-full border border-gray-200 bg-gray-50 p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-40"
                    >
                        <ArrowDownUp className="h-4 w-4" />
                    </button>
                </div>
                <div>
                    <p className="text-[11px] font-semibold tracking-wide text-gray-400">TO</p>
                    <Select
                        value={to ? encodeTransferEndpoint(to) : ""}
                        onChange={(value) => onToChange(decodeTransferEndpoint(value))}
                        options={[{ value: "", label: "도착지 선택" }, ...toOptions]}
                        size="sm"
                        fullWidth
                        className="mt-1 w-full"
                        disabled={inputsLocked}
                    />
                    <Input
                        value={toSlotCode}
                        onChange={onToSlotChange}
                        placeholder="슬롯 (선택, 동일 위치 이동 시)"
                        className="mt-2 !h-9 text-sm"
                        disabled={inputsLocked}
                    />
                </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                    <ShoppingBasket className="h-4 w-4 text-sky-600" />
                    이동 장바구니
                </div>
                <button
                    type="button"
                    onClick={onClearLinesRequest}
                    disabled={lines.length === 0 || inputsLocked}
                    className="text-xs font-medium text-gray-500 hover:text-gray-800 disabled:opacity-40"
                >
                    전체 비우기
                </button>
            </div>

            {resultAmbiguous ? (
                <div
                    data-testid="inventory-transfer-ambiguous-banner"
                    className="mx-3 mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900"
                >
                    이동 결과를 확인할 수 없습니다. 목록 확인 후 같은 내용으로만 다시 시도하세요.
                    내용을 바꾸거나 장바구니를 비우면 중복 이동될 수 있어 잠금합니다.
                </div>
            ) : null}

            <div className="min-h-[12rem] flex-1 space-y-2 overflow-y-auto px-3 pb-2">
                {lines.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-200 px-3 py-10 text-center">
                        <ShoppingBasket className="h-8 w-8 text-gray-300" />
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

            <div className="shrink-0 space-y-2 border-t border-gray-100 px-3 py-3">
                <Input
                    value={memo}
                    onChange={onMemoChange}
                    placeholder="이동 메모 (선택)"
                    className="!h-9 text-sm"
                    disabled={inputsLocked}
                />
                <p className="text-right text-sm font-semibold text-gray-900">{summary.label}</p>
                {routeError && lines.length > 0 ? (
                    <p className="text-xs text-amber-700">{routeError}</p>
                ) : null}
                <div className="grid grid-cols-1 gap-2">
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
                <p className="text-[10px] text-gray-400">
                    {endpointLabel(from, locations)} → {endpointLabel(to, locations)}
                </p>
            </div>
        </aside>
    );
}
