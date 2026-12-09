import { useMemo } from "react";
import {
    findInventoryUncategorizedCategory,
    flattenInventoryCategories,
    getInventoryCategoryDescendantIds,
    isInventoryUncategorizedCategory,
    removeInventoryCategoryImage,
    updateInventoryCategoryImage,
    type InventoryCategory,
    type InventoryItemListRow,
} from "../../../lib/inventoryApi";
import Button from "../../../components/common/Button";
import CategoryAppearanceImageBox from "./CategoryAppearanceImageBox";

interface InventoryCategoryViewProps {
    categories: InventoryCategory[];
    items: InventoryItemListRow[];
    selectedCategoryId: string | null;
    onSelectCategory: (categoryId: string | null) => void;
    onSelectItem: (item: InventoryItemListRow) => void;
    canManage?: boolean;
    onEditMasters?: () => void;
    onCategoriesChanged?: () => void;
}

export default function InventoryCategoryView({
    categories,
    items,
    selectedCategoryId,
    onSelectCategory,
    onSelectItem,
    canManage = false,
    onEditMasters,
    onCategoriesChanged,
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
        items: InventoryItemListRow[];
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
                items: catItems,
            });
        }
    } else {
        // 전체: 루트 카테고리별로 하위 포함 품목 미리보기
        for (const category of flat.filter(
            (c) => c.depth === 1 && !isInventoryUncategorizedCategory(c)
        )) {
            const ids = new Set(getInventoryCategoryDescendantIds(categories, category.id));
            const catItems = items.filter((i) => i.categoryId != null && ids.has(i.categoryId));
            groups.push({
                category,
                pathLabel: category.pathLabel,
                items: catItems,
            });
        }
        if (uncategorized && uncategorizedCount > 0) {
            const uncFlat = flat.find((c) => c.id === uncategorized.id);
            groups.push({
                category: uncategorized,
                pathLabel: uncFlat?.pathLabel || uncategorized.name,
                items: items.filter(
                    (i) => i.categoryId === uncategorized.id || !i.categoryId
                ),
            });
        }
    }

    const sidebarCategories = flat.filter(
        (c) => !isInventoryUncategorizedCategory(c) || c.id === uncategorized?.id
    );

    return (
        <div className="flex flex-col lg:flex-row gap-4 md:gap-6">
            <aside className="lg:w-64 shrink-0 rounded-2xl border border-gray-200 bg-white p-3">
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
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-sm ${
                        selectedCategoryId == null
                            ? "bg-gray-900 text-white"
                            : "text-gray-700 hover:bg-gray-50"
                    }`}
                >
                    <span>전체</span>
                    <span className={selectedCategoryId == null ? "text-white/70" : "text-gray-400"}>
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
                            className={`w-full flex items-center justify-between rounded-xl py-2.5 pr-3 text-sm ${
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

            <div className="flex-1 min-w-0 flex flex-col gap-6">
                {selectedCategory && (
                    <div className="rounded-2xl border border-gray-200 bg-white p-4">
                        <CategoryAppearanceImageBox
                            imageUrl={selectedCategory.imageUrl}
                            alt={`${selectedCategory.name} 생김새`}
                            subtitle={`${selectedCategory.name} 대표 사진`}
                            canEdit={canManage}
                            onUpload={async (file) => {
                                await updateInventoryCategoryImage(selectedCategory.id, file);
                                onCategoriesChanged?.();
                            }}
                            onRemove={
                                selectedCategory.imagePath
                                    ? async () => {
                                          await removeInventoryCategoryImage(
                                              selectedCategory.id
                                          );
                                          onCategoriesChanged?.();
                                      }
                                    : undefined
                            }
                        />
                    </div>
                )}

                {groups.every((g) => g.items.length === 0) && !selectedCategory ? (
                    <div className="rounded-2xl border border-gray-200 px-4 py-12 text-center text-gray-400">
                        등록된 자재가 없습니다.
                    </div>
                ) : groups.every((g) => g.items.length === 0) ? (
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
                                    className="flex items-center gap-2 text-left"
                                    onClick={() => onSelectCategory(group.category.id)}
                                >
                                    {group.category.imageUrl ? (
                                        <img
                                            src={group.category.imageUrl}
                                            alt=""
                                            loading="lazy"
                                            decoding="async"
                                            className="h-8 w-8 shrink-0 rounded-lg object-cover bg-gray-100"
                                        />
                                    ) : null}
                                    <h3 className="text-sm font-semibold text-gray-900">
                                        {group.pathLabel}
                                    </h3>
                                </button>
                            ) : (
                                <h3 className="text-sm font-semibold text-gray-900">
                                    {group.pathLabel}
                                </h3>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                {(selectedCategoryId == null
                                    ? group.items.slice(0, 6)
                                    : group.items
                                ).map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => onSelectItem(item)}
                                        className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-left hover:border-gray-300"
                                    >
                                        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                                            {item.thumbUrl ? (
                                                <img
                                                    src={item.thumbUrl}
                                                    alt={item.name}
                                                    loading="lazy"
                                                    decoding="async"
                                                    className="h-full w-full object-cover"
                                                />
                                            ) : null}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="truncate font-medium text-gray-900">
                                                {item.name}
                                            </p>
                                            <p className="truncate text-xs text-gray-500">
                                                {item.spec || "—"}
                                            </p>
                                        </div>
                                    </button>
                                ))}
                            </div>
                            {selectedCategoryId == null && group.items.length > 6 ? (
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
