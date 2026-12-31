import { useState } from "react";
import Chip from "../../components/ui/Chip";
import { IconCar, IconMore } from "../../components/icons/Icons";
import { getVehicleImageSrc } from "../../lib/vehicleImage";
import type { VehicleForm } from "../../lib/vehiclesApi";
import VehicleElapsedBadge from "./VehicleElapsedBadge";
import VehicleOilChangeIcon from "./VehicleOilChangeIcon";
import {
    formatVehicleDotDate,
    getVehicleDueInfo,
} from "./vehicleExpiry";
import { getKmAfterEngineOil, isEngineOilChangeDue } from "./vehicleInsurer";

type VehicleCardProps = {
    form: VehicleForm;
    formatKm: (value?: string) => string;
    canManage: boolean;
    height?: number;
    onClick: () => void;
    onMenuClick: (anchor: HTMLElement) => void;
};

export default function VehicleCard({
    form,
    formatKm,
    canManage,
    height,
    onClick,
    onMenuClick,
}: VehicleCardProps) {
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
            className="flex h-full cursor-pointer flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm transition-all duration-200 hover:border-gray-300 hover:shadow-lg"
            style={height ? { height } : undefined}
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
            <div className="relative aspect-[2/1] w-full shrink-0 bg-[#F4F6F8]">
                {showImage ? (
                    <img
                        src={imageSrc}
                        alt={`${form.plate || "차량"} 사진`}
                        className="h-full w-full object-contain"
                        onError={() => setImageFailed(true)}
                    />
                ) : (
                    <div className="flex h-full w-full items-center justify-center text-gray-300">
                        <IconCar className="h-12 w-12" />
                    </div>
                )}
                {oilChangeDue && afterOilKm != null && (
                    <VehicleOilChangeIcon afterOilKm={afterOilKm} variant="card" />
                )}
            </div>

            <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
                <div className="mt-3 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                        <h3 className="truncate text-[20px] font-bold leading-tight text-gray-900">
                            {form.plate || "—"}
                        </h3>
                        <span className="h-3.5 w-px shrink-0 bg-gray-200" aria-hidden="true" />
                        <span className="truncate text-[13px] text-gray-700">
                            {form.type || "—"}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 disabled:opacity-50"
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

                <div className="mt-2.5 space-y-1 text-[13px]">
                    <p className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-gray-400">담당자</span>
                        <span className="min-w-0 truncate font-medium text-gray-900">
                            {form.primaryUser || "—"}
                        </span>
                    </p>
                    <p className="@container flex items-center gap-3">
                        <span className="w-14 shrink-0 text-gray-400">주행거리</span>
                        <span className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-gray-900">
                            <span className="min-w-0 truncate">
                                {km ? `${km} km` : "—"}
                                {km && form.currentKmDate && (
                                    <span className="ml-1 text-[12px] font-normal text-gray-400">
                                        ({formatVehicleDotDate(form.currentKmDate)})
                                    </span>
                                )}
                            </span>
                            <VehicleElapsedBadge date={form.currentKmDate} />
                        </span>
                    </p>
                </div>

                <div className="mt-3 flex min-h-[28px] items-center gap-2 border-t border-gray-100 pt-2.5 text-[13px]">
                    <span className="shrink-0 text-gray-400">검사 만료</span>
                    <span className="shrink-0 font-medium text-gray-900">
                        {formatVehicleDotDate(form.inspection)}
                    </span>
                    {inspectionSoon && inspectionDue && (
                        <span className="shrink-0 font-semibold text-red-600">
                            {inspectionDue.label}
                        </span>
                    )}
                    {contractSoon && contractDue && (
                        <>
                            <span className="h-3.5 w-px shrink-0 bg-gray-200" aria-hidden="true" />
                            <span title={`계약 만료 ${formatVehicleDotDate(form.contractEnd)}`}>
                                <Chip color="yellow-500" variant="solid" size="sm">
                                    계약 {contractDue.label}
                                </Chip>
                            </span>
                        </>
                    )}
                </div>
            </div>
        </article>
    );
}
