import { useState } from "react";
import { IconCar, IconMore } from "../../components/icons/Icons";
import { getVehicleImageSrc } from "../../lib/vehicleImage";
import type { VehicleForm } from "../../lib/vehiclesApi";
import VehicleElapsedBadge from "./VehicleElapsedBadge";
import VehicleOilChangeIcon from "./VehicleOilChangeIcon";
import { formatVehicleDotDate, getVehicleDueInfo } from "./vehicleExpiry";
import { getKmAfterEngineOil, isEngineOilChangeDue } from "./vehicleInsurer";

type VehicleListRowProps = {
    form: VehicleForm;
    formatKm: (value?: string) => string;
    canManage: boolean;
    onClick: () => void;
    onMenuClick: (anchor: HTMLElement) => void;
};

export default function VehicleListRow({
    form,
    formatKm,
    canManage,
    onClick,
    onMenuClick,
}: VehicleListRowProps) {
    const imageSrc = getVehicleImageSrc(form.type, form.color);
    const [imageFailed, setImageFailed] = useState(false);
    const showImage = !!imageSrc && !imageFailed;
    const km = formatKm(form.currentKm);
    const inspectionDue = getVehicleDueInfo(form.inspection);
    const contractDue = getVehicleDueInfo(form.contractEnd);
    const inspectionSoon =
        inspectionDue?.status === "soon" || inspectionDue?.status === "expired";
    const contractSoon =
        contractDue?.status === "soon" || contractDue?.status === "expired";
    const afterOilKm = getKmAfterEngineOil(form.currentKm, form.engineOilKm);
    const oilChangeDue = isEngineOilChangeDue(form.currentKm, form.engineOilKm);

    return (
        <article
            className="flex cursor-pointer items-start gap-3 border-b border-gray-100 py-3 max-[360px]:gap-2 max-[360px]:py-2"
            onClick={onClick}
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onClick();
                }
            }}
            role="button"
            tabIndex={0}
        >
            <div className="w-[100px] shrink-0 max-[360px]:w-[80px]">
                <div className="relative flex h-[60px] w-full items-center justify-center overflow-hidden rounded-md bg-[#F4F6F8] max-[360px]:h-[48px]">
                    {showImage ? (
                        <img
                            src={imageSrc}
                            alt={`${form.plate || "차량"} 사진`}
                            className="h-full w-full object-contain"
                            onError={() => setImageFailed(true)}
                        />
                    ) : (
                        <IconCar className="h-7 w-7 text-gray-300" />
                    )}
                    {oilChangeDue && afterOilKm != null && (
                        <VehicleOilChangeIcon afterOilKm={afterOilKm} variant="mobile" />
                    )}
                </div>
                <p className="mt-1 truncate text-center text-[13px] text-gray-800">
                    {form.primaryUser || "—"}
                </p>
            </div>

            <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                    <h3 className="shrink-0 whitespace-nowrap text-[18px] font-bold leading-tight text-gray-900">
                        {form.plate || "—"}
                    </h3>
                    <span className="min-w-0 truncate text-[14px] text-gray-700">
                        {form.type || "—"}
                    </span>
                    <button
                        type="button"
                        className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 disabled:opacity-50"
                        onClick={(event) => {
                            event.stopPropagation();
                            onMenuClick(event.currentTarget);
                        }}
                        aria-label="메뉴"
                        disabled={!canManage}
                    >
                        <IconMore className="h-5 w-5" />
                    </button>
                </div>
                <p className="mt-1 flex items-center gap-1.5">
                    <span className="inline-block w-[6.5rem] shrink-0 text-[16px] font-bold tabular-nums text-gray-900 max-[360px]:w-[6rem] max-[360px]:text-[15px]">
                        {km ? `${km} km` : "—"}
                    </span>
                    <VehicleElapsedBadge date={form.currentKmDate} size="sm" compact />
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-gray-800">
                    <span className="whitespace-nowrap">
                        검사 {formatVehicleDotDate(form.inspection)}
                    </span>
                    {inspectionSoon && inspectionDue && (
                        <span className="whitespace-nowrap font-semibold text-red-600">
                            {inspectionDue.label}
                        </span>
                    )}
                    {inspectionSoon && contractSoon && (
                        <span className="text-gray-300" aria-hidden="true">
                            |
                        </span>
                    )}
                    {contractSoon && contractDue && (
                        <span
                            className="whitespace-nowrap font-semibold text-yellow-700"
                            title={`계약 만료 ${formatVehicleDotDate(form.contractEnd)}`}
                        >
                            계약 {contractDue.label}
                        </span>
                    )}
                </div>
            </div>
        </article>
    );
}
