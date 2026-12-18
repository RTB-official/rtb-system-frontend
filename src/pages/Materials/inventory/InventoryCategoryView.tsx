import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
    type MouseEvent,
    type ReactNode,
} from "react";
import {
    findInventoryUncategorizedCategory,
    flattenInventoryCategories,
    getInventoryCategoryDescendantIds,
    parseInventorySpecSortNumber,
    inventorySiteLabel,
    isInventoryUncategorizedCategory,
    resolveInventoryCategoryImage,
    type InventoryCategory,
    type InventoryItemListRow,
    type InventoryLocation,
    type InventorySite,
} from "../../../lib/inventoryApi";
import Chip from "../../../components/ui/Chip";
import { IconChevronRight } from "../../../components/icons/Icons";
import InventorySignedImage from "./InventorySignedImage";

interface InventoryCategoryViewProps {
    categories: InventoryCategory[];
    items: InventoryItemListRow[];
    locations?: InventoryLocation[];
    selectedCategoryId: string | null;
    onSelectCategory: (categoryId: string | null) => void;
    onSelectItem: (itemId: string, stockId: string | null, event?: MouseEvent | KeyboardEvent) => void;
    /** 있으면 카드 본문 클릭 시 상세, 체크박스는 onSelectItem(이동 선택) */
    onOpenItem?: (itemId: string, stockId: string | null) => void;
    /** list=라벨에만 사진 + 가로 목록, card=기존 카드 그리드 */
    viewMode?: "list" | "card";
    canManage?: boolean;
    onEditMasters?: () => void;
    onCategoriesChanged?: () => void;
    highlightItemId?: string | null;
    /** 위치이동 바구니 선택 모드 */
    selectionMode?: boolean;
    selectedStockIds?: Set<string>;
}

/**
 * 카드 배지용 위치 문구.
 * 공장 → "공장" (세부경로 X)
 * 작업팀 → 2차(팀명). 예: 온권태 팀
 */
function formatCategoryCardLocationBadge(
    locations: InventoryLocation[],
    stock: {
        locationId: string | null;
        locationSite: InventorySite | null;
    },
    fallbackSite: InventorySite
): string {
    const site = stock.locationSite ?? fallbackSite;
    if (site === "factory") return "공장";
    if (site !== "workteam") return inventorySiteLabel(site);
    if (!stock.locationId) return "작업팀";

    const byId = new Map(locations.map((loc) => [loc.id, loc]));
    let cur: string | null = stock.locationId;
    let root = byId.get(cur) ?? null;
    const seen = new Set<string>();
    while (cur && byId.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        const node: InventoryLocation = byId.get(cur)!;
        root = node;
        cur = node.parentId;
    }
    return root?.name?.trim() || "작업팀";
}

type LocationBadge = {
    key: string;
    label: string;
    quantity: number;
    /** 이 장소 배지 클릭 시 열 자재/재고 */
    itemId: string;
    stockId: string | null;
};

type CategoryCard = {
    key: string;
    itemId: string;
    stockId: string | null;
    /** 카드에 포함된 실제 재고 ID (빈 행 제외) */
    stockIds: string[];
    name: string;
    spec: string;
    unit: string;
    quantity: number;
    thumbUrl: string | null;
    thumbPath: string | null;
    locationBadges: LocationBadge[];
    /** 수량 다음 입력란 숫자 (작을수록 앞) */
    sortNumber: number | null;
};

