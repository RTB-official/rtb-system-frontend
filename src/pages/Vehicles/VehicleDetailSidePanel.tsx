import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Droplet, Gauge, Paperclip, Wrench } from "lucide-react";
import Button from "../../components/common/Button";
import Input from "../../components/common/Input";
import Chip from "../../components/ui/Chip";
import DatePicker from "../../components/ui/DatePicker";
import ImagePreviewModal from "../../components/ui/ImagePreviewModal";
import {
    IconCar,
    IconClose,
    IconEdit,
    IconPerson,
    IconTrash,
    IconUpload,
} from "../../components/icons/Icons";
import { useSidePanelHistory } from "../../hooks/useSidePanelHistory";
import { getVehicleImageSrc } from "../../lib/vehicleImage";
import {
    getVehicleRegistrationUrl,
    type VehicleForm,
} from "../../lib/vehiclesApi";
import {
    formatVehicleDotDate,
    formatVehicleElapsedBadge,
} from "./vehicleExpiry";
import {
    getKmAfterEngineOil,
    parseVehicleInsurerDisplay,
} from "./vehicleInsurer";

type VehicleDetailSidePanelProps = {
    isOpen: boolean;
    mode: "view" | "edit";
    form: VehicleForm | null;
    editForm: VehicleForm | null;
    registrationFile: File | null;
    removeRegistration: boolean;
    isSaving: boolean;
    formatKm: (value?: string) => string;
    onClose: () => void;
    onStartEdit: () => void;
    onCancelEdit: () => void;
    onSave: () => void;
    onEditFormChange: (next: VehicleForm) => void;
    onRegistrationFileChange: (file: File | null) => void;
    onRemoveRegistration: () => void;
    onError: (message: string) => void;
};

const onlyDigits = (value: string) => value.replace(/\D/g, "");

function dash(value?: string | null) {
    const text = (value || "").trim();
    return text || "—";
}

function SectionTitle({
    icon,
    children,
    action,
}: {
    icon: ReactNode;
    children: ReactNode;
    action?: ReactNode;
}) {
    return (
        <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-gray-500">
                {icon}
                <h3 className="text-[15px] font-semibold text-gray-900">{children}</h3>
            </div>
            {action}
        </div>
    );
}

function InfoRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-start justify-between gap-4 border-b border-gray-100 py-2.5 last:border-b-0">
            <span className="shrink-0 text-[14px] font-medium text-[#475569]">{label}</span>
            <span className="min-w-0 break-words text-right text-[14px] font-medium text-gray-900">
                {value}
            </span>
        </div>
    );
}

function isPdfName(name?: string) {
    return /\.pdf$/i.test(name || "");
}

function isImageName(name?: string) {
    return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name || "");
}

