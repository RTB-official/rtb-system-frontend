import { ArrowLeftRight } from "lucide-react";
import Select from "../../../../components/common/Select";
import type { InventoryLocation } from "../../../../lib/inventoryApi";
import {
    buildTransferEndpointOptions,
    decodeTransferEndpoint,
    encodeTransferEndpoint,
    type TransferEndpoint,
} from "./transferEndpoints";

interface InventoryTransferBarProps {
    enabled: boolean;
    locked?: boolean;
    onToggle: (next: boolean) => void;
    /** 모바일: 토글 숨김·출발지만 표시 (위치이동 상시 ON) */
    mobileFrom?: boolean;
    locations?: InventoryLocation[];
    from?: TransferEndpoint | null;
    onFromChange?: (endpoint: TransferEndpoint | null) => void;
}

export default function InventoryTransferBar({
    enabled,
    locked,
    onToggle,
    mobileFrom = false,
    locations = [],
    from = null,
    onFromChange,
}: InventoryTransferBarProps) {
    const fromOptions = buildTransferEndpointOptions(locations).map((o) => ({
        value: o.value,
        label: o.label,
    }));

    if (mobileFrom) {
        return (
            <div
                data-testid="inventory-transfer-bar"
                className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-100 bg-sky-50 px-3 py-2.5 sm:gap-3 sm:px-4"
            >
                <div className="flex items-center gap-2 text-sky-800">
                    <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="text-sm font-semibold whitespace-nowrap">자재 위치이동</span>
                </div>
                {onFromChange ? (
                    <div className="flex w-full min-w-0 items-center gap-2 sm:ml-auto sm:w-auto sm:max-w-[16rem]">
                        <span className="shrink-0 text-[11px] font-semibold text-sky-700">출발</span>
                        <Select
                            disabled={locked}
                            value={from ? encodeTransferEndpoint(from) : ""}
                            onChange={(value) => onFromChange(decodeTransferEndpoint(value))}
                            options={[{ value: "", label: "출발지 선택" }, ...fromOptions]}
                            size="sm"
                            fullWidth
                            className="min-w-0 flex-1"
                            aria-label="출발지"
                        />
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div
            data-testid="inventory-transfer-bar"
            className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2.5 sm:gap-3 sm:px-4 ${
                enabled ? "bg-sky-50 border border-sky-100" : "bg-sky-50/70 border border-sky-100/80"
            }`}
        >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-3">
                <div className="flex items-center gap-2 text-sky-800">
                    <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="text-sm font-semibold whitespace-nowrap">자재 위치이동</span>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label="자재 위치이동"
                    onClick={() => onToggle(!enabled)}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                        enabled ? "bg-sky-500" : "bg-slate-300"
                    }`}
                >
                    <span
                        className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${
                            enabled ? "translate-x-5" : "translate-x-0"
                        }`}
                    />
                    <span className="sr-only">{enabled ? "ON" : "OFF"}</span>
                </button>
                <span
                    className={`text-xs font-bold tracking-wide ${
                        enabled ? "text-sky-600" : "text-slate-500"
                    }`}
                >
                    {enabled ? "ON" : "OFF"}
                </span>
                <div className="hidden h-5 w-px bg-sky-200 sm:block" aria-hidden />
                <p className="min-w-0 flex-1 text-sm text-sky-900/80">
                    {enabled
                        ? "목록에서 이동할 품목을 선택하세요"
                        : "위치이동을 켜면 목록에서 품목을 담을 수 있습니다"}
                </p>
            </div>
        </div>
    );
}
