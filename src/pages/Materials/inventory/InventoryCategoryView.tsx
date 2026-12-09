import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    findInventoryUncategorizedCategory,
    flattenInventoryCategories,
    getInventoryCategoryDescendantIds,
    inventorySiteLabel,
    isInventoryUncategorizedCategory,
    type InventoryCategory,
    type InventoryItemListRow,
} from "../../../lib/inventoryApi";
import Button from "../../../components/common/Button";
import Chip from "../../../components/ui/Chip";

interface InventoryCategoryViewProps {
    categories: InventoryCategory[];
    items: InventoryItemListRow[];
    selectedCategoryId: string | null;
    onSelectCategory: (categoryId: string | null) => void;
    onSelectItem: (itemId: string, stockId: string | null) => void;
    canManage?: boolean;
    onEditMasters?: () => void;
    onCategoriesChanged?: () => void;
}

type LocationBadge = {
    key: string;
    label: string;
    quantity: number;
};

type CategoryCard = {
    key: string;
    itemId: string;
    stockId: string | null;
    name: string;
    spec: string;
    unit: string;
    quantity: number;
    thumbUrl: string | null;
    locationBadges: LocationBadge[];
};

/** 이름·스펙 동일하면 한 카드. 장소별 수량은 배지로. 같은 장소는 합산. */
function buildCategoryCards(catItems: InventoryItemListRow[]): CategoryCard[] {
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
            const cardKey = `${item.name.trim()}\0${(item.spec || "").trim()}`;
            const site = stock.locationSite ?? item.site;
            const shortLabel =
                stock.locationName?.trim() ||
                (stock.slotCode.trim()
                    ? stock.slotCode.trim()
                    : inventorySiteLabel(site));
            const badgeKey = stock.locationId
                ? `loc:${stock.locationId}|${stock.slotCode.trim()}`
                : `site:${site}|${stock.slotCode.trim()}`;

            let card = map.get(cardKey);
            if (!card) {
                card = {
                    key: cardKey,
                    itemId: item.id,
                    stockId: stock.id.endsWith("__empty") ? null : stock.id,
                    name: item.name,
                    spec: item.spec,
                    unit: item.unit,
                    quantity: 0,
                    thumbUrl: item.thumbUrl,
                    locationBadges: [],
                    badgeMap: new Map(),
                };
                map.set(cardKey, card);
            }

            card.quantity += stock.quantity;
            const existingBadge = card.badgeMap.get(badgeKey);
            if (existingBadge) {
                existingBadge.quantity += stock.quantity;
            } else {
                card.badgeMap.set(badgeKey, {
                    key: badgeKey,
                    label: shortLabel,
                    quantity: stock.quantity,
                });
            }
        }
    }

    const cards = [...map.values()].map(({ badgeMap, ...card }) => ({
        ...card,
        locationBadges: [...badgeMap.values()].filter((b) => b.quantity > 0),
    }));

    return cards.sort((a, b) => {
        const mmA = parseSpecMm(a.spec);
        const mmB = parseSpecMm(b.spec);
        if (mmA != null && mmB != null && mmA !== mmB) return mmA - mmB;
        if (mmA != null && mmB == null) return -1;
        if (mmA == null && mmB != null) return 1;
        return (a.spec || "").localeCompare(b.spec || "", "ko");
    });
}

