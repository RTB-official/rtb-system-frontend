import BaseModal from "../../../../components/ui/BaseModal";
import Button from "../../../../components/common/Button";
import type { CartLine, TransferSummary } from "./useInventoryTransferCart";

interface InventoryTransferConfirmModalProps {
    open: boolean;
    fromLabel: string;
    toLabel: string;
    toSlotCode?: string;
    memo: string;
    lines: CartLine[];
    summary: TransferSummary;
    loading?: boolean;
    onClose: () => void;
    onConfirm: () => void;
}

export default function InventoryTransferConfirmModal({
    open,
    fromLabel,
    toLabel,
    toSlotCode = "",
    memo,
    lines,
    summary,
    loading,
    onClose,
    onConfirm,
}: InventoryTransferConfirmModalProps) {
    return (
        <BaseModal
            isOpen={open}
            onClose={onClose}
            title="이동 확인"
            showCloseButton={!loading}
            footer={
                <div className="flex w-full gap-2">
                    <Button variant="outline" size="lg" fullWidth disabled={loading} onClick={onClose}>
                        취소
                    </Button>
                    <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        loading={loading}
                        className="!bg-slate-900 hover:!bg-slate-800"
                        onClick={onConfirm}
                    >
                        이동 확정
                    </Button>
                </div>
            }
        >
            <div className="space-y-3 text-sm text-gray-700" data-testid="inventory-transfer-confirm-modal">
                <p className="font-medium text-gray-900">선택한 공구·자재를 이동하시겠습니까?</p>
                <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 space-y-1">
                    <p>
                        <span className="text-gray-500">출발지</span> · {fromLabel}
                    </p>
                    <p>
                        <span className="text-gray-500">도착지</span> · {toLabel}
                        {toSlotCode.trim() ? ` · 슬롯 ${toSlotCode.trim()}` : ""}
                    </p>
                    {memo.trim() ? (
                        <p>
                            <span className="text-gray-500">메모</span> · {memo.trim()}
                        </p>
                    ) : null}
                </div>
                <ul className="max-h-56 space-y-2 overflow-y-auto">
                    {lines.map((line) => (
                        <li
                            key={line.key}
                            className="flex items-start justify-between gap-2 rounded-lg border border-gray-100 px-2.5 py-2"
                        >
                            <div className="min-w-0">
                                <p className="truncate font-medium text-gray-900">{line.name}</p>
                                <p className="truncate text-xs text-orange-500">{line.spec || "—"}</p>
                                <p className="text-[11px] text-gray-500">{line.fromLabel}</p>
                            </div>
                            <p className="shrink-0 tabular-nums font-semibold">
                                {line.quantity} {line.unit}
                            </p>
                        </li>
                    ))}
                </ul>
                <p className="text-right text-sm font-semibold text-gray-900">{summary.label}</p>
            </div>
        </BaseModal>
    );
}