/** 이름·스펙 동일하면 한 카드. 장소별 수량은 배지로. 같은 장소는 합산. */
function buildCategoryCards(
    catItems: InventoryItemListRow[],
    locations: InventoryLocation[]
): CategoryCard[] {
    const map = new Map<
        string,
        CategoryCard & { badgeMap: Map<string, LocationBadge> }
    >();

    for (const item of catItems) {
        const stocks =
            item.stocks.length > 0
                ? item.stocks
                : [
                      {
                          id: `${item.id}__empty`,
                          locationId: null as string | null,
                          locationName: null as string | null,
                          locationSite: item.site,
                          slotCode: "",
                          quantity: 0,
                      },
                  ];

        for (const stock of stocks) {
            // itemId 포함: 서로 다른 자재를 합치면 목록 수량 ≠ 상세 수량
            const cardKey = `${item.id}\0${item.name.trim()}\0${(item.spec || "").trim()}`;
            const site = stock.locationSite ?? item.site;
            const shortLabel = formatCategoryCardLocationBadge(
                locations,
                stock,
                item.site
            );
            // 배지 표시 단위로 합산: 공장 전체 / 작업팀 2차(팀)
            const badgeKey =
                site === "factory"
                    ? "site:factory"
                    : site === "workteam"
                      ? `site:workteam|${shortLabel}`
                      : stock.locationId
                        ? `loc:${stock.locationId}|${stock.slotCode.trim()}`
                        : `site:${site}|${stock.slotCode.trim()}`;

            let card = map.get(cardKey);
            if (!card) {
                card = {
                    key: cardKey,
                    itemId: item.id,
                    stockId: stock.id.endsWith("__empty") ? null : stock.id,
                    stockIds: [],
                    name: item.name,
                    spec: item.spec,
                    unit: item.unit,
                    quantity: 0,
                    thumbUrl: item.thumbUrl,
                    thumbPath: item.thumbPath ?? null,
                    locationBadges: [],
                    sortNumber: parseInventorySpecSortNumber(item.spec || ""),
                    badgeMap: new Map(),
                };
                map.set(cardKey, card);
            }
            if (!stock.id.endsWith("__empty") && !card.stockIds.includes(stock.id)) {
                card.stockIds.push(stock.id);
            }

            card.quantity += stock.quantity;
            const stockId = stock.id.endsWith("__empty") ? null : stock.id;
            const existingBadge = card.badgeMap.get(badgeKey);
            if (existingBadge) {
                existingBadge.quantity += stock.quantity;
            } else {
                card.badgeMap.set(badgeKey, {
                    key: badgeKey,
                    label: shortLabel,
                    quantity: stock.quantity,
                    itemId: item.id,
                    stockId,
                });
            }
        }
    }

    const cards = [...map.values()].map(({ badgeMap, ...card }) => ({
        ...card,
        locationBadges: [...badgeMap.values()].filter((b) => b.quantity > 0),
    }));

    // 한 카드당 위치 1개 — 장소가 다르면 카드 분리
    const splitCards = splitCardsByLocationBadges(cards, 1);

    return splitCards.sort((a, b) => {
        const numA = a.sortNumber;
        const numB = b.sortNumber;
        if (numA != null && numB != null && numA !== numB) return numA - numB;
        if (numA != null && numB == null) return -1;
        if (numA == null && numB != null) return 1;
        const specCmp = (a.spec || "").localeCompare(b.spec || "", "ko");
        if (specCmp !== 0) return specCmp;
        return a.key.localeCompare(b.key, "ko");
    });
}

/** 위치 배지가 maxPerCard를 넘으면 카드로 쪼갠다. 수량은 해당 배지 합. */
function splitCardsByLocationBadges(
    cards: CategoryCard[],
    maxPerCard: number
): CategoryCard[] {
    const result: CategoryCard[] = [];
    for (const card of cards) {
        const badges = card.locationBadges;
        if (badges.length <= maxPerCard) {
            result.push(card);
            continue;
        }
        for (let i = 0; i < badges.length; i += maxPerCard) {
            const chunk = badges.slice(i, i + maxPerCard);
            const quantity = chunk.reduce((sum, b) => sum + b.quantity, 0);
            const first = chunk[0];
            result.push({
                ...card,
                key: `${card.key}#loc${i}`,
                itemId: first?.itemId ?? card.itemId,
                stockId: first?.stockId ?? card.stockId,
                quantity,
                locationBadges: chunk,
            });
        }
    }
    return result;
}

