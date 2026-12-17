import { useState, type ReactNode } from "react";
import {
    AlertTriangle,
    CheckCircle2,
    ChevronDown,
    Drill,
    Factory,
    HardHat,
    LayoutGrid,
    MapPinOff,
    Package,
    RotateCcw,
    Search,
    Settings2,
    Users,
    Wrench,
    type LucideIcon,
} from "lucide-react";
import Input from "../../../components/common/Input";
import {
    inventorySiteLabel,
    type InventoryCategory,
    type InventoryItemStatus,
    type InventorySite,
} from "../../../lib/inventoryApi";

const CATEGORY_ICONS: Record<string, LucideIcon> = {
    공구: Wrench,
    자재: Package,
    안전용품: HardHat,
    특수: Settings2,
    장비: Drill,
};

const STATUS_OPTIONS: Array<{
    value: InventoryItemStatus;
    label: string;
    Icon: LucideIcon;
    dotClass: string;
    iconClass: string;
    activeIconClass: string;
}> = [
    {
        value: "normal",
        label: "정상",
        Icon: CheckCircle2,
        dotClass: "bg-emerald-500",
        iconClass: "text-emerald-600",
        activeIconClass: "text-emerald-300",
    },
    {
        value: "low",
        label: "재고 부족",
        Icon: AlertTriangle,
        dotClass: "bg-amber-500",
        iconClass: "text-amber-500",
        activeIconClass: "text-amber-300",
    },
    {
        value: "unlocated",
        label: "위치 미지정",
        Icon: MapPinOff,
        dotClass: "bg-gray-400",
        iconClass: "text-gray-500",
        activeIconClass: "text-gray-300",
    },
];

const LOCATION_OPTIONS: Array<{
    value: InventorySite | "";
    label: string;
    Icon: LucideIcon;
}> = [
    { value: "", label: "전체", Icon: LayoutGrid },
    { value: "factory", label: inventorySiteLabel("factory"), Icon: Factory },
    { value: "workteam", label: inventorySiteLabel("workteam"), Icon: Users },
];

