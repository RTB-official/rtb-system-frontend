import { useEffect, useMemo, useRef, useState } from "react";
import Button from "../../../components/common/Button";
import Input from "../../../components/common/Input";
import DatePicker from "../../../components/ui/DatePicker";
import Chip from "../../../components/ui/Chip";
import { useToast } from "../../../components/ui/ToastProvider";
import {
    nameCapturedImage,
    RECEIPT_DRAG_OVER_CLASS,
    ReceiptDropHint,
    useReceiptDropTarget,
    useReceiptPasteAndDropGuard,
} from "../../../components/receipt/receiptInput";
import { IconChevronRight, IconPlus } from "../../../components/icons/Icons";
import {
    findInventoryUncategorizedCategory,
    flattenInventoryCategories,
    flattenInventoryCategoryFormButtons,
    getInventoryDateDdayInfo,
    getInventoryDateDdayWarnDays,
    isInventoryDateDdayField,
    isInventoryDateFormField,
    isInventoryQuantityFormField,
    isInventoryUncategorizedCategory,
    normalizeInventoryActiveButtonIds,
    resolveInventoryCategoryFormButtonGroups,
    resolveInventoryCategoryFormFields,
    resolveInventoryCategoryFormHashtags,
    resolveInventoryCategoryImage,
    type InventoryCategory,
    type InventoryCategoryFormButtonGroup,
    type InventoryCategoryFormField,
    type InventoryLocation,
    type InventorySite,
} from "../../../lib/inventoryApi";
import InventorySignedImage from "./InventorySignedImage";

function ddayChipColor(
    status: "ok" | "soon" | "expired"
): "green-500" | "orange-500" | "red-500" {
    if (status === "expired") return "red-500";
    if (status === "soon") return "orange-500";
    return "green-500";
}
import {
    extractChosung,
    isChosungOnlyQuery,
    matchesChosung,
    matchesKoreanSearch,
    normalizeSearchText,
} from "../../../utils/koreanChosung";

const LOCATION_SITE_OPTIONS: Array<{ id: InventorySite; label: string }> = [
    { id: "factory", label: "공장" },
    { id: "workteam", label: "작업팀" },
];

function locationAncestorIds(
    locations: InventoryLocation[],
    locationId: string
): string[] {
    const byId = new Map(locations.map((l) => [l.id, l]));
    const path: string[] = [];
    let cur: string | null | undefined = locationId;
    const seen = new Set<string>();
    while (cur && byId.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        path.unshift(cur);
        cur = byId.get(cur)?.parentId ?? null;
    }
    return path;
}

function sortLocationOptions(list: InventoryLocation[]) {
    return [...list].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko")
    );
}

/** 보관 위치 배지 문구 (1차 사이트 ~ 선택 경로) */
export function formatInventoryStockLocationBadge(
    stock: { locationId: string; site?: InventorySite },
    locations: InventoryLocation[],
    fallbackSite: InventorySite = "factory"
): { label: string; located: boolean } {
    const site = stock.site ?? fallbackSite;
    const siteLabel =
        LOCATION_SITE_OPTIONS.find((o) => o.id === site)?.label ?? "공장";
    if (!stock.locationId) {
        return { label: siteLabel, located: false };
    }
    const path = locationAncestorIds(locations, stock.locationId)
        .map((id) => locations.find((l) => l.id === id)?.name)
        .filter((name): name is string => !!name);
    if (path.length === 0) {
        return { label: siteLabel, located: false };
    }
    return { label: `${siteLabel} · ${path.join(" › ")}`, located: true };
}

