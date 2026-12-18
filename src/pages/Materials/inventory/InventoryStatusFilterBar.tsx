import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, RotateCcw, Search } from "lucide-react";
import Input from "../../../components/common/Input";
import Chip from "../../../components/ui/Chip";
import {
    type InventoryCategory,
    type InventoryItemStatus,
    type InventoryLocation,
} from "../../../lib/inventoryApi";
import InventoryLocationFilterControl from "./InventoryLocationFilterControl";
import {
    inventoryLocationFilterLabel,
    type InventoryLocationFilterValue,
} from "./InventoryLocationFilterPicker";

const STATUS_OPTIONS: Array<{
    value: InventoryItemStatus;
    label: string;
    dotClass: string;
}> = [
    { value: "normal", label: "정상", dotClass: "bg-emerald-500" },
    { value: "low", label: "재고 부족", dotClass: "bg-amber-500" },
    { value: "unlocated", label: "위치 미지정", dotClass: "bg-gray-400" },
];

/** 모바일 필터 좌측 라벨 고정 너비 (56~64px) */
const MOBILE_LABEL = "w-16 shrink-0 text-sm font-semibold leading-none text-gray-900";

function ChipButton({
    active,
    onClick,
    label,
    leading,
    fill = false,
}: {
    active: boolean;
    onClick: () => void;
    label: string;
    leading?: ReactNode;
    /** 모바일 카테고리: 한 줄에 글자 길이만큼 나눠 채움(똑같이 나누면 긴 이름만 잘린다) */
    fill?: boolean;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            title={label}
            className={`inline-flex items-center justify-center rounded-lg border font-medium transition-colors ${
                fill
                    ? "h-7 min-w-0 flex-auto gap-0.5 px-1 text-[11px] leading-tight"
                    : "h-8 shrink-0 gap-1.5 px-2.5 text-sm"
            } ${
                active
                    ? "border-slate-800 bg-slate-800 text-white"
                    : "border-gray-200 bg-white text-gray-800 hover:border-gray-300"
            }`}
        >
            {leading}
            <span className={fill ? "truncate" : "whitespace-nowrap"}>{label}</span>
        </button>
    );
}

function FilterDivider() {
    return (
        <div
            className="mx-2 hidden h-8 w-px shrink-0 bg-gray-200 sm:mx-3 sm:block"
            aria-hidden
        />
    );
}

function CategoryChips({
    categoryOptions,
    categoryFilterId,
    onCategoryChange,
    fill = false,
}: {
    categoryOptions: InventoryCategory[];
    categoryFilterId: string;
    onCategoryChange: (categoryId: string) => void;
    fill?: boolean;
}) {
    return (
        <>
            <ChipButton
                active={!categoryFilterId}
                onClick={() => onCategoryChange("")}
                label="전체"
                fill={fill}
            />
            {categoryOptions.map((cat) => (
                <ChipButton
                    key={cat.id}
                    active={categoryFilterId === cat.id}
                    onClick={() =>
                        onCategoryChange(categoryFilterId === cat.id ? "" : cat.id)
                    }
                    label={cat.name}
                    fill={fill}
                />
            ))}
        </>
    );
}

function StatusChips({
    statusFilters,
    onStatusToggle,
}: {
    statusFilters: InventoryItemStatus[];
    onStatusToggle: (status: InventoryItemStatus) => void;
}) {
    return (
        <>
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
        </>
    );
}

interface FilterBodyProps {
    categoryOptions: InventoryCategory[];
    categoryFilterId: string;
    onCategoryChange: (categoryId: string) => void;
    locations: InventoryLocation[];
    locationFilterValue: InventoryLocationFilterValue;
    onLocationFilterChange: (next: InventoryLocationFilterValue) => void;
    statusFilters: InventoryItemStatus[];
    onStatusToggle: (status: InventoryItemStatus) => void;
    onReset: () => void;
}