/** 한 줄에 맞을 때까지 폰트 크기를 줄여 … 없이 표시 */
function AutoFitText({
    text,
    className = "",
    maxPx = 14,
    minPx = 9,
}: {
    text: string;
    className?: string;
    maxPx?: number;
    minPx?: number;
}) {
    const ref = useRef<HTMLParagraphElement>(null);
    const textRef = useRef<HTMLSpanElement>(null);
    const [fontPx, setFontPx] = useState(maxPx);

    useLayoutEffect(() => {
        const el = ref.current;
        const textEl = textRef.current;
        if (!el || !textEl) return;

        // 글자 폭은 글자 크기에 비례한다 → 한 번만 재고 비율로 계산한다.
        // (0.5px 씩 줄이며 매번 재면 카드마다 레이아웃을 수십 번 다시 계산해 목록이 수 초 멈췄다)
        // 칸 폭이 아니라 글자(span) 폭을 재야, 줄어든 뒤 칸이 넓어졌을 때 다시 키울 수 있다.
        const fit = () => {
            const available = el.clientWidth;
            if (available <= 0) return; // 숨겨졌거나 폭이 0 이면 잴 수 없다
            const current = parseFloat(el.style.fontSize) || maxPx;
            const naturalWidth =
                (textEl.getBoundingClientRect().width * maxPx) / current;
            let size = maxPx;
            if (naturalWidth > available - 0.5) {
                size = Math.floor(((available - 0.5) / naturalWidth) * maxPx * 2) / 2;
                size = Math.max(minPx, Math.min(maxPx, size));
            }
            setFontPx((prev) => (prev === size ? prev : size));
        };

        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        return () => ro.disconnect();
    }, [text, maxPx, minPx]);

    return (
        <p
            ref={ref}
            title={text}
            className={`whitespace-nowrap ${className}`}
            style={{ fontSize: fontPx }}
        >
            <span ref={textRef}>{text}</span>
        </p>
    );
}

/** 최종 카테고리 먼저, 상위는 ← 로 연결. 최종만 검정 볼드 */
function CategoryPathHeading({ pathLabel }: { pathLabel: string }) {
    const parts = pathLabel
        .split(/\s*[›>]\s*/)
        .map((part) => part.trim())
        .filter(Boolean);
    const reversed = [...parts].reverse();
    if (reversed.length === 0) return null;

    return (
        <h3 className="flex w-full flex-wrap items-baseline gap-x-1.5 gap-y-0.5 rounded-sm bg-gray-50 px-2.5 py-1.5">
            {reversed.map((part, index) => (
                <span
                    key={`${index}-${part}`}
                    className={
                        index === 0
                            ? "inline-flex min-w-0 items-baseline gap-x-1.5"
                            : "hidden min-w-0 items-baseline gap-x-1.5 md:inline-flex"
                    }
                >
                    {index > 0 ? (
                        <span className="shrink-0 text-xs font-normal leading-none text-gray-400">
                            ←
                        </span>
                    ) : null}
                    <span
                        className={
                            index === 0
                                ? "truncate text-lg font-bold text-gray-900"
                                : "truncate text-xs font-normal leading-none text-gray-500"
                        }
                    >
                        {part}
                    </span>
                </span>
            ))}
        </h3>
    );
}

function SelectionCheck({
    checked,
    disabled,
    onToggle,
}: {
    checked: boolean;
    disabled?: boolean;
    onToggle?: (event: MouseEvent | KeyboardEvent) => void;
}) {
    if (!onToggle) {
        return (
            <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    checked
                        ? "border-sky-500 bg-sky-500 text-white"
                        : "border-gray-300 bg-white"
                }`}
                aria-hidden
            >
                {checked ? (
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <polyline points="20 6 9 17 4 12" />
                    </svg>
                ) : null}
            </span>
        );
    }
    return (
        <button
            type="button"
            aria-label={checked ? "이동 선택 해제" : "이동 선택"}
            aria-pressed={checked}
            disabled={disabled}
            onClick={(e) => {
                e.stopPropagation();
                if (disabled) return;
                onToggle(e);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                checked
                    ? "border-sky-500 bg-sky-500 text-white"
                    : "border-gray-300 bg-white"
            } disabled:opacity-40`}
        >
            {checked ? (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <polyline points="20 6 9 17 4 12" />
                </svg>
            ) : null}
        </button>
    );
}