/** 모바일·접힌 필터: 텍스트 칩 */
function ChipButton({
    active,
    onClick,
    label,
    leading,
}: {
    active: boolean;
    onClick: () => void;
    label: string;
    leading?: ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors ${
                active
                    ? "border-slate-800 bg-slate-800 text-white"
                    : "border-gray-200 bg-white text-gray-800"
            }`}
        >
            {leading}
            <span className="whitespace-nowrap">{label}</span>
        </button>
    );
}

/** 데스크탑: 아이콘 위 + 라벨 아래 타일 */
function TileButton({
    active,
    onClick,
    icon,
    label,
    checkbox,
}: {
    active: boolean;
    onClick: () => void;
    icon: ReactNode;
    label: string;
    checkbox?: boolean;
}) {
    return (
        <button
            type="button"
            title={label}
            onClick={onClick}
            className={`relative flex min-w-[4.75rem] flex-col items-center justify-center gap-1 rounded-xl border px-3 py-2.5 transition-colors ${
                active
                    ? "border-slate-800 bg-slate-800 text-white shadow-sm"
                    : "border-gray-200 bg-white text-gray-800 hover:border-gray-300 hover:bg-gray-50"
            }`}
        >
            {checkbox ? (
                <span
                    className={`absolute left-1.5 top-1.5 flex h-3 w-3 items-center justify-center rounded-[3px] border ${
                        active
                            ? "border-white bg-white text-slate-800"
                            : "border-gray-300 bg-white"
                    }`}
                    aria-hidden
                >
                    {active ? (
                        <svg
                            viewBox="0 0 16 16"
                            className="h-2 w-2"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                        >
                            <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                        </svg>
                    ) : null}
                </span>
            ) : null}
            <span className="[&_svg]:h-5 [&_svg]:w-5">{icon}</span>
            <span className="whitespace-nowrap text-xs font-medium leading-none">
                {label}
            </span>
        </button>
    );
}

interface InventoryStatusFilterBarProps {
    categoryOptions: InventoryCategory[];
    categoryFilterId: string;
    onCategoryChange: (categoryId: string) => void;
    locationSiteFilter: InventorySite | "";
    onLocationSiteChange: (site: InventorySite | "") => void;
    statusFilters: InventoryItemStatus[];
    onStatusToggle: (status: InventoryItemStatus) => void;
    onReset: () => void;
    /** 스크롤 시 헤더 아래 고정: 기본 접힘, 펼치면 모바일 필터 전체 */
    compact?: boolean;
    search?: string;
    onSearchChange?: (value: string) => void;
}

function MobileFilterBody({
    categoryOptions,
    categoryFilterId,
    onCategoryChange,
    locationSiteFilter,
    onLocationSiteChange,
    statusFilters,
    onStatusToggle,
    resetButton,
}: {
    categoryOptions: InventoryCategory[];
    categoryFilterId: string;
    onCategoryChange: (categoryId: string) => void;
    locationSiteFilter: InventorySite | "";
    onLocationSiteChange: (site: InventorySite | "") => void;
    statusFilters: InventoryItemStatus[];
    onStatusToggle: (status: InventoryItemStatus) => void;
    resetButton: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-gray-900">카테고리</p>
                {resetButton}
            </div>
            <div className="flex flex-wrap gap-2">
                <ChipButton
                    active={!categoryFilterId}
                    onClick={() => onCategoryChange("")}
                    label="전체"
                />
                {categoryOptions.map((cat) => (
                    <ChipButton
                        key={cat.id}
                        active={categoryFilterId === cat.id}
                        onClick={() =>
                            onCategoryChange(
                                categoryFilterId === cat.id ? "" : cat.id
                            )
                        }
                        label={cat.name}
                    />
                ))}
            </div>

            <p className="text-sm font-semibold text-gray-900">보관 위치</p>
            <div className="flex flex-wrap gap-2">
                {LOCATION_OPTIONS.map((opt) => (
                    <ChipButton
                        key={opt.value || "all"}
                        active={locationSiteFilter === opt.value}
                        onClick={() =>
                            onLocationSiteChange(
                                locationSiteFilter === opt.value ? "" : opt.value
                            )
                        }
                        label={opt.label}
                    />
                ))}
            </div>

            <p className="text-sm font-semibold text-gray-900">상태</p>
            <div className="flex flex-wrap gap-2">
                {STATUS_OPTIONS.map((opt) => {
                    const checked = statusFilters.includes(opt.value);
                    return (
                        <ChipButton
                            key={opt.value}
                            active={checked}
                            onClick={() => onStatusToggle(opt.value)}
                            label={opt.label}
                            leading={
                                <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${opt.dotClass}`}
                                    aria-hidden
                                />
                            }
                        />
                    );
                })}
            </div>
        </div>
    );
}