function FilterBody(props: FilterBodyProps) {
    const {
        categoryOptions,
        categoryFilterId,
        onCategoryChange,
        locations,
        locationFilterValue,
        onLocationFilterChange,
        statusFilters,
        onStatusToggle,
        onReset,
    } = props;

    return (
        <>
            {/* 모바일: 라벨 | 버튼 2열 그리드 */}
            <div className="flex flex-col gap-2 sm:hidden">
                <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-start gap-x-2 gap-y-2">
                    <p className={`${MOBILE_LABEL} flex h-8 items-center`}>
                        카테고리
                    </p>
                    <div className="flex min-w-0 flex-nowrap items-center gap-1">
                        <CategoryChips
                            categoryOptions={categoryOptions}
                            categoryFilterId={categoryFilterId}
                            onCategoryChange={onCategoryChange}
                            fill
                        />
                    </div>

                    <p className={`${MOBILE_LABEL} flex h-8 items-center`}>
                        보관 위치
                    </p>
                    <div className="min-w-0">
                        <InventoryLocationFilterControl
                            locations={locations}
                            value={locationFilterValue}
                            onChange={onLocationFilterChange}
                            fullWidth
                        />
                    </div>

                    <p className={`${MOBILE_LABEL} flex h-8 items-center`}>
                        상태
                    </p>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <StatusChips
                            statusFilters={statusFilters}
                            onStatusToggle={onStatusToggle}
                        />
                    </div>
                </div>

                <div className="flex justify-end">
                    <button
                        type="button"
                        onClick={onReset}
                        className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-gray-500 transition-colors hover:text-gray-800"
                    >
                        <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                        초기화
                    </button>
                </div>
            </div>

            {/* PC: 기존 한 줄 레이아웃 */}
            <div className="hidden sm:flex sm:flex-row sm:items-center sm:gap-0 sm:overflow-x-auto">
                <div className="flex min-w-0 flex-nowrap items-center gap-2">
                    <p className="shrink-0 text-sm font-semibold text-gray-900">
                        카테고리
                    </p>
                    <CategoryChips
                        categoryOptions={categoryOptions}
                        categoryFilterId={categoryFilterId}
                        onCategoryChange={onCategoryChange}
                    />
                </div>

                <FilterDivider />

                <div className="flex min-w-0 flex-nowrap items-center gap-2">
                    <p className="shrink-0 text-sm font-semibold text-gray-900">
                        보관 위치
                    </p>
                    <InventoryLocationFilterControl
                        locations={locations}
                        value={locationFilterValue}
                        onChange={onLocationFilterChange}
                    />
                </div>

                <FilterDivider />

                <div className="flex min-w-0 flex-nowrap items-center gap-2">
                    <p className="shrink-0 text-sm font-semibold text-gray-900">상태</p>
                    <StatusChips
                        statusFilters={statusFilters}
                        onStatusToggle={onStatusToggle}
                    />
                </div>

                <FilterDivider />

                <button
                    type="button"
                    onClick={onReset}
                    className="ml-auto inline-flex shrink-0 items-center gap-1 self-center text-sm font-medium text-gray-500 transition-colors hover:text-gray-800"
                >
                    <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                    초기화
                </button>
            </div>
        </>
    );
}

interface InventoryStatusFilterBarProps {
    categoryOptions: InventoryCategory[];
    categoryFilterId: string;
    onCategoryChange: (categoryId: string) => void;
    locations: InventoryLocation[];
    locationFilterValue: InventoryLocationFilterValue;
    onLocationFilterChange: (next: InventoryLocationFilterValue) => void;
    statusFilters: InventoryItemStatus[];
    onStatusToggle: (status: InventoryItemStatus) => void;
    onReset: () => void;
    /** 스크롤 시 헤더 아래 고정: 기본 접힘, 펼치면 필터 전체 */
    compact?: boolean;
    search?: string;
    onSearchChange?: (value: string) => void;
}