export default function InventoryCategoryView({
    categories,
    items,
    locations = [],
    selectedCategoryId,
    onSelectCategory,
    onSelectItem,
    onOpenItem,
    viewMode = "list",
    canManage = false,
    onEditMasters,
    highlightItemId = null,
    selectionMode = false,
    selectedStockIds,
}: InventoryCategoryViewProps) {
    const isListMode = viewMode === "list";
    const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
        () => new Set()
    );
    /** 사이드바: 펼친 노드만 표시. 기본은 전부 접힘(1차만 보임) */
    const [sidebarExpandedIds, setSidebarExpandedIds] = useState<Set<string>>(
        () => new Set()
    );
    const flat = flattenInventoryCategories(categories);
    const uncategorized = findInventoryUncategorizedCategory(categories);

    const toggleCollapsed = (categoryId: string) => {
        setCollapsedIds((prev) => {
            const next = new Set(prev);
            if (next.has(categoryId)) next.delete(categoryId);
            else next.add(categoryId);
            return next;
        });
    };

    const toggleSidebarExpanded = (categoryId: string) => {
        setSidebarExpandedIds((prev) => {
            const next = new Set(prev);
            if (next.has(categoryId)) next.delete(categoryId);
            else next.add(categoryId);
            return next;
        });
    };

    const childrenByParentId = useMemo(() => {
        const map = new Map<string | null, typeof flat>();
        for (const cat of flat) {
            const key = cat.parentId ?? null;
            const list = map.get(key) ?? [];
            list.push(cat);
            map.set(key, list);
        }
        return map;
    }, [flat]);

    const sidebarRootCategories = useMemo(() => {
        const roots = childrenByParentId.get(null) ?? [];
        const filtered = roots.filter(
            (c) =>
                !isInventoryUncategorizedCategory(c) ||
                c.id === uncategorized?.id
        );
        // 미분류는 사이드바 맨 아래
        const normal = filtered.filter((c) => !isInventoryUncategorizedCategory(c));
        const unc = filtered.filter((c) => isInventoryUncategorizedCategory(c));
        return [...normal, ...unc];
    }, [childrenByParentId, uncategorized?.id]);

    useEffect(() => {
        if (!highlightItemId) return;
        const item = items.find((i) => i.id === highlightItemId);
        const categoryId = item?.categoryId;
        if (!categoryId) return;
        setCollapsedIds((prev) => {
            if (!prev.has(categoryId)) return prev;
            const next = new Set(prev);
            next.delete(categoryId);
            return next;
        });
    }, [highlightItemId, items]);

    const selectedCategory = useMemo(() => {
        if (!selectedCategoryId) return null;
        return categories.find((c) => c.id === selectedCategoryId) ?? null;
    }, [categories, selectedCategoryId]);

    const countIncludingDescendants = (categoryId: string) => {
        const ids = new Set(getInventoryCategoryDescendantIds(categories, categoryId));
        return items.filter((i) => i.categoryId != null && ids.has(i.categoryId)).length;
    };

    const uncategorizedCount = uncategorized
        ? items.filter((i) => i.categoryId === uncategorized.id || !i.categoryId).length
        : items.filter((i) => !i.categoryId).length;

    const groups: Array<{
        category: InventoryCategory;
        pathLabel: string;
        cards: CategoryCard[];
    }> = [];

    // 항상 말단(직접 품목이 있는) 카테고리별로 섹션 — 1차(공구)로 묶지 않음
    const parentIds = new Set(
        flat.map((c) => c.parentId).filter((id): id is string => !!id)
    );
    const scopeIds =
        selectedCategoryId && selectedCategory
            ? new Set(
                  getInventoryCategoryDescendantIds(
                      categories,
                      selectedCategoryId
                  )
              )
            : null;

    for (const category of flat) {
        if (scopeIds && !scopeIds.has(category.id)) continue;
        if (isInventoryUncategorizedCategory(category)) continue;
        const isLeaf = !parentIds.has(category.id);
        if (!isLeaf) continue;
        const catItems = items.filter((i) => i.categoryId === category.id);
        if (catItems.length === 0) continue;
        groups.push({
            category,
            pathLabel: category.pathLabel,
            cards: buildCategoryCards(catItems, locations),
        });
    }

    if (
        uncategorized &&
        uncategorizedCount > 0 &&
        (!scopeIds || scopeIds.has(uncategorized.id))
    ) {
        const uncFlat = flat.find((c) => c.id === uncategorized.id);
        groups.push({
            category: uncategorized,
            pathLabel: uncFlat?.pathLabel || uncategorized.name,
            cards: buildCategoryCards(
                items.filter(
                    (i) => i.categoryId === uncategorized.id || !i.categoryId
                ),
                locations
            ),
        });
    }

    const renderSidebarCategory = (
        category: (typeof flat)[number],
        depth: number
    ): ReactNode => {
        const childCats = (childrenByParentId.get(category.id) ?? []).filter(
            (c) =>
                !isInventoryUncategorizedCategory(c) ||
                c.id === uncategorized?.id
        );
        const hasChildren = childCats.length > 0;
        const expanded = sidebarExpandedIds.has(category.id);
        const active = selectedCategoryId === category.id;
        const count = isInventoryUncategorizedCategory(category)
            ? uncategorizedCount
            : countIncludingDescendants(category.id);
        const pad = Math.max(0, depth * 12);

        return (
            <div key={category.id}>
                <button
                    type="button"
                    aria-expanded={hasChildren ? expanded : undefined}
                    onClick={() => {
                        onSelectCategory(category.id);
                        if (hasChildren) toggleSidebarExpanded(category.id);
                    }}
                    style={{ paddingLeft: 12 + pad }}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl py-2.5 pr-3 text-left text-sm ${
                        active
                            ? "bg-gray-900 text-white"
                            : "text-gray-700 hover:bg-gray-50"
                    }`}
                >
                    <span className="flex min-w-0 items-center gap-1.5">
                        {hasChildren ? (
                            <IconChevronRight
                                className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                                    active ? "text-white/80" : "text-gray-400"
                                } ${expanded ? "rotate-90" : ""}`}
                            />
                        ) : (
                            <span className="w-3.5 shrink-0" aria-hidden />
                        )}
                        {category.imageUrl || category.imagePath ? (
                            <InventorySignedImage
                                src={category.imageUrl}
                                storagePath={category.imagePath}
                                className={`h-7 w-7 shrink-0 rounded-md object-cover ${
                                    active ? "ring-1 ring-white/40" : ""
                                }`}
                            />
                        ) : null}
                        <span className="truncate">{category.name}</span>
                    </span>
                    <span className={active ? "text-white/70" : "text-gray-400"}>
                        {count}
                    </span>
                </button>
                {hasChildren && expanded
                    ? childCats.map((child) =>
                          renderSidebarCategory(child, depth + 1)
                      )
                    : null}
            </div>
        );
    };

    return (
        <div className="flex flex-col gap-4 md:gap-6 lg:flex-row">
            <aside className="sticky top-4 z-10 hidden max-h-[calc(100dvh-6rem)] shrink-0 self-start overflow-y-auto rounded-2xl border border-gray-200 bg-white p-3 md:block lg:w-64">
                <div className="flex items-center justify-between gap-2 px-2 py-1.5">
                    <p className="text-xs font-medium text-gray-400">카테고리</p>
                    {canManage && (
                        <button
                            type="button"
                            className="text-xs font-medium text-gray-600 hover:text-gray-900"
                            onClick={onEditMasters}
                        >
                            관리
                        </button>
                    )}
                </div>
                <button
                    type="button"
                    onClick={() => onSelectCategory(null)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm ${
                        selectedCategoryId == null
                            ? "bg-gray-900 text-white"
                            : "text-gray-700 hover:bg-gray-50"
                    }`}
                >
                    <span>전체</span>
                    <span
                        className={
                            selectedCategoryId == null ? "text-white/70" : "text-gray-400"
                        }
                    >
                        {items.length}
                    </span>
                </button>
                {sidebarRootCategories.map((category) =>
                    renderSidebarCategory(category, 0)
                )}
            </aside>

            <div className="flex min-w-0 flex-1 flex-col gap-6">
                {groups.every((g) => g.cards.length === 0) && !selectedCategory ? (
                    <div className="rounded-2xl border border-gray-200 px-4 py-12 text-center text-gray-400">
                        등록된 자재가 없습니다.
                    </div>
                ) : groups.every((g) => g.cards.length === 0) ? (
                    <div className="rounded-2xl border border-gray-200 px-4 py-12 text-center text-gray-400">
                        해당 카테고리에 자재가 없습니다.
                    </div>
                ) : (
                    groups.map((group) => {
                        const categoryImage = resolveInventoryCategoryImage(
                            categories,
                            group.category.id
                        );
                        const categoryImageUrl =
                            categoryImage.url || group.category.imageUrl;
                        const categoryImagePath =
                            (categoryImage.sourceCategoryId
                                ? categories.find(
                                      (c) =>
                                          c.id === categoryImage.sourceCategoryId
                                  )?.imagePath
                                : null) || group.category.imagePath;
                        const visibleCards = group.cards;
                        const sectionName = group.category.name.trim();

                        const collapsed = collapsedIds.has(group.category.id);
                        const headingBody = (
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <div
                                    className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100 ${
                                        isListMode
                                            ? "h-11 w-11 sm:h-12 sm:w-12"
                                            : "h-9 w-9"
                                    }`}
                                >
                                    {categoryImageUrl || categoryImagePath ? (
                                        <InventorySignedImage
                                            src={categoryImageUrl}
                                            storagePath={categoryImagePath}
                                            className="h-full w-full object-contain"
                                        />
                                    ) : null}
                                </div>
                                <CategoryPathHeading
                                    pathLabel={group.pathLabel}
                                />
                            </div>
                        );

                        return (
                            <section
                                key={group.category.id}
                                className="flex flex-col gap-3"
                            >
                                <div className="flex w-full min-w-0 items-center gap-1">
                                    <div className="min-w-0 flex-1">
                                        {headingBody}
                                    </div>
                                    <button
                                        type="button"
                                        aria-expanded={!collapsed}
                                        aria-label={
                                            collapsed
                                                ? "펼치기"
                                                : "접기"
                                        }
                                        onClick={() =>
                                            toggleCollapsed(group.category.id)
                                        }
                                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800"
                                    >
                                        <IconChevronRight
                                            className={`h-5 w-5 transition-transform ${
                                                collapsed
                                                    ? "-rotate-90"
                                                    : "rotate-90"
                                            }`}
                                        />
                                    </button>
                                </div>

                                {collapsed ? null : isListMode ? (
                                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 sm:gap-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                                        {visibleCards.map((card) => {
                                            const showName =
                                                card.name.trim() !==
                                                sectionName;
                                            const highlighted =
                                                highlightItemId === card.itemId;
                                            const selected =
                                                selectionMode &&
                                                card.stockIds.some((id) =>
                                                    selectedStockIds?.has(id)
                                                );
                                            const disabledSelect =
                                                selectionMode && card.quantity <= 0;
                                            const openOrSelect = (
                                                e: MouseEvent | KeyboardEvent
                                            ) => {
                                                if (onOpenItem) {
                                                    onOpenItem(card.itemId, card.stockId);
                                                    return;
                                                }
                                                if (disabledSelect) return;
                                                onSelectItem(card.itemId, card.stockId, e);
                                            };
                                            return (
                                                <div
                                                    key={card.key}
                                                    role="button"
                                                    tabIndex={0}
                                                    data-inventory-item-id={
                                                        card.itemId
                                                    }
                                                    data-inventory-stock-id={
                                                        card.stockId ?? undefined
                                                    }
                                                    onClick={openOrSelect}
                                                    onKeyDown={(e) => {
                                                        if (
                                                            e.key === "Enter" ||
                                                            e.key === " "
                                                        ) {
                                                            e.preventDefault();
                                                            openOrSelect(e);
                                                        }
                                                    }}
                                                    className={`flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition-colors sm:gap-2 sm:px-2.5 ${
                                                        selected
                                                            ? "border-sky-500 bg-sky-50"
                                                            : highlighted
                                                              ? "border-amber-400 ring-2 ring-amber-300 bg-amber-50"
                                                              : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50"
                                                    } ${disabledSelect && !onOpenItem ? "cursor-not-allowed opacity-50" : ""}`}
                                                >
                                                    {selectionMode ? (
                                                        <SelectionCheck
                                                            checked={!!selected}
                                                            disabled={disabledSelect}
                                                            onToggle={
                                                                onOpenItem
                                                                    ? (e) =>
                                                                          onSelectItem(
                                                                              card.itemId,
                                                                              card.stockId,
                                                                              e
                                                                          )
                                                                    : undefined
                                                            }
                                                        />
                                                    ) : null}
                                                    <div className="min-w-0 flex-1 overflow-hidden">
                                                        {showName ? (
                                                            <AutoFitText
                                                                text={card.name}
                                                                className="font-medium leading-tight text-gray-700"
                                                                maxPx={11}
                                                                minPx={8}
                                                            />
                                                        ) : null}
                                                        <AutoFitText
                                                            text={
                                                                card.spec ||
                                                                "—"
                                                            }
                                                            className={`font-semibold leading-tight text-orange-500 ${
                                                                showName
                                                                    ? "mt-0.5"
                                                                    : ""
                                                            }`}
                                                            maxPx={14}
                                                            minPx={8}
                                                        />
                                                    </div>
                                                    <div className="flex shrink-0 items-baseline gap-0.5">
                                                        <span className="text-base font-bold tabular-nums leading-none text-gray-900 sm:text-lg">
                                                            {card.quantity}
                                                        </span>
                                                        <span className="text-[10px] font-medium leading-none text-gray-500">
                                                            {card.unit || "EA"}
                                                        </span>
                                                    </div>
                                                    {card.locationBadges
                                                        .length > 0 ? (
                                                        <div className="flex min-w-0 shrink items-center gap-1 border-l border-gray-100 pl-1.5 sm:pl-2">
                                                            {card.locationBadges.map(
                                                                (badge) => (
                                                                    <Chip
                                                                        key={
                                                                            badge.key
                                                                        }
                                                                        color="gray-500"
                                                                        variant="solid"
                                                                        size="sm"
                                                                        className="max-w-[5.5rem] truncate !px-1.5 sm:max-w-none"
                                                                        onClick={() =>
                                                                            onSelectItem(
                                                                                badge.itemId,
                                                                                badge.stockId
                                                                            )
                                                                        }
                                                                    >
                                                                        {
                                                                            badge.label
                                                                        }
                                                                    </Chip>
                                                                )
                                                            )}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                                        {visibleCards.map((card) => {
                                            const showName =
                                                card.name.trim() !==
                                                sectionName;
                                            const highlighted =
                                                highlightItemId === card.itemId;
                                            const selected =
                                                selectionMode &&
                                                card.stockIds.some((id) =>
                                                    selectedStockIds?.has(id)
                                                );
                                            const disabledSelect =
                                                selectionMode && card.quantity <= 0;
                                            const openOrSelect = (
                                                e: MouseEvent | KeyboardEvent
                                            ) => {
                                                if (onOpenItem) {
                                                    onOpenItem(card.itemId, card.stockId);
                                                    return;
                                                }
                                                if (disabledSelect) return;
                                                onSelectItem(card.itemId, card.stockId, e);
                                            };
                                            return (
                                                <div
                                                    key={card.key}
                                                    role="button"
                                                    tabIndex={0}
                                                    data-inventory-item-id={
                                                        card.itemId
                                                    }
                                                    data-inventory-stock-id={
                                                        card.stockId ?? undefined
                                                    }
                                                    onClick={openOrSelect}
                                                    onKeyDown={(e) => {
                                                        if (
                                                            e.key === "Enter" ||
                                                            e.key === " "
                                                        ) {
                                                            e.preventDefault();
                                                            openOrSelect(e);
                                                        }
                                                    }}
                                                    className={`flex cursor-pointer flex-col rounded-xl border p-3 text-left transition-all duration-150 ${
                                                        selected
                                                            ? "border-sky-500 bg-sky-50"
                                                            : highlighted
                                                              ? "border-amber-400 ring-2 ring-amber-300 bg-amber-50"
                                                              : "border-gray-200 bg-white hover:-translate-y-0.5 hover:border-gray-300 hover:bg-gray-50 hover:shadow-md active:translate-y-0 active:shadow-sm"
                                                    } ${disabledSelect && !onOpenItem ? "cursor-not-allowed opacity-50" : ""}`}
                                                >
                                                    <div className="flex items-center gap-2 sm:gap-3">
                                                        {selectionMode ? (
                                                            <SelectionCheck
                                                                checked={!!selected}
                                                                disabled={disabledSelect}
                                                                onToggle={
                                                                    onOpenItem
                                                                        ? (e) =>
                                                                              onSelectItem(
                                                                                  card.itemId,
                                                                                  card.stockId,
                                                                                  e
                                                                              )
                                                                        : undefined
                                                                }
                                                            />
                                                        ) : null}
                                                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100 sm:h-12 sm:w-12">
                                                            {card.thumbUrl || card.thumbPath ? (
                                                                <InventorySignedImage
                                                                    src={
                                                                        card.thumbUrl
                                                                    }
                                                                    storagePath={
                                                                        card.thumbPath
                                                                    }
                                                                    alt={
                                                                        card.name
                                                                    }
                                                                    className="h-full w-full object-contain"
                                                                />
                                                            ) : null}
                                                        </div>
                                                        <div className="min-w-0 flex-1 overflow-hidden">
                                                            {showName ? (
                                                                <AutoFitText
                                                                    text={
                                                                        card.name
                                                                    }
                                                                    className="font-medium leading-tight text-gray-900"
                                                                    maxPx={13}
                                                                    minPx={9}
                                                                />
                                                            ) : null}
                                                            <AutoFitText
                                                                text={
                                                                    card.spec ||
                                                                    "—"
                                                                }
                                                                className={`font-semibold leading-tight text-orange-500 ${
                                                                    showName
                                                                        ? "mt-0.5"
                                                                        : ""
                                                                }`}
                                                                maxPx={15}
                                                                minPx={9}
                                                            />
                                                        </div>
                                                        <div className="flex shrink-0 items-baseline gap-0.5 pl-1">
                                                            <span className="text-xl font-bold tabular-nums leading-none text-gray-900 sm:text-2xl">
                                                                {card.quantity}
                                                            </span>
                                                            <span className="text-[10px] font-medium leading-none text-gray-500">
                                                                {card.unit ||
                                                                    "EA"}
                                                            </span>
                                                        </div>
                                                    </div>
                                                    {card.locationBadges
                                                        .length > 0 ? (
                                                        <div className="mt-2 grid grid-cols-4 gap-1 border-t border-gray-100 pt-2">
                                                            {card.locationBadges.map(
                                                                (badge) => (
                                                                    <Chip
                                                                        key={
                                                                            badge.key
                                                                        }
                                                                        color="gray-500"
                                                                        variant="solid"
                                                                        size="sm"
                                                                        className="min-w-0 justify-center truncate !px-1"
                                                                        onClick={() =>
                                                                            onSelectItem(
                                                                                badge.itemId,
                                                                                badge.stockId
                                                                            )
                                                                        }
                                                                    >
                                                                        <span
                                                                            className="block w-full truncate text-center"
                                                                            title={
                                                                                badge.label
                                                                            }
                                                                        >
                                                                            {
                                                                                badge.label
                                                                            }
                                                                        </span>
                                                                    </Chip>
                                                                )
                                                )}
                                            </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                </div>
                                )}

                            </section>
                        );
                    })
                )}
            </div>
        </div>
    );
}