export default function InventoryStatusFilterBar({
    categoryOptions,
    categoryFilterId,
    onCategoryChange,
    locationSiteFilter,
    onLocationSiteChange,
    statusFilters,
    onStatusToggle,
    onReset,
    compact = false,
    search = "",
    onSearchChange,
}: InventoryStatusFilterBarProps) {
    const [compactOpen, setCompactOpen] = useState(false);

    const resetButton = (
        <button
            type="button"
            onClick={onReset}
            className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-gray-500 transition-colors hover:text-gray-800"
        >
            <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
            초기화
        </button>
    );

    if (compact) {
        return (
            <div className="border-b border-gray-200 bg-gray-50">
                <div className="flex items-center gap-2 px-3 py-2 md:px-4">
                    <Input
                        value={search}
                        onChange={onSearchChange}
                        placeholder="자재명(초성), 규격, 코드로 검색"
                        icon={<Search className="h-4 w-4" strokeWidth={2} />}
                        iconPosition="left"
                        className="min-w-0 flex-1 !gap-0 [&_.relative]:!h-9"
                        inputClassName="!h-9 !rounded-lg !px-3 !pl-9 !text-sm"
                    />
                    <button
                        type="button"
                        aria-expanded={compactOpen}
                        onClick={() => setCompactOpen((open) => !open)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-2 text-sm font-semibold text-gray-900"
                    >
                        필터
                        <span className="inline-flex items-center gap-0.5 font-medium text-gray-500">
                            {compactOpen ? "접기" : "펼치기"}
                            <ChevronDown
                                className={`h-4 w-4 transition-transform ${
                                    compactOpen ? "rotate-180" : ""
                                }`}
                                strokeWidth={1.75}
                            />
                        </span>
                    </button>
                </div>
                {compactOpen ? (
                    <div className="border-t border-gray-100 px-3 pb-3 pt-2 md:px-4">
                        <MobileFilterBody
                            categoryOptions={categoryOptions}
                            categoryFilterId={categoryFilterId}
                            onCategoryChange={onCategoryChange}
                            locationSiteFilter={locationSiteFilter}
                            onLocationSiteChange={onLocationSiteChange}
                            statusFilters={statusFilters}
                            onStatusToggle={onStatusToggle}
                            resetButton={resetButton}
                        />
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="rounded-2xl border border-gray-200 bg-white px-3 py-3 sm:px-4 sm:py-3.5">
            {/* —— 모바일: 세로 스택 + 텍스트 칩 —— */}
            <div className="md:hidden">
                <MobileFilterBody
                    categoryOptions={categoryOptions}
                    categoryFilterId={categoryFilterId}
                    onCategoryChange={onCategoryChange}
                    locationSiteFilter={locationSiteFilter}
                    onLocationSiteChange={onLocationSiteChange}
                    statusFilters={statusFilters}
                    onStatusToggle={onStatusToggle}
                    resetButton={resetButton}
                />
            </div>

            {/* —— 데스크탑: 가로 그룹 + 타일 —— */}
            <div className="hidden items-stretch md:flex md:flex-wrap">
                <div className="flex min-w-0 flex-col gap-2 border-gray-200 px-3 py-1 sm:border-r sm:px-4">
                    <p className="text-sm font-semibold text-gray-900">카테고리</p>
                    <div className="flex flex-wrap gap-2">
                        <TileButton
                            active={!categoryFilterId}
                            onClick={() => onCategoryChange("")}
                            icon={<LayoutGrid strokeWidth={1.75} />}
                            label="전체"
                        />
                        {categoryOptions.map((cat) => {
                            const Icon = CATEGORY_ICONS[cat.name] ?? Package;
                            return (
                                <TileButton
                                    key={cat.id}
                                    active={categoryFilterId === cat.id}
                                    onClick={() =>
                                        onCategoryChange(
                                            categoryFilterId === cat.id
                                                ? ""
                                                : cat.id
                                        )
                                    }
                                    icon={<Icon strokeWidth={1.75} />}
                                    label={cat.name}
                                />
                            );
                        })}
                    </div>
                </div>

                <div className="flex min-w-0 flex-col gap-2 border-gray-200 px-3 py-1 sm:border-r sm:px-4">
                    <p className="text-sm font-semibold text-gray-900">보관 위치</p>
                    <div className="flex flex-wrap gap-2">
                        {LOCATION_OPTIONS.map((opt) => (
                            <TileButton
                                key={opt.value || "all"}
                                active={locationSiteFilter === opt.value}
                                onClick={() =>
                                    onLocationSiteChange(
                                        locationSiteFilter === opt.value
                                            ? ""
                                            : opt.value
                                    )
                                }
                                icon={<opt.Icon strokeWidth={1.75} />}
                                label={opt.label}
                            />
                        ))}
                    </div>
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-2 px-3 py-1 sm:px-4">
                    <p className="text-sm font-semibold text-gray-900">상태</p>
                    <div className="flex flex-wrap gap-2">
                        {STATUS_OPTIONS.map((opt) => {
                            const checked = statusFilters.includes(opt.value);
                            return (
                                <TileButton
                                    key={opt.value}
                                    active={checked}
                                    checkbox
                                    onClick={() => onStatusToggle(opt.value)}
                                    icon={
                                        <opt.Icon
                                            strokeWidth={1.75}
                                            className={
                                                checked
                                                    ? opt.activeIconClass
                                                    : opt.iconClass
                                            }
                                        />
                                    }
                                    label={opt.label}
                                />
                            );
                        })}
                    </div>
                </div>

                <div className="ml-auto flex items-end border-gray-200 px-4 pb-1 sm:border-l">
                    {resetButton}
                </div>
            </div>
        </div>
    );
}