export default function InventoryStatusFilterBar({
    categoryOptions,
    categoryFilterId,
    onCategoryChange,
    locations,
    locationFilterValue,
    onLocationFilterChange,
    statusFilters,
    onStatusToggle,
    onReset,
    compact = false,
    search = "",
    onSearchChange,
}: InventoryStatusFilterBarProps) {
    const [compactOpen, setCompactOpen] = useState(false);

    const compactSummaries = useMemo(() => {
        const category =
            categoryOptions.find((c) => c.id === categoryFilterId)?.name ?? "전체";
        const location = inventoryLocationFilterLabel(
            locationFilterValue,
            locations
        );
        const status =
            statusFilters.length === 0
                ? "전체"
                : statusFilters
                      .map(
                          (s) =>
                              STATUS_OPTIONS.find((o) => o.value === s)?.label ?? s
                      )
                      .join(" · ");
        return {
            category,
            locationShort: location.short,
            locationFull: location.full,
            status,
        };
    }, [
        categoryFilterId,
        categoryOptions,
        locationFilterValue,
        locations,
        statusFilters,
    ]);

    const body = (
        <FilterBody
            categoryOptions={categoryOptions}
            categoryFilterId={categoryFilterId}
            onCategoryChange={onCategoryChange}
            locations={locations}
            locationFilterValue={locationFilterValue}
            onLocationFilterChange={onLocationFilterChange}
            statusFilters={statusFilters}
            onStatusToggle={onStatusToggle}
            onReset={onReset}
        />
    );

    if (compact) {
        return (
            <div className="border-b border-gray-200 bg-gray-50">
                {/* 모바일: 검색 · 필터 버튼 한 줄, 선택된 필터는 아랫줄에 원래 폭으로(옆으로 밀어 보기).
                    넓은 화면: 검색 · 선택된 필터 · 필터 버튼 한 줄 */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 sm:flex-nowrap md:px-4">
                    <Input
                        value={search}
                        onChange={onSearchChange}
                        placeholder="자재명(초성), 규격, 코드로 검색"
                        icon={<Search className="h-4 w-4" strokeWidth={2} />}
                        iconPosition="left"
                        className="order-1 min-w-0 flex-1 !gap-0 sm:w-[42%] sm:max-w-[18rem] sm:flex-none sm:shrink-0 md:max-w-[20rem] [&_.relative]:!h-9"
                        inputClassName="!h-9 !rounded-lg !px-3 !pl-9 !text-sm"
                    />
                    <div className="order-3 flex min-w-0 basis-full items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-2 sm:basis-auto sm:flex-1 sm:overflow-hidden">
                        <CompactFilterSummary
                            label="카테고리"
                            value={compactSummaries.category}
                        />
                        <CompactFilterSummary
                            label="보관 위치"
                            value={compactSummaries.locationShort}
                            title={compactSummaries.locationFull}
                        />
                        <CompactFilterSummary
                            label="상태"
                            value={compactSummaries.status}
                        />
                    </div>
                    <button
                        type="button"
                        aria-expanded={compactOpen}
                        onClick={() => setCompactOpen((open) => !open)}
                        className="order-2 inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-2 text-sm font-semibold text-gray-900 sm:order-3 sm:px-2"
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
                    <div className="border-t border-gray-100 p-3 md:px-4 md:pb-3 md:pt-2">
                        {body}
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="rounded-2xl border border-gray-200 bg-white p-3 sm:px-4 sm:py-3">
            {body}
        </div>
    );
}

function CompactFilterSummary({
    label,
    value,
    title,
}: {
    label: string;
    value: string;
    title?: string;
}) {
    return (
        <div
            className="flex shrink-0 items-center gap-1 sm:min-w-0 sm:shrink"
            title={title ?? `${label}: ${value}`}
        >
            <span className="shrink-0 text-[11px] font-medium text-gray-400">
                {label}
            </span>
            <Chip
                color="gray-500"
                variant="solid"
                size="sm"
                className="max-w-[10rem] !justify-start truncate sm:max-w-full"
            >
                <span className="truncate">{value}</span>
            </Chip>
        </div>
    );
}