export function LocationCascadePicker({
    locations,
    value,
    site,
    disabled,
    onChange,
    onSiteChange,
    className = "",
}: {
    locations: InventoryLocation[];
    value: string;
    site: InventorySite;
    preferredSite?: InventorySite;
    disabled?: boolean;
    onChange: (locationId: string) => void;
    onSiteChange: (site: InventorySite) => void;
    className?: string;
}) {
    /** 지금 보고 있는 폴더 경로(비어 있으면 사이트 루트). 선택값과 별개 */
    const [folderPath, setFolderPath] = useState<string[]>([]);

    useEffect(() => {
        if (!value) {
            setFolderPath([]);
            return;
        }
        const loc = locations.find((l) => l.id === value);
        if (!loc) return;
        const ancestors = locationAncestorIds(locations, value);
        const hasChildren = locations.some((c) => c.parentId === value);
        setFolderPath(hasChildren ? ancestors : ancestors.slice(0, -1));
    }, [value, locations]);

    const folderNodes = useMemo(
        () =>
            folderPath
                .map((id) => locations.find((l) => l.id === id))
                .filter((l): l is InventoryLocation => !!l),
        [folderPath, locations]
    );

    const folderId =
        folderPath.length === 0 ? null : folderPath[folderPath.length - 1] ?? null;

    const currentOptions = useMemo(() => {
        const list =
            folderId == null
                ? locations.filter((l) => l.site === site && !l.parentId)
                : locations.filter((l) => l.parentId === folderId);
        return sortLocationOptions(list).map((l) => ({
            id: l.id,
            label: l.name,
            hasChildren: locations.some((c) => c.parentId === l.id),
        }));
    }, [locations, site, folderId]);

    const pickOption = (id: string, hasChildren: boolean) => {
        onChange(id);
        if (hasChildren) {
            setFolderPath(folderId == null ? [id] : [...folderPath, id]);
        }
    };

    const goToFolder = (index: number) => {
        if (index < 0) {
            setFolderPath([]);
            onChange("");
            return;
        }
        const next = folderPath.slice(0, index + 1);
        setFolderPath(next);
        onChange(next[next.length - 1] ?? "");
    };

    const switchSite = (next: InventorySite) => {
        if (next === site) return;
        setFolderPath([]);
        // site + location 해제는 onSiteChange 한 번으로 (연속 setForm 덮어쓰기 방지)
        onSiteChange(next);
    };

    return (
        <div
            className={`min-w-0 flex-1 overflow-hidden rounded-xl border border-gray-200 bg-white ${className}`}
        >
            <div className="flex items-center justify-between gap-2 border-b border-gray-100 bg-gray-50/80 px-2.5 py-2">
                <div
                    className="inline-flex rounded-lg bg-gray-200/70 p-0.5"
                    role="tablist"
                    aria-label="보관 사이트"
                >
                    {LOCATION_SITE_OPTIONS.map((opt) => {
                        const active = site === opt.id;
                        return (
                            <button
                                key={opt.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                disabled={disabled}
                                onClick={() => switchSite(opt.id)}
                                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-all disabled:opacity-50 ${
                                    active
                                        ? "bg-white text-gray-900 shadow-sm"
                                        : "text-gray-500 hover:text-gray-800"
                                }`}
                            >
                                {opt.label}
                            </button>
                        );
                    })}
                </div>
                <button
                    type="button"
                    disabled={disabled || !value}
                    className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-gray-400 transition-colors hover:bg-white hover:text-gray-700 disabled:pointer-events-none disabled:opacity-30"
                    onClick={() => {
                        setFolderPath([]);
                        onChange("");
                    }}
                >
                    미지정
                </button>
            </div>

            <div className="flex flex-col gap-2.5 px-2.5 py-2.5">
                {folderNodes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-0.5 text-[11px] md:text-xs">
                        <button
                            type="button"
                            disabled={disabled}
                            className="rounded px-1.5 py-0.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
                            onClick={() => goToFolder(-1)}
                        >
                            전체
                        </button>
                        {folderNodes.map((node, index) => (
                            <span
                                key={node.id}
                                className="inline-flex min-w-0 items-center gap-0.5"
                            >
                                <IconChevronRight className="h-3 w-3 shrink-0 text-gray-300" />
                                <button
                                    type="button"
                                    disabled={disabled}
                                    className={`max-w-[9rem] truncate rounded px-1.5 py-0.5 transition-colors hover:bg-gray-100 disabled:opacity-50 ${
                                        index === folderNodes.length - 1
                                            ? "font-semibold text-gray-900"
                                            : "text-gray-500 hover:text-gray-800"
                                    }`}
                                    onClick={() => goToFolder(index)}
                                >
                                    {node.name}
                                </button>
                            </span>
                        ))}
                    </div>
                )}

                {currentOptions.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                        {currentOptions.map((opt) => {
                            const active = value === opt.id;
                            return (
                                <button
                                    key={opt.id}
                                    type="button"
                                    disabled={disabled}
                                    title={opt.label}
                                    onClick={() =>
                                        pickOption(opt.id, opt.hasChildren)
                                    }
                                    className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-all disabled:opacity-50 ${
                                        active
                                            ? "border-gray-800 bg-gray-800 text-white shadow-sm"
                                            : "border-gray-200 bg-gray-50 text-gray-700 hover:border-gray-300 hover:bg-white hover:shadow-sm"
                                    }`}
                                >
                                    <span className="truncate">{opt.label}</span>
                                    {opt.hasChildren ? (
                                        <IconChevronRight
                                            className={`h-3.5 w-3.5 shrink-0 ${
                                                active
                                                    ? "text-white/70"
                                                    : "text-gray-400"
                                            }`}
                                        />
                                    ) : null}
                                </button>
                            );
                        })}
                    </div>
                ) : folderPath.length === 0 ? (
                    <p className="py-1 text-xs text-gray-400">
                        등록된 위치가 없습니다.
                    </p>
                ) : null}
            </div>
        </div>
    );
}

function normalizeCategoryText(value: string) {
    // 공백·하이픈·특수문자·대소문자 무시 (해시태그/자재명 검색 공통)
    return normalizeSearchText(value);
}

function parseInventoryQuantity(value: string) {
    const raw = value.trim().replace(/,/g, "");
    if (!raw) return null;
    if (/^\d+(\.\d+)?$/.test(raw)) return Number(raw);
    return null;
}

function QuantityStepperButtons({
    disabled,
    onIncrement,
    onDecrement,
}: {
    disabled?: boolean;
    onIncrement: () => void;
    onDecrement: () => void;
}) {
    return (
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex flex-col gap-0.5">
            <button
                type="button"
                disabled={disabled}
                onClick={onIncrement}
                className="w-6 h-5 flex items-center justify-center text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-t transition-colors disabled:opacity-40"
                aria-label="수량 증가"
            >
                <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none">
                    <path
                        d="M18 15L12 9L6 15"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </button>
            <button
                type="button"
                disabled={disabled}
                onClick={onDecrement}
                className="w-6 h-5 flex items-center justify-center text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-b transition-colors disabled:opacity-40"
                aria-label="수량 감소"
            >
                <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none">
                    <path
                        d="M6 9L12 15L18 9"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </button>
        </div>
    );
}