export default function VehicleDetailSidePanel({
    isOpen,
    mode,
    form,
    editForm,
    registrationFile,
    removeRegistration,
    isSaving,
    formatKm,
    onClose,
    onStartEdit,
    onCancelEdit,
    onSave,
    onEditFormChange,
    onRegistrationFileChange,
    onRemoveRegistration,
    onError,
}: VehicleDetailSidePanelProps) {
    useSidePanelHistory(isOpen, onClose);
    const [imageFailed, setImageFailed] = useState(false);
    const [preview, setPreview] = useState<{
        url: string;
        fileName: string;
        fileType: string;
    } | null>(null);

    const viewForm = form;
    const imageSrc = viewForm
        ? getVehicleImageSrc(viewForm.type, viewForm.color)
        : null;
    const showImage = !!imageSrc && !imageFailed;

    useEffect(() => {
        setImageFailed(false);
        setPreview(null);
    }, [viewForm?.plate, viewForm?.type, viewForm?.color, isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || preview) return;
            if (mode === "edit") {
                onCancelEdit();
                return;
            }
            onClose();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = prev;
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [isOpen, mode, onCancelEdit, onClose, preview]);

    const currentFileName =
        registrationFile?.name ||
        (!removeRegistration &&
            (editForm?.registrationName ||
                (editForm?.registrationPath
                    ? editForm.registrationPath.split("/").pop() ||
                      editForm.registrationPath
                    : ""))) ||
        "";
    const hasRegistration =
        !!registrationFile ||
        (!removeRegistration &&
            !!(editForm?.registrationBucket && editForm?.registrationPath));

    const openRegistration = async (target: VehicleForm) => {
        try {
            if (registrationFile) {
                const url = URL.createObjectURL(registrationFile);
                setPreview({
                    url,
                    fileName: registrationFile.name,
                    fileType: registrationFile.type || (isPdfName(registrationFile.name) ? "application/pdf" : "image/*"),
                });
                return;
            }
            if (!target.registrationBucket || !target.registrationPath) {
                onError("등록증 파일이 없습니다.");
                return;
            }
            const url = await getVehicleRegistrationUrl(
                target.registrationBucket,
                target.registrationPath
            );
            const fileName =
                target.registrationName ||
                target.registrationPath.split("/").pop() ||
                "registration";
            setPreview({
                url,
                fileName,
                fileType: isPdfName(fileName)
                    ? "application/pdf"
                    : isImageName(fileName)
                      ? "image/*"
                      : "application/pdf",
            });
        } catch (error: any) {
            onError(error?.message || "등록증을 열지 못했습니다.");
        }
    };

    if (!viewForm) return null;

    const insurerDisplay = parseVehicleInsurerDisplay(viewForm.insurer);
    const currentKm = formatKm(viewForm.currentKm);
    const oilKm = formatKm(viewForm.engineOilKm);
    const afterOilKm = getKmAfterEngineOil(viewForm.currentKm, viewForm.engineOilKm);
    const afterOilLabel =
        afterOilKm == null ? "—" : `${formatKm(String(afterOilKm))} km`;
    const afterOilOverdue = afterOilKm != null && afterOilKm > 10000;
    const typeColor = [viewForm.type, viewForm.color].filter(Boolean).join(" · ") || "—";

    return createPortal(
        <>
            {isOpen && (
                <button
                    type="button"
                    className="fixed inset-0 z-[9998] bg-black/20"
                    aria-label="상세 닫기"
                    onClick={onClose}
                />
            )}
            <aside
                className={`fixed inset-y-0 right-0 z-[9999] flex h-screen w-full max-w-[100vw] flex-col border-l border-gray-200 bg-white shadow-2xl transition-transform duration-300 ease-in-out md:w-[640px] ${
                    isOpen ? "translate-x-0" : "translate-x-full"
                }`}
                aria-hidden={!isOpen}
            >
                <div className="flex shrink-0 items-center justify-between border-b border-gray-200 bg-white px-5 py-4">
                    <div className="flex items-center gap-2">
                        <span className="h-4 w-[3px] rounded-full bg-[#F04438]" />
                        <h2 className="text-[18px] font-semibold text-gray-900">
                            {mode === "edit" ? "차량 정보 수정" : "차량 상세"}
                        </h2>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100"
                        aria-label="닫기"
                    >
                        <IconClose className="h-5 w-5" />
                    </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
                    {mode === "view" ? (
                        <div className="flex flex-col gap-5">
                            <div className="overflow-hidden rounded-2xl bg-[#EEF1F4]">
                                <div className="flex flex-col sm:flex-row">
                                    <div className="flex min-h-[140px] flex-1 items-center justify-center bg-[#EEF1F4] p-3">
                                        {showImage ? (
                                            <img
                                                src={imageSrc}
                                                alt={`${viewForm.plate || "차량"} 사진`}
                                                className="h-full max-h-[160px] w-full object-contain"
                                                onError={() => setImageFailed(true)}
                                            />
                                        ) : (
                                            <IconCar className="h-12 w-12 text-gray-300" />
                                        )}
                                    </div>
                                    <div className="flex min-w-0 flex-1 flex-col justify-center px-4 py-4">
                                        <div className="truncate text-[28px] font-bold leading-tight text-gray-900">
                                            {dash(viewForm.plate)}
                                        </div>
                                        <div className="mt-1 text-[14px] text-gray-500">
                                            {typeColor}
                                        </div>
                                        <div className="mt-3 flex items-center gap-1.5 text-[14px] text-gray-700">
                                            <IconPerson className="h-4 w-4 text-gray-400" />
                                            <span className="truncate">
                                                {dash(viewForm.primaryUser)}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <section>
                                <SectionTitle icon={<Wrench className="h-4 w-4" />}>
                                    주행 및 정비
                                </SectionTitle>
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <div className="flex h-full flex-col rounded-2xl bg-blue-50 px-4 py-3">
                                        <div className="flex items-center gap-1.5 text-[14px] font-medium text-[#475569]">
                                            <Gauge className="h-4 w-4 shrink-0 text-blue-600" />
                                            <span>현재 주행거리</span>
                                        </div>
                                        <div className="mt-1 text-[22px] font-bold text-[#1e3a8a]">
                                            {currentKm ? `${currentKm} km` : "—"}
                                        </div>
                                        <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-[#475569]">
                                            <span className="flex min-w-0 items-center gap-1">
                                                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                                                <span className="truncate">
                                                    {viewForm.currentKmDate
                                                        ? formatVehicleDotDate(viewForm.currentKmDate)
                                                        : "미등록"}
                                                </span>
                                            </span>
                                            <Chip color="blue-500" variant="solid" size="sm" className="shrink-0">
                                                {formatVehicleElapsedBadge(viewForm.currentKmDate)}
                                            </Chip>
                                        </div>
                                    </div>
                                    <div className="flex h-full flex-col rounded-2xl border border-gray-200 bg-white px-4 py-3">
                                        <div className="flex items-center gap-1.5 text-[14px] font-medium text-[#475569]">
                                            <Droplet className="h-4 w-4 shrink-0 text-orange-500" />
                                            <span>오일 교체 당시 주행거리</span>
                                        </div>
                                        <div className="mt-1 text-[22px] font-bold text-gray-900">
                                            {oilKm ? `${oilKm} km` : "—"}
                                        </div>
                                        <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-[#475569]">
                                            <span className="flex min-w-0 items-center gap-1">
                                                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                                                <span className="truncate">
                                                    {viewForm.engineOil
                                                        ? formatVehicleDotDate(viewForm.engineOil)
                                                        : "미등록"}
                                                </span>
                                            </span>
                                            <Chip color="orange-500" variant="solid" size="sm" className="shrink-0">
                                                {formatVehicleElapsedBadge(viewForm.engineOil)}
                                            </Chip>
                                        </div>
                                    </div>
                                </div>
                                <div className="mt-3 flex items-center justify-between rounded-xl bg-[#F3F4F6] px-4 py-2.5">
                                    <span className="text-[14px] font-medium text-[#475569]">교체 후 주행거리</span>
                                    <span
                                        className={`text-[14px] font-semibold ${
                                            afterOilOverdue ? "text-red-600" : "text-gray-900"
                                        }`}
                                    >
                                        {afterOilLabel}
                                    </span>
                                </div>
                            </section>

                            <section>
                                <SectionTitle icon={<CalendarDays className="h-4 w-4" />}>
                                    검사 및 보험
                                </SectionTitle>
                                <div className="rounded-2xl border border-gray-100 bg-white px-4">
                                    <InfoRow
                                        label="검사 만료일"
                                        value={formatVehicleDotDate(viewForm.inspection)}
                                    />
                                    <InfoRow
                                        label="계약 만료일"
                                        value={
                                            viewForm.contractEnd
                                                ? formatVehicleDotDate(viewForm.contractEnd)
                                                : "미등록"
                                        }
                                    />
                                    <InfoRow
                                        label="보험사"
                                        value={
                                            insurerDisplay.matched
                                                ? dash(insurerDisplay.insurer)
                                                : dash(viewForm.insurer)
                                        }
                                    />
                                    <InfoRow
                                        label="긴급출동"
                                        value={
                                            insurerDisplay.matched
                                                ? dash(insurerDisplay.emergency)
                                                : "—"
                                        }
                                    />
                                    <InfoRow
                                        label="보험사 변경 기준일"
                                        value={
                                            insurerDisplay.matched
                                                ? dash(insurerDisplay.changeDate)
                                                : "—"
                                        }
                                    />
                                </div>
                            </section>

                            <section>
                                <SectionTitle icon={<Wrench className="h-4 w-4" />}>
                                    기타 수리
                                </SectionTitle>
                                <div className="rounded-xl bg-[#F3F4F6] px-4 py-3 text-[13px] text-gray-800">
                                    {dash(viewForm.repair)}
                                </div>
                            </section>

                            <section>
                                <SectionTitle
                                    icon={<Paperclip className="h-4 w-4" />}
                                    action={
                                        viewForm.registrationBucket &&
                                        viewForm.registrationPath ? (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                icon={<Paperclip className="h-3.5 w-3.5" />}
                                                onClick={() => openRegistration(viewForm)}
                                            >
                                                첨부파일 보기
                                            </Button>
                                        ) : undefined
                                    }
                                >
                                    자동차 등록증
                                </SectionTitle>
                                {!(
                                    viewForm.registrationBucket &&
                                    viewForm.registrationPath
                                ) && (
                                    <p className="text-[13px] text-gray-400">등록된 파일이 없습니다.</p>
                                )}
                            </section>
                        </div>
                    ) : editForm ? (
                        <div className="flex flex-col gap-5">
                            <section>
                                <SectionTitle icon={<IconCar className="h-4 w-4" />}>
                                    기본 정보
                                </SectionTitle>
                                <div className="grid grid-cols-2 gap-3">
                                    <Input
                                        label="차종"
                                        value={editForm.type}
                                        onChange={(value) =>
                                            onEditFormChange({ ...editForm, type: value })
                                        }
                                        placeholder="예) 포터2 더블캡"
                                    />
                                    <Input
                                        label="차량번호"
                                        value={editForm.plate}
                                        onChange={(value) =>
                                            onEditFormChange({ ...editForm, plate: value })
                                        }
                                        placeholder="예) 12가 3456"
                                    />
                                    <Input
                                        label="색상"
                                        value={editForm.color}
                                        onChange={(value) =>
                                            onEditFormChange({ ...editForm, color: value })
                                        }
                                        placeholder="예) 흰색, 검정"
                                    />
                                    <Input
                                        label="담당자"
                                        value={editForm.primaryUser}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                primaryUser: value,
                                            })
                                        }
                                        placeholder="예) 홍길동"
                                    />
                                </div>
                            </section>

                            <section>
                                <SectionTitle icon={<CalendarDays className="h-4 w-4" />}>
                                    검사 및 보험
                                </SectionTitle>
                                <div className="grid grid-cols-2 gap-3">
                                    <DatePicker
                                        label="검사 만료일"
                                        value={editForm.inspection}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                inspection: value,
                                            })
                                        }
                                        placeholder="연도-월-일"
                                        displayFormat="dot"
                                        minYear={2021}
                                        maxYear={2035}
                                    />
                                    <DatePicker
                                        label="계약 만료일"
                                        value={editForm.contractEnd}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                contractEnd: value,
                                            })
                                        }
                                        placeholder="연도-월-일"
                                        displayFormat="dot"
                                        minYear={2021}
                                        maxYear={2035}
                                    />
                                    <Input
                                        label="보험사"
                                        value={editForm.insurer}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                insurer: value,
                                            })
                                        }
                                        placeholder="예) 현대해상 화재보험 / 1588-5656 / 27.9.30"
                                        className="col-span-2"
                                    />
                                </div>
                            </section>

                            <section>
                                <SectionTitle icon={<Wrench className="h-4 w-4" />}>
                                    주행 및 정비
                                </SectionTitle>
                                <div className="grid grid-cols-2 gap-3">
                                    <Input
                                        label="현재 주행거리"
                                        value={formatKm(editForm.currentKm)}
                                        onChange={(value) => {
                                            const digits = onlyDigits(value);
                                            onEditFormChange({
                                                ...editForm,
                                                currentKm: digits,
                                                currentKmDate: digits
                                                    ? new Date().toISOString().split("T")[0]
                                                    : "",
                                            });
                                        }}
                                        placeholder="예) 150000"
                                        icon={<span className="text-[13px] text-gray-400">km</span>}
                                    />
                                    <DatePicker
                                        label="주행거리 입력일"
                                        value={editForm.currentKmDate}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                currentKmDate: value,
                                            })
                                        }
                                        placeholder="연도-월-일"
                                        displayFormat="dot"
                                        minYear={2021}
                                        maxYear={2035}
                                    />
                                    <Input
                                        label="엔진오일 정비 km"
                                        value={formatKm(editForm.engineOilKm)}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                engineOilKm: onlyDigits(value),
                                            })
                                        }
                                        placeholder="예) 120000"
                                        icon={<span className="text-[13px] text-gray-400">km</span>}
                                    />
                                    <DatePicker
                                        label="엔진오일 정비일"
                                        value={editForm.engineOil}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                engineOil: value,
                                            })
                                        }
                                        placeholder="연도-월-일"
                                        displayFormat="dot"
                                        minYear={2021}
                                        maxYear={2035}
                                    />
                                    <Input
                                        label="기타 수리"
                                        value={editForm.repair}
                                        onChange={(value) =>
                                            onEditFormChange({
                                                ...editForm,
                                                repair: value,
                                            })
                                        }
                                        placeholder="예) 타이어 교체, 브레이크 패드"
                                        className="col-span-2"
                                    />
                                </div>
                            </section>

                            <section>
                                <SectionTitle
                                    icon={<Paperclip className="h-4 w-4" />}
                                    action={
                                        <label className="inline-flex cursor-pointer">
                                            <input
                                                type="file"
                                                accept="image/*,application/pdf"
                                                className="hidden"
                                                onChange={(event) =>
                                                    onRegistrationFileChange(
                                                        event.target.files?.[0] ?? null
                                                    )
                                                }
                                            />
                                            <span className="inline-flex h-[30px] items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 text-[13px] font-medium text-gray-700 hover:bg-gray-50">
                                                <IconUpload className="h-4 w-4" />
                                                파일 첨부
                                            </span>
                                        </label>
                                    }
                                >
                                    자동차 등록증
                                </SectionTitle>
                                <div className="rounded-xl border border-gray-100 bg-white px-4 py-3 text-[13px] text-gray-700">
                                    {hasRegistration ? (
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="min-w-0 truncate">
                                                {currentFileName || "첨부 파일"}
                                            </span>
                                            <div className="flex shrink-0 items-center gap-1">
                                                <button
                                                    type="button"
                                                    className="rounded-lg px-2 py-1 text-[12px] text-gray-600 hover:bg-gray-100"
                                                    onClick={() => openRegistration(editForm)}
                                                >
                                                    보기
                                                </button>
                                                <button
                                                    type="button"
                                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-red-500"
                                                    aria-label="등록증 삭제"
                                                    onClick={onRemoveRegistration}
                                                >
                                                    <IconTrash className="h-4 w-4" />
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <span className="text-gray-400">현재 파일 없음</span>
                                    )}
                                </div>
                            </section>
                        </div>
                    ) : null}
                </div>

                <div className="flex shrink-0 gap-2 border-t border-gray-200 bg-white px-5 py-4">
                    {mode === "view" ? (
                        <>
                            <Button
                                type="button"
                                variant="outline"
                                size="lg"
                                className="flex-1"
                                onClick={onClose}
                            >
                                닫기
                            </Button>
                            <Button
                                type="button"
                                variant="primary"
                                size="lg"
                                className="flex-1"
                                icon={<IconEdit className="h-4 w-4" />}
                                onClick={onStartEdit}
                            >
                                수정
                            </Button>
                        </>
                    ) : (
                        <>
                            <Button
                                type="button"
                                variant="outline"
                                size="lg"
                                className="flex-1"
                                onClick={onCancelEdit}
                                disabled={isSaving}
                            >
                                취소
                            </Button>
                            <Button
                                type="button"
                                variant="primary"
                                size="lg"
                                className="flex-1"
                                onClick={onSave}
                                loading={isSaving}
                            >
                                저장
                            </Button>
                        </>
                    )}
                </div>
            </aside>

            <ImagePreviewModal
                isOpen={!!preview}
                onClose={() => {
                    if (preview?.url.startsWith("blob:")) {
                        URL.revokeObjectURL(preview.url);
                    }
                    setPreview(null);
                }}
                imageSrc={preview?.url ?? null}
                fileName={preview?.fileName}
                fileType={preview?.fileType}
                zIndex={10020}
            />
        </>,
        document.body
    );
}
