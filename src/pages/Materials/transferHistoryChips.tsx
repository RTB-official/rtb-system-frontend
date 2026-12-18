import { TRANSFER_KIND_LABEL, type TransferKind } from "../../lib/inventoryTransferHistoryApi";

const KIND_CLASS: Record<TransferKind, string> = {
    dispatch: "bg-orange-50 text-orange-600",
    return: "bg-green-50 text-green-700",
    team_transfer: "bg-blue-50 text-blue-600",
    relocation: "bg-gray-100 text-gray-600",
};

export function TransferKindChip({ kind }: { kind: TransferKind }) {
    return (
        <span
            className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ${KIND_CLASS[kind]}`}
        >
            {TRANSFER_KIND_LABEL[kind]}
        </span>
    );
}

export function TransferStatusChip({ reversed }: { reversed: boolean }) {
    return reversed ? (
        <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-500">
            취소됨
        </span>
    ) : (
        <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-green-50 px-2 py-0.5 text-xs font-semibold text-green-700">
            확정
        </span>
    );
}