/** 말단 카테고리명·해시태그만 매칭 (상위 경로명은 검색 대상 아님) */
function scoreCategoryMatch(
    query: string,
    cat: { name: string; depth: number },
    hashtagLabels: string[]
) {
    const rawQuery = query.trim();
    if (!rawQuery) return 0;
    const chosungOnly = isChosungOnlyQuery(rawQuery);
    const q = normalizeCategoryText(rawQuery);
    if (!q) return 0;
    const name = normalizeCategoryText(cat.name);
    const hashtags = hashtagLabels
        .map((label) => normalizeCategoryText(label))
        .filter(Boolean);
    let score = 0;

    // 초성만 입력 시: 일반 문자열 역포함(q.includes(tag))으로
    // "ㅎㅁㄹ"이 "#해머"(ㅎㅁ)에 걸리지 않게 초성 매칭만 사용
    if (chosungOnly) {
        const queryCho = rawQuery.replace(/\s+/g, "");
        const nameCho = extractChosung(cat.name);
        if (nameCho === queryCho) score = Math.max(score, 92);
        else if (matchesChosung(cat.name, queryCho)) score = Math.max(score, 78);

        for (const tag of hashtagLabels) {
            const tagCho = extractChosung(tag);
            // 검색어가 해시태그 초성보다 길면 풀림 (ㅎㅁ → ㅎㅁㄹ 시 #해머 해제)
            if (queryCho.length > tagCho.length) continue;
            if (tagCho === queryCho) score = Math.max(score, 90);
            else if (matchesChosung(tag, queryCho)) score = Math.max(score, 80);
        }

        if (score > 0) score += Math.min(cat.depth, 6);
        return score;
    }

    if (name === q) score = 100;
    else if (name.includes(q) || q.includes(name)) score = 80;

    for (const tag of hashtags) {
        if (tag === q) score = Math.max(score, 98);
        else if (tag.includes(q) || q.includes(tag)) score = Math.max(score, 85);
    }

    // 일반 한글은 초성으로 풀지 않음 (샤클→ㅅㅋ→소켓 오탐 방지).
    // 초성 검색은 위 chosungOnly 분기 또는 토큰이 초성만일 때만.

    const tokens = rawQuery
        .toLowerCase()
        .replace(/^#+/, "")
        .split(/[\s\-_/·,#]+/)
        .filter((t) => t.length >= 2);
    for (const token of tokens) {
        const t = normalizeCategoryText(token);
        if (!t) continue;
        if (name === t) score = Math.max(score, 95);
        else if (name.includes(t) || t.includes(name)) score = Math.max(score, 75);
        for (const tag of hashtags) {
            if (tag === t) score = Math.max(score, 96);
            else if (tag.includes(t) || t.includes(tag)) score = Math.max(score, 82);
        }
        if (isChosungOnlyQuery(token)) {
            if (matchesKoreanSearch(cat.name, token)) {
                score = Math.max(score, 78);
            }
            for (const tag of hashtagLabels) {
                if (matchesKoreanSearch(tag, token)) {
                    score = Math.max(score, 76);
                }
            }
        }
    }

    // 구체적(깊은) 카테고리를 조금 더 우선
    if (score > 0) score += Math.min(cat.depth, 6);
    return score;
}

type FlatCategory = InventoryCategory & { depth: number; pathLabel: string };

function UncategorizedCategoryChip({
    id,
    name,
    selected,
    disabled,
    onSelect,
}: {
    id: string;
    name: string;
    selected: boolean;
    disabled: boolean;
    onSelect: (id: string) => void;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            title={name}
            onClick={() => onSelect(selected ? "" : id)}
            className={`inline-flex items-center gap-1.5 rounded-md border border-dashed px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                selected
                    ? "border-gray-500 border-solid bg-gray-200 text-gray-800"
                    : "border-gray-300 bg-white/60 text-gray-500 hover:border-gray-400 hover:bg-white hover:text-gray-700"
            }`}
        >
            <span
                className={`h-1.5 w-1.5 rounded-sm ${
                    selected ? "bg-gray-600" : "bg-gray-300"
                }`}
                aria-hidden
            />
            {name}
        </button>
    );
}

function CategorySuggestionCard({
    category,
    categories,
    selected,
    disabled,
    onSelect,
}: {
    category: FlatCategory;
    categories: InventoryCategory[];
    selected: boolean;
    disabled: boolean;
    onSelect: (id: string) => void;
}) {
    const appearance = resolveInventoryCategoryImage(categories, category.id);
    const imagePath =
        (appearance.sourceCategoryId
            ? categories.find((c) => c.id === appearance.sourceCategoryId)
                  ?.imagePath
            : null) || category.imagePath;
    const imageUrl = appearance.url || category.imageUrl;
    const hasImage = !!(imageUrl || imagePath);

    return (
        <button
            type="button"
            disabled={disabled}
            title={category.pathLabel}
            onClick={() => onSelect(selected ? "" : category.id)}
            className={`flex min-w-0 items-center gap-2 rounded-xl border px-2 py-2 text-left transition-colors disabled:opacity-50 ${
                selected
                    ? "border-gray-900 bg-gray-900 text-white shadow-sm"
                    : "border-gray-200 bg-white text-gray-900 hover:border-gray-400 hover:bg-gray-50"
            }`}
        >
            <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg ${
                    selected ? "bg-white/15" : "bg-gray-100"
                }`}
            >
                {hasImage ? (
                    <InventorySignedImage
                        src={imageUrl}
                        storagePath={imagePath}
                        alt={category.name}
                        className="h-full w-full object-contain"
                    />
                ) : (
                    <span
                        className={`text-[10px] ${
                            selected ? "text-white/50" : "text-gray-300"
                        }`}
                    >
                        —
                    </span>
                )}
            </div>
            <span className="min-w-0 flex-1 truncate text-xs font-medium leading-snug">
                {category.name}
            </span>
        </button>
    );
}

export type InventoryItemStockDraft = {
    key: string;
    id?: string;
    locationId: string;
    /** 1차 사이트 (공장/작업팀) — 위치 미선택이어도 배지·선택 UI에 사용 */
    site: InventorySite;
    slotCode: string;
    quantity: string;
};

export type InventoryItemFormValues = {
    name: string;
    spec: string;
    categoryId: string;
    unit: string;
    minQuantity: string;
    note: string;
    /** 모델명 (선택) */
    modelName: string;
    /** 제조사 */
    manufacturer: string;
    /** 카테고리 formFields 입력값 */
    fieldValues: Record<string, string>;
    /** 선택된 카테고리 버튼 id 목록 */
    activeButtonIds: string[];
    stocks: InventoryItemStockDraft[];
    removedStockIds?: string[];
    newPhotos: File[];
    newPreviews: string[];
    existingPhotos: Array<{ id: string; url: string }>;
    removePhotoIds: string[];
};

export function createEmptyInventoryItemFormValues(): InventoryItemFormValues {
    return {
        name: "",
        spec: "",
        categoryId: "",
        unit: "EA",
        minQuantity: "0",
        note: "",
        modelName: "",
        manufacturer: "",
        fieldValues: {},
        activeButtonIds: [],
        stocks: [
            {
                key: `new-${Date.now()}`,
                locationId: "",
                site: "factory",
                slotCode: "",
                quantity: "1",
            },
        ],
        newPhotos: [],
        newPreviews: [],
        existingPhotos: [],
        removePhotoIds: [],
    };
}

interface InventoryItemFormProps {
    editing: boolean;
    values: InventoryItemFormValues;
    onChange: (next: InventoryItemFormValues) => void;
    categories: InventoryCategory[];
    locations: InventoryLocation[];
    /** 위치 선택 1차 기본 (현재 페이지 사이트) */
    preferredLocationSite?: InventorySite;
    disabled?: boolean;
    /** 모바일 카메라/앨범 열기 직전 호출 (복귀 시 패널 닫힘 방지) */
    onPickFile?: () => void;
}

export default function InventoryItemForm({
    editing,
    values,
    onChange,
    categories,
    locations,
    preferredLocationSite = "factory",
    disabled = false,
    onPickFile,
}: InventoryItemFormProps) {
    const { showError } = useToast();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [categoryTreeOpen, setCategoryTreeOpen] = useState(true);
    const [photoAreaHovered, setPhotoAreaHovered] = useState(false);
    const flatCategories = flattenInventoryCategories(categories);
    const visibleExisting = values.existingPhotos.filter(
        (p) => !values.removePhotoIds.includes(p.id)
    );
    const selectedCategory = flatCategories.find((c) => c.id === values.categoryId) ?? null;
    // 3단계+ 조상 설정 상속 + 기본 수량·EA
    const categoryFields = resolveInventoryCategoryFormFields(
        selectedCategory,
        categories
    );
    const categoryButtonGroups = resolveInventoryCategoryFormButtonGroups(
        selectedCategory,
        categories
    );
    const quantityField =
        categoryFields.find(isInventoryQuantityFormField) ?? null;
    const quantityStock = editing && values.stocks.length > 1 ? values.stocks[0] : null;
    const textCategoryFields = categoryFields.filter(
        (field) => !isInventoryDateFormField(field)
    );
    const dateCategoryFields = categoryFields.filter(isInventoryDateFormField);

    const uncategorizedCategory = useMemo(
        () => findInventoryUncategorizedCategory(categories),
        [categories]
    );

    const selectedHashtags = useMemo(() => {
        if (!selectedCategory) return [] as string[];
        return resolveInventoryCategoryFormHashtags(
            selectedCategory,
            categories
        )
            .map((tag) => tag.label.trim())
            .filter(Boolean);
    }, [categories, selectedCategory]);

    const suggestedLeaves = useMemo(() => {
        const query = values.name.trim();
        const parentIds = new Set(
            flatCategories.map((c) => c.parentId).filter((id): id is string => !!id)
        );
        const uncategorizedFlat =
            uncategorizedCategory &&
            (flatCategories.find((c) => c.id === uncategorizedCategory.id) ??
                ({
                    ...uncategorizedCategory,
                    depth: 1,
                    pathLabel: uncategorizedCategory.name,
                } as FlatCategory));

        // 자재명 없으면 「미분류」만 박스에 표시
        if (query.length < 1) {
            return uncategorizedFlat ? [uncategorizedFlat] : [];
        }

        // 말단(하위 없는) 카테고리만 제안 — 미분류는 항상 포함
        const scored = flatCategories
            .filter(
                (cat) =>
                    !parentIds.has(cat.id) || isInventoryUncategorizedCategory(cat)
            )
            .map((cat) => {
                const hashtags = resolveInventoryCategoryFormHashtags(
                    cat,
                    categories
                ).map((tag) => tag.label);
                const base = scoreCategoryMatch(query, cat, hashtags);
                const score = isInventoryUncategorizedCategory(cat)
                    ? Math.max(base, 1)
                    : base;
                return { cat, score };
            })
            .filter((row) => row.score > 0)
            .sort(
                (a, b) =>
                    b.score - a.score ||
                    b.cat.depth - a.cat.depth ||
                    a.cat.pathLabel.localeCompare(b.cat.pathLabel, "ko")
            );
        const leaves = scored.slice(0, 16).map((row) => row.cat);
        if (
            uncategorizedFlat &&
            !leaves.some((c) => c.id === uncategorizedFlat.id)
        ) {
            leaves.push(uncategorizedFlat);
        }
        return leaves;
    }, [categories, flatCategories, uncategorizedCategory, values.name]);

    // 선택됨: 선택 카테고리 고정 표시.
    // 자재명이 선택명과 같거나 비면 선택만, 다른 검색어면 선택 아래 검색 결과 나열.
    const visibleSuggestions = (() => {
        if (!values.categoryId) return suggestedLeaves;

        const selected =
            suggestedLeaves.find((c) => c.id === values.categoryId) ??
            flatCategories.find((c) => c.id === values.categoryId) ??
            null;
        if (!selected) return suggestedLeaves;

        const query = values.name.trim();
        const nameMatchesSelected =
            !query ||
            normalizeCategoryText(query) ===
                normalizeCategoryText(selected.name);

        if (nameMatchesSelected) return [selected];

        const others = suggestedLeaves.filter(
            (c) => c.id !== values.categoryId
        );
        return [selected, ...others];
    })();
    const selectedSuggestion =
        values.categoryId
            ? visibleSuggestions.find((c) => c.id === values.categoryId) ?? null
            : null;
    const restSuggestions = visibleSuggestions.filter(
        (c) => c.id !== values.categoryId
    );
    const uncategorizedSuggestions = restSuggestions.filter((c) =>
        isInventoryUncategorizedCategory(c)
    );
    const otherLeafSuggestions = restSuggestions.filter(
        (c) => !isInventoryUncategorizedCategory(c)
    );
    const selectedLeafSuggestion =
        selectedSuggestion &&
        !isInventoryUncategorizedCategory(selectedSuggestion)
            ? selectedSuggestion
            : null;
    const selectedUncategorized =
        selectedSuggestion &&
        isInventoryUncategorizedCategory(selectedSuggestion)
            ? selectedSuggestion
            : null;

    const patch = (partial: Partial<InventoryItemFormValues>) => {
        onChange({ ...values, ...partial });
    };

    const applyCategoryId = (categoryId: string) => {
        if (!categoryId) {
            setCategoryTreeOpen(true);
            patch({
                categoryId: "",
                fieldValues: {},
                activeButtonIds: [],
            });
            return;
        }
        const cat = flatCategories.find((c) => c.id === categoryId) ?? null;
        const fields = resolveInventoryCategoryFormFields(cat, categories);
        const groups = resolveInventoryCategoryFormButtonGroups(cat, categories);
        const qty = fields.find(isInventoryQuantityFormField);
        const nextValues: Record<string, string> = {};
        for (const field of fields) {
            if (isInventoryQuantityFormField(field)) {
                if (editing) continue;
                nextValues[field.id] =
                    values.fieldValues[field.id] ??
                    values.stocks[0]?.quantity ??
                    "1";
                continue;
            }
            nextValues[field.id] = values.fieldValues[field.id] ?? "";
        }
        const nextUnit = qty?.unit?.trim() || values.unit || "EA";
        const nextStocks =
            values.stocks.length > 0
                ? values.stocks.map((s, i) =>
                      i === 0
                          ? {
                                ...s,
                                quantity:
                                    nextValues[qty?.id ?? ""] || s.quantity || "1",
                            }
                          : s
                  )
                : values.stocks;
        patch({
            categoryId,
            // 카테고리 선택 시 자재명을 해당 카테고리명으로 맞춤 (미분류는 제외)
            name:
                cat && !isInventoryUncategorizedCategory(cat)
                    ? cat.name.trim() || values.name
                    : values.name,
            unit: editing ? values.unit : nextUnit,
            fieldValues: nextValues,
            stocks: editing ? values.stocks : nextStocks,
            activeButtonIds: values.activeButtonIds.filter((id) =>
                flattenInventoryCategoryFormButtons(groups).some((b) => b.id === id)
            ),
        });
    };

    const setFieldValue = (field: InventoryCategoryFormField, value: string) => {
        const nextFieldValues = { ...values.fieldValues, [field.id]: value };
        if (isInventoryQuantityFormField(field)) {
            const nextStocks =
                values.stocks.length > 0
                    ? values.stocks.map((s, i) =>
                          i === 0 ? { ...s, quantity: value } : s
                      )
                    : [
                          {
                              key: `new-${Date.now()}`,
                              locationId: "",
                              site: preferredLocationSite,
                              slotCode: "",
                              quantity: value || "0",
                          },
                      ];
            patch({
                fieldValues: editing ? values.fieldValues : nextFieldValues,
                stocks: nextStocks,
                unit: editing ? values.unit : field.unit.trim() || values.unit || "EA",
            });
            return;
        }
        patch({ fieldValues: nextFieldValues });
    };

    const toggleGroupButton = (
        group: InventoryCategoryFormButtonGroup,
        buttonId: string
    ) => {
        const active = values.activeButtonIds.includes(buttonId);
        const groupButtonIds = new Set(group.buttons.map((b) => b.id));
        let nextIds: string[];
        if (group.selection === "single") {
            const withoutGroup = values.activeButtonIds.filter(
                (id) => !groupButtonIds.has(id)
            );
            nextIds = active ? withoutGroup : [...withoutGroup, buttonId];
        } else {
            nextIds = active
                ? values.activeButtonIds.filter((id) => id !== buttonId)
                : [...values.activeButtonIds, buttonId];
        }
        patch({
            activeButtonIds: normalizeInventoryActiveButtonIds(
                nextIds,
                categoryButtonGroups
            ),
        });
    };

    const updateStock = (index: number, partial: Partial<InventoryItemStockDraft>) => {
        const nextStocks = values.stocks.map((s, i) =>
            i === index ? { ...s, ...partial } : s
        );
        const nextFieldValues = { ...values.fieldValues };
        if (!editing && index === 0 && partial.quantity != null && quantityField) {
            nextFieldValues[quantityField.id] = partial.quantity;
        }
        patch({ stocks: nextStocks, fieldValues: nextFieldValues });
    };

    const addStock = () => {
        patch({
            stocks: [
                ...values.stocks,
                {
                    key: `new-${Date.now()}`,
                    locationId: "",
                    site: preferredLocationSite,
                    slotCode: "",
                    quantity: "0",
                },
            ],
        });
    };

    const removeStock = (index: number) => {
        if (values.stocks.length <= 1) return;
        const stock = values.stocks[index];
        if (stock.id && Number(stock.quantity.replace(/,/g, "")) !== 0) {
            showError("수량이 남은 위치는 삭제할 수 없습니다. 먼저 재고를 이동하거나 수량을 조정해 주세요.");
            return;
        }
        patch({
            stocks: values.stocks.filter((_, i) => i !== index),
            removedStockIds: stock.id ? [...(values.removedStockIds ?? []), stock.id] : values.removedStockIds,
        });
    };

    const appendImageFiles = (incoming: File[]) => {
        const images = incoming.filter((file) => file.type.startsWith("image/"));
        if (images.length === 0) {
            if (incoming.length > 0) showError("이미지만 첨부할 수 있습니다.");
            return;
        }
        if (images.length < incoming.length) {
            showError("이미지 외 파일은 제외하고 첨부했습니다.");
        }
        patch({
            newPhotos: [...values.newPhotos, ...images],
            newPreviews: [
                ...values.newPreviews,
                ...images.map((f) => URL.createObjectURL(f)),
            ],
        });
    };

    const handleFiles = (fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return;
        appendImageFiles(Array.from(fileList));
    };

    const { dragging: photoDragging, dropHandlers: photoDropHandlers } =
        useReceiptDropTarget((files) => {
            if (disabled) return;
            appendImageFiles(files);
        }, disabled);

    useReceiptPasteAndDropGuard((files) => {
        if (disabled || !photoAreaHovered) return false;
        const images = files
            .filter((file) => file.type.startsWith("image/"))
            .map(nameCapturedImage);
        if (images.length === 0) {
            showError("이미지만 첨부할 수 있습니다.");
            return true;
        }
        appendImageFiles(images);
        return true;
    }, !disabled);

    const removeNewPhoto = (index: number) => {
        URL.revokeObjectURL(values.newPreviews[index]);
        patch({
            newPhotos: values.newPhotos.filter((_, i) => i !== index),
            newPreviews: values.newPreviews.filter((_, i) => i !== index),
        });
    };

    const hasAnyPhoto =
        visibleExisting.length > 0 || values.newPreviews.length > 0;

    return (
        <div className="flex flex-col gap-3">
            <Input
                label="자재명"
                required
                value={values.name}
                onChange={(name) => patch({ name })}
                placeholder="자재명 (초성 검색 가능)"
                disabled={disabled}
            />
            {selectedHashtags.length > 0 ? (
                <div className="-mt-1 flex flex-wrap gap-1.5">
                    {selectedHashtags.map((label) => (
                        <Chip
                            key={label}
                            color="gray-500"
                            variant="outline"
                            size="sm"
                        >
                            {label}
                        </Chip>
                    ))}
                </div>
            ) : null}
            <div>
                <p className="text-sm font-medium text-gray-700 mb-2">
                    카테고리 <span className="text-red-500">*</span>
                </p>
                <div
                    className={`rounded-xl bg-gray-50 px-3 py-3 overflow-hidden ${
                        selectedCategory && !categoryTreeOpen ? "" : "min-h-[88px]"
                    } ${disabled ? "opacity-70" : ""}`}
                >
                    {selectedCategory && (
                        <div
                            className={`flex items-start justify-between gap-2 ${
                                categoryTreeOpen ? "mb-2" : ""
                            }`}
                        >
                            <p
                                className={`min-w-0 flex-1 text-xs text-gray-500 ${
                                    categoryTreeOpen ? "truncate" : "break-words"
                                }`}
                                title={selectedCategory.pathLabel}
                            >
                                선택:{" "}
                                <span className="font-medium text-gray-800">
                                    {selectedCategory.pathLabel}
                                </span>
                            </p>
                            <button
                                type="button"
                                disabled={disabled}
                                className="shrink-0 text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                                onClick={() => setCategoryTreeOpen(!categoryTreeOpen)}
                            >
                                {categoryTreeOpen ? "접기" : "펼치기"}
                            </button>
                        </div>
                    )}

                    {(!selectedCategory || categoryTreeOpen) &&
                        (visibleSuggestions.length === 0 ? (
                            <p className="text-sm text-gray-400 py-2">
                                {values.name.trim()
                                    ? "관련 카테고리가 없습니다. 「미분류」를 선택하세요."
                                    : "자재명을 입력하면 관련 카테고리가 표시됩니다. 또는 「미분류」를 선택하세요."}
                            </p>
                        ) : (
                            <div className="flex flex-col gap-2.5 py-0.5">
                                {selectedUncategorized && (
                                    <UncategorizedCategoryChip
                                        id={selectedUncategorized.id}
                                        name={selectedUncategorized.name}
                                        selected
                                        disabled={disabled}
                                        onSelect={applyCategoryId}
                                    />
                                )}
                                {selectedLeafSuggestion && (
                                    <div className="grid grid-cols-2 gap-2">
                                        <CategorySuggestionCard
                                            category={selectedLeafSuggestion}
                                            categories={categories}
                                            selected
                                            disabled={disabled}
                                            onSelect={applyCategoryId}
                                        />
                                    </div>
                                )}
                                {(uncategorizedSuggestions.length > 0 ||
                                    otherLeafSuggestions.length > 0) &&
                                    (selectedUncategorized ||
                                        selectedLeafSuggestion) && (
                                        <div
                                            className="border-t border-gray-200/80"
                                            aria-hidden
                                        />
                                    )}
                                {uncategorizedSuggestions.map((cat) => (
                                    <UncategorizedCategoryChip
                                        key={cat.id}
                                        id={cat.id}
                                        name={cat.name}
                                        selected={false}
                                        disabled={disabled}
                                        onSelect={applyCategoryId}
                                    />
                                ))}
                                {otherLeafSuggestions.length > 0 && (
                                    <div className="grid grid-cols-2 gap-2">
                                        {otherLeafSuggestions.map((cat) => (
                                            <CategorySuggestionCard
                                                key={cat.id}
                                                category={cat}
                                                categories={categories}
                                                selected={false}
                                                disabled={disabled}
                                                onSelect={applyCategoryId}
                                            />
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}
                </div>
            </div>

            {selectedCategory &&
                (textCategoryFields.length > 0 ||
                    categoryButtonGroups.length > 0 ||
                    dateCategoryFields.length > 0) && (
                <div className="flex flex-col gap-3">
                    {textCategoryFields.length > 0 && (
                        <div className="flex flex-col gap-3">
                            <p className="text-sm font-medium text-gray-700">입력란</p>
                            <div className="grid grid-cols-2 gap-2 sm:gap-3">
                                {textCategoryFields.map((field) => {
                                    const isQty = isInventoryQuantityFormField(field);
                                    const fieldValue = isQty
                                        ? values.stocks[0]?.quantity ?? ""
                                        : values.fieldValues[field.id] ?? "";
                                    const showUnit = isQty || !!field.unit.trim();
                                    const unitFirst =
                                        showUnit && !!field.unitFirst && !isQty;
                                    const unitBox = showUnit ? (
                                        <div
                                            className="flex h-12 min-w-[2.75rem] items-center justify-center rounded-xl border border-gray-200 bg-gray-50 px-2 text-sm text-gray-700"
                                            aria-label="단위"
                                        >
                                            {isQty
                                                ? values.unit || field.unit || "EA"
                                                : field.unit}
                                        </div>
                                    ) : null;
                                    const valueInput = isQty ? (
                                        <div className="flex min-w-0 flex-col gap-2">
                                            <label className="block text-sm font-medium text-gray-700">
                                                {field.label}
                                                {quantityStock && ` (${formatInventoryStockLocationBadge(
                                                    quantityStock, locations, preferredLocationSite
                                                ).label}${quantityStock.slotCode ? ` · ${quantityStock.slotCode}` : ""})`}
                                            </label>
                                            <div className="relative h-12">
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    value={fieldValue}
                                                    onChange={(e) =>
                                                        setFieldValue(field, e.target.value)
                                                    }
                                                    placeholder={field.label}
                                                    disabled={disabled || editing}
                                                    className="h-full w-full rounded-xl border border-gray-200 bg-white px-4 pr-12 text-base text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
                                                />
                                                <QuantityStepperButtons
                                                    disabled={disabled || editing}
                                                    onIncrement={() => {
                                                        const parsed =
                                                            parseInventoryQuantity(fieldValue);
                                                        setFieldValue(
                                                            field,
                                                            String(
                                                                parsed != null
                                                                    ? parsed + 1
                                                                    : 1
                                                            )
                                                        );
                                                    }}
                                                    onDecrement={() => {
                                                        const parsed =
                                                            parseInventoryQuantity(fieldValue);
                                                        if (parsed == null) {
                                                            setFieldValue(field, "1");
                                                            return;
                                                        }
                                                        setFieldValue(
                                                            field,
                                                            String(Math.max(0, parsed - 1))
                                                        );
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        <Input
                                            label={field.label}
                                            value={fieldValue}
                                            onChange={(v) => setFieldValue(field, v)}
                                            placeholder={field.label}
                                            disabled={disabled}
                                        />
                                    );
                                    if (!showUnit) {
                                        return (
                                            <div key={field.id} className="min-w-0">
                                                {valueInput}
                                            </div>
                                        );
                                    }
                                    return (
                                        <div
                                            key={field.id}
                                            className={`grid min-w-0 gap-1.5 items-end sm:gap-2 ${
                                                unitFirst
                                                    ? "grid-cols-[auto_minmax(0,1fr)]"
                                                    : "grid-cols-[minmax(0,1fr)_auto]"
                                            }`}
                                        >
                                            {unitFirst ? (
                                                <>
                                                    {unitBox}
                                                    {valueInput}
                                                </>
                                            ) : (
                                                <>
                                                    {valueInput}
                                                    {unitBox}
                                                </>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                    {categoryButtonGroups.map((group) =>
                        group.buttons.length === 0 ? null : (
                            <div key={group.id} className="flex flex-col gap-2">
                                <p className="text-sm font-medium text-gray-700">
                                    {group.name || "버튼"}
                                    <span className="ml-1.5 text-xs font-normal text-gray-400">
                                        {group.selection === "single"
                                            ? "한 개만"
                                            : "중복 가능"}
                                    </span>
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    {group.buttons.map((btn) => {
                                        const active =
                                            values.activeButtonIds.includes(btn.id);
                                        return (
                                            <Button
                                                key={btn.id}
                                                type="button"
                                                variant={active ? "primary" : "outline"}
                                                size="lg"
                                                disabled={disabled}
                                                onClick={() =>
                                                    toggleGroupButton(group, btn.id)
                                                }
                                            >
                                                {btn.label}
                                            </Button>
                                        );
                                    })}
                                </div>
                            </div>
                        )
                    )}
                    {dateCategoryFields.length > 0 && (
                        <div className="flex flex-col gap-3">
                            <p className="text-sm font-medium text-gray-700">날짜</p>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                                {dateCategoryFields.map((field) => {
                                    const dateValue =
                                        values.fieldValues[field.id] ?? "";
                                    const dday =
                                        isInventoryDateDdayField(field) &&
                                        dateValue
                                            ? getInventoryDateDdayInfo(
                                                  dateValue,
                                                  getInventoryDateDdayWarnDays(
                                                      field
                                                  )
                                              )
                                            : null;
                                    return (
                                        <div
                                            key={field.id}
                                            className="flex min-w-0 flex-col gap-1.5"
                                        >
                                            <DatePicker
                                                label={field.label}
                                                value={dateValue}
                                                onChange={(v) =>
                                                    setFieldValue(field, v)
                                                }
                                                placeholder="날짜 선택"
                                                displayFormat="korean"
                                                maxYear={
                                                    new Date().getFullYear() + 20
                                                }
                                                className={
                                                    disabled
                                                        ? "pointer-events-none opacity-50"
                                                        : ""
                                                }
                                            />
                                            {dday ? (
                                                <Chip
                                                    color={ddayChipColor(
                                                        dday.status
                                                    )}
                                                    variant="solid"
                                                    size="sm"
                                                    className="w-fit"
                                                >
                                                    {dday.label}
                                                </Chip>
                                            ) : null}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <Input
                    label="제조사"
                    value={values.manufacturer}
                    onChange={(v) => patch({ manufacturer: v })}
                    placeholder="예: TOHNICHI"
                    disabled={disabled}
                />
                <Input
                    label="모델명"
                    value={values.modelName}
                    onChange={(v) => patch({ modelName: v })}
                    placeholder="예: CD-700"
                    disabled={disabled}
                />
            </div>

            <div>
                <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-medium text-gray-700">보관 위치</p>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled || editing}
                        icon={<IconPlus className="w-4 h-4" />}
                        onClick={addStock}
                    >
                        위치 추가
                    </Button>
                </div>
                {editing && (
                    <p className="mb-2 text-sm text-gray-500">
                        재고 수량과 위치는 읽기 전용입니다. 이동하려면 상세 화면의 위치 배지를 선택하세요.
                    </p>
                )}
                <div className="flex flex-col gap-3">
                    {values.stocks.map((stock, index) => (
                        <div key={stock.key} className="flex items-start gap-2">
                            <LocationCascadePicker
                                locations={locations}
                                value={stock.locationId}
                                site={stock.site ?? preferredLocationSite}
                                preferredSite={preferredLocationSite}
                                disabled={disabled || editing}
                                onSiteChange={(nextSite) =>
                                    updateStock(index, {
                                        site: nextSite,
                                        locationId: "",
                                        slotCode: "",
                                    })
                                }
                                onChange={(locationId) => {
                                    if (locationId === stock.locationId) return;
                                    const loc = locations.find(
                                        (l) => l.id === locationId
                                    );
                                    updateStock(index, {
                                        locationId,
                                        slotCode: "",
                                        ...(loc ? { site: loc.site } : {}),
                                    });
                                }}
                            />
                            {!editing && values.stocks.length > 1 && (
                                <button
                                    type="button"
                                    className="mt-2 shrink-0 px-1 text-xs text-red-500 disabled:opacity-50"
                                    disabled={disabled}
                                    onClick={() => removeStock(index)}
                                    title="이 위치 삭제"
                                >
                                    삭제
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            <div>
                <p className="text-sm font-medium text-gray-700 mb-2">사진</p>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    disabled={disabled}
                    onChange={(e) => {
                        handleFiles(e.target.files);
                        e.target.value = "";
                    }}
                />
                <div
                    className={`relative w-full overflow-hidden rounded-xl bg-gray-50 transition-[outline-color,background-color] ${
                        photoDragging
                            ? `bg-blue-50 ${RECEIPT_DRAG_OVER_CLASS}`
                            : photoAreaHovered && !disabled
                              ? "pointer-fine:outline-2 pointer-fine:outline-blue-400"
                              : "outline-2 outline-transparent"
                    } ${disabled ? "opacity-60" : "cursor-pointer"}`}
                    onPointerEnter={(e) => {
                        if (e.pointerType === "mouse" && !disabled) {
                            setPhotoAreaHovered(true);
                        }
                    }}
                    onPointerLeave={() => setPhotoAreaHovered(false)}
                    onClick={() => {
                        if (disabled) return;
                        onPickFile?.();
                        fileInputRef.current?.click();
                    }}
                    {...(disabled ? {} : photoDropHandlers)}
                >
                    {hasAnyPhoto ? (
                        <div className="flex flex-wrap gap-2 p-3">
                            {visibleExisting.map((photo) => (
                                <div
                                    key={photo.id}
                                    className="relative h-16 w-16"
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <img
                                        src={photo.url}
                                        alt=""
                                        className="h-16 w-16 rounded-lg object-contain border border-gray-200 bg-white"
                                    />
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-gray-900 text-white text-xs disabled:opacity-50"
                                        onClick={() =>
                                            patch({
                                                removePhotoIds: [
                                                    ...values.removePhotoIds,
                                                    photo.id,
                                                ],
                                            })
                                        }
                                    >
                                        ×
                                    </button>
                                </div>
                            ))}
                            {values.newPreviews.map((url, index) => (
                                <div
                                    key={url}
                                    className="relative h-16 w-16"
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <img
                                        src={url}
                                        alt=""
                                        className="h-16 w-16 rounded-lg object-contain border border-gray-200 bg-white"
                                    />
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-gray-900 text-white text-xs disabled:opacity-50"
                                        onClick={() => removeNewPhoto(index)}
                                    >
                                        ×
                                    </button>
                                </div>
                            ))}
                            {!disabled ? (
                                <div className="flex h-16 min-w-[4rem] flex-1 items-center px-1">
                                    <ReceiptDropHint active={photoAreaHovered}>
                                        {photoDragging
                                            ? "여기에 놓으면 첨부됩니다"
                                            : photoAreaHovered
                                              ? "Ctrl+V로 여기에 붙여넣기 · 끌어다 놓기"
                                              : "끌어다 놓기 · 이 칸에 마우스를 올리고 Ctrl+V"}
                                    </ReceiptDropHint>
                                </div>
                            ) : null}
                        </div>
                    ) : (
                        <div className="flex min-h-[7.5rem] flex-col items-center justify-center gap-1 px-3 py-6 text-sm text-gray-400 pointer-events-none">
                            <span>
                                {photoDragging
                                    ? "여기에 놓으면 첨부됩니다"
                                    : "등록된 사진이 없습니다."}
                            </span>
                            {!disabled && !photoDragging ? (
                                <ReceiptDropHint active={photoAreaHovered}>
                                    {photoAreaHovered
                                        ? "Ctrl+V로 여기에 붙여넣기 · 끌어다 놓기"
                                        : "끌어다 놓기 · 이 칸에 마우스를 올리고 Ctrl+V"}
                                </ReceiptDropHint>
                            ) : null}
                        </div>
                    )}
                    {photoDragging && hasAnyPhoto ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-blue-50/80 text-sm font-medium text-blue-600 pointer-events-none">
                            여기에 놓으면 첨부됩니다
                        </div>
                    ) : null}
                </div>
                {!disabled ? (
                    <div className="mt-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                onPickFile?.();
                                fileInputRef.current?.click();
                            }}
                        >
                            + 사진 추가
                        </Button>
                    </div>
                ) : null}
            </div>

            <div className="flex flex-col gap-2">
                <label className="font-medium text-[14px] text-[#101828]">비고</label>
                <textarea
                    value={values.note}
                    onChange={(e) => patch({ note: e.target.value })}
                    placeholder="메모"
                    rows={3}
                    disabled={disabled}
                    className="w-full rounded-xl border border-gray-200 px-4 py-3 text-base text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-y disabled:bg-gray-50"
                />
            </div>
        </div>
    );
}