/** 스펙 문자열에서 첫 mm 수치 추출. 예: "22 mm · 3/8\"" → 22 */
function parseSpecMm(spec: string): number | null {
    const match = spec.match(/(\d+(?:\.\d+)?)\s*mm\b/i);
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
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
    const [fontPx, setFontPx] = useState(maxPx);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;

        const fit = () => {
            let size = maxPx;
            el.style.fontSize = `${size}px`;
            while (size > minPx && el.scrollWidth > el.clientWidth + 0.5) {
                size -= 0.5;
                el.style.fontSize = `${size}px`;
            }
            setFontPx(size);
        };

        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        if (el.parentElement) ro.observe(el.parentElement);
        return () => ro.disconnect();
    }, [text, maxPx, minPx]);

    return (
        <p
            ref={ref}
            title={text}
            className={`whitespace-nowrap ${className}`}
            style={{ fontSize: fontPx }}
        >
            {text}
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
                    className="inline-flex min-w-0 items-baseline gap-x-1.5"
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

export default function InventoryCategoryView({
    categories,
    items,
    selectedCategoryId,
    onSelectCategory,
    onSelectItem,
    canManage = false,
    onEditMasters,
}: InventoryCategoryViewProps) {
    const flat = flattenInventoryCategories(categories);
    const uncategorized = findInventoryUncategorizedCategory(categories);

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

    if (selectedCategoryId && selectedCategory) {
        const selectedIds = new Set(
            getInventoryCategoryDescendantIds(categories, selectedCategoryId)
        );
        const relevant = flat.filter((c) => selectedIds.has(c.id));
        for (const category of relevant) {
            const catItems = items.filter(
                (i) =>
                    i.categoryId === category.id ||
                    (isInventoryUncategorizedCategory(category) && !i.categoryId)
            );
            if (catItems.length === 0) continue;
            groups.push({
                category,
                pathLabel: category.pathLabel,
                cards: buildCategoryCards(catItems),
            });
        }
    } else {
        for (const category of flat.filter(
            (c) => c.depth === 1 && !isInventoryUncategorizedCategory(c)
        )) {
            const ids = new Set(getInventoryCategoryDescendantIds(categories, category.id));
            const catItems = items.filter((i) => i.categoryId != null && ids.has(i.categoryId));
            groups.push({
                category,
                pathLabel: category.pathLabel,
                cards: buildCategoryCards(catItems),
            });
        }
        if (uncategorized && uncategorizedCount > 0) {
            const uncFlat = flat.find((c) => c.id === uncategorized.id);
            groups.push({
                category: uncategorized,
                pathLabel: uncFlat?.pathLabel || uncategorized.name,
                cards: buildCategoryCards(
                    items.filter(
                        (i) => i.categoryId === uncategorized.id || !i.categoryId
                    )
                ),
            });
        }
    }

    const sidebarCategories = flat.filter(
        (c) => !isInventoryUncategorizedCategory(c) || c.id === uncategorized?.id
    );

    return (
        <div className="flex flex-col gap-4 md:gap-6 lg:flex-row">
            <aside className="hidden shrink-0 rounded-2xl border border-gray-200 bg-white p-3 md:block lg:w-64">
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
                {sidebarCategories.map((category) => {
                    const active = selectedCategoryId === category.id;
                    const count = isInventoryUncategorizedCategory(category)
                        ? uncategorizedCount
                        : countIncludingDescendants(category.id);
                    const pad = Math.max(0, (category.depth - 1) * 12);
                    return (
                        <button
                            key={category.id}
                            type="button"
                            onClick={() => onSelectCategory(category.id)}
                            style={{ paddingLeft: 12 + pad }}
                            className={`flex w-full items-center justify-between rounded-xl py-2.5 pr-3 text-sm ${
                                active
                                    ? "bg-gray-900 text-white"
                                    : "text-gray-700 hover:bg-gray-50"
                            }`}
                        >
                            <span className="flex min-w-0 items-center gap-2">
                                {category.imageUrl ? (
                                    <img
                                        src={category.imageUrl}
                                        alt=""
                                        loading="lazy"
                                        decoding="async"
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
                    );
                })}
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
                    groups.map((group) => (
                        <section key={group.category.id} className="flex flex-col gap-3">
                            {selectedCategoryId == null &&
                            !isInventoryUncategorizedCategory(group.category) ? (
                                <button
                                    type="button"
                                    className="flex w-full min-w-0 items-center gap-2 text-left"
                                    onClick={() =>
                                        onSelectCategory(group.category.id)
                                    }
                                >
                                    {group.category.imageUrl ? (
                                        <img
                                            src={group.category.imageUrl}
                                            alt=""
                                            loading="lazy"
                                            decoding="async"
                                            className="h-9 w-9 shrink-0 rounded-lg bg-gray-100 object-cover"
                                        />
                                    ) : null}
                                    <CategoryPathHeading
                                        pathLabel={group.pathLabel}
                                    />
                                </button>
                            ) : (
                                <CategoryPathHeading
                                    pathLabel={group.pathLabel}
                                />
                            )}
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                                {(selectedCategoryId == null
                                    ? group.cards.slice(0, 6)
                                    : group.cards
                                ).map((card) => {
                                    const sectionName = group.category.name.trim();
                                    const showName =
                                        card.name.trim() !== sectionName;
                                    return (
                                        <button
                                            key={card.key}
                                            type="button"
                                            onClick={() =>
                                                onSelectItem(
                                                    card.itemId,
                                                    card.stockId
                                                )
                                            }
                                            className="flex flex-col rounded-xl border border-gray-200 bg-white p-3 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-gray-300 hover:bg-gray-50 hover:shadow-md active:translate-y-0 active:shadow-sm"
                                        >
                                            <div className="flex items-center gap-2 sm:gap-3">
                                                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100 sm:h-12 sm:w-12">
                                                    {card.thumbUrl ? (
                                                        <img
                                                            src={card.thumbUrl}
                                                            alt={card.name}
                                                            loading="lazy"
                                                            decoding="async"
                                                            className="h-full w-full object-contain"
                                                        />
                                                    ) : null}
                                                </div>
                                                <div className="min-w-0 flex-1 overflow-hidden">
                                                    {showName ? (
                                                        <AutoFitText
                                                            text={card.name}
                                                            className="font-medium leading-tight text-gray-900"
                                                            maxPx={13}
                                                            minPx={9}
                                                        />
                                                    ) : null}
                                                    <AutoFitText
                                                        text={
                                                            card.spec || "—"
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
                                                        {card.unit || "EA"}
                                                    </span>
                                                </div>
                                            </div>
                                            {card.locationBadges.length > 0 ? (
                                                <div className="mt-2 grid grid-cols-4 gap-1 border-t border-gray-100 pt-2">
                                                    {card.locationBadges.map(
                                                        (badge) => (
                                                            <Chip
                                                                key={badge.key}
                                                                color="gray-500"
                                                                variant="solid"
                                                                size="sm"
                                                                className="min-w-0 justify-center truncate !px-1"
                                                            >
                                                                {badge.label}{" "}
                                                                {
                                                                    badge.quantity
                                                                }
                                                            </Chip>
                                                        )
                                                    )}
                                                </div>
                                            ) : null}
                                        </button>
                                    );
                                })}
                            </div>
                            {selectedCategoryId == null && group.cards.length > 6 ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => onSelectCategory(group.category.id)}
                                >
                                    더 보기
                                </Button>
                            ) : null}
                        </section>
                    ))
                )}
            </div>
        </div>
    );
}
