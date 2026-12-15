import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import Button from "../../components/common/Button";
import Input from "../../components/common/Input";
import Tabs from "../../components/common/Tabs";
import { IconCategory, IconLocation, IconPlus } from "../../components/icons/Icons";
import { useToast } from "../../components/ui/ToastProvider";
import { useAuth } from "../../store/auth";
import { PATHS } from "../../utils/paths";
import {
    computeInventoryStats,
    expandInventoryItemsByStock,
    fetchInventoryCategories,
    fetchInventoryItems,
    fetchInventoryLocations,
    filterInventoryItems,
    flattenInventoryCategories,
    flattenInventoryLocations,
    inventorySiteLabel,
    isInventoryUncategorizedCategory,
    type InventoryCategory,
    type InventoryItemListRow,
    type InventoryItemStatus,
    type InventoryLocation,
    type InventorySite,
} from "../../lib/inventoryApi";

const LOCATION_SITE_FILTER_OPTIONS: InventorySite[] = ["factory", "workteam"];
import InventoryStatsCards from "./inventory/InventoryStatsCards";
import InventoryListView from "./inventory/InventoryListView";
import InventoryCategoryView from "./inventory/InventoryCategoryView";
import InventoryLocationView from "./inventory/InventoryLocationView";
import InventoryItemSidePanel from "./inventory/InventoryItemSidePanel";
import InventoryMasterManageSidePanel from "./inventory/InventoryMasterManageSidePanel";

const STATUS_FILTER_OPTIONS: Array<{
    value: InventoryItemStatus;
    label: string;
}> = [
    { value: "normal", label: "정상" },
    { value: "low", label: "부족" },
    { value: "unlocated", label: "위치 미지정" },
];

function collectLocationIdsWithDescendants(
    locations: InventoryLocation[],
    locationId: string
): string[] {
    const children = locations.filter((l) => l.parentId === locationId);
    return [
        locationId,
        ...children.flatMap((child) =>
            collectLocationIdsWithDescendants(locations, child.id)
        ),
    ];
}

function FilterChipButton({
    active,
    onClick,
    children,
}: {
    active: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors sm:text-sm ${
                active
                    ? "border-gray-800 bg-gray-800 text-white"
                    : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
            }`}
        >
            {children}
        </button>
    );
}

function FilterSection({
    label,
    children,
}: {
    label: string;
    children: React.ReactNode;
}) {
    return (
        <div className="flex flex-col gap-1.5 sm:flex-row sm:gap-3">
            <div className="w-16 shrink-0 pt-1 text-xs font-semibold text-gray-500 sm:w-20">
                {label}
            </div>
            <div className="min-w-0 flex-1">{children}</div>
        </div>
    );
}

const PAGE_SIZE = 12;
const SEARCH_DEBOUNCE_MS = 300;

type MainTab = "list" | "category" | "location";
type ViewMode = "list" | "card";
const SITE_META: Record<InventorySite, { title: string }> = {
    factory: {
        title: "공구·자재현황 · 공장",
    },
    workteam: {
        title: "공구·자재현황 · 작업팀",
    },
};

const searchIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <line x1="16.65" y1="16.65" x2="21" y2="21" />
    </svg>
);

const filterIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
);

export default function MaterialStatusPage() {
    const { site } = useParams<{ site: string }>();
    const statusSite: InventorySite | null =
        site === "factory" || site === "workteam" || site === "ulsan"
            ? site === "ulsan"
                ? "workteam"
                : site
            : null;
    const siteMeta = statusSite ? SITE_META[statusSite] : SITE_META.factory;
    const { profile } = useAuth();
    const isAdmin = profile?.role === "admin";
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    useEffect(() => {
        setSidebarOpen(false);
    }, [setSidebarOpen]);
    const { showError } = useToast();

    const [mainTab, setMainTab] = useState<MainTab>("category");
    const [viewMode, setViewMode] = useState<ViewMode>("list");
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("");
    const [statusFilters, setStatusFilters] = useState<InventoryItemStatus[]>(
        []
    );
    const [locationSiteFilter, setLocationSiteFilter] = useState<
        InventorySite | ""
    >("");
    const [locationFilter, setLocationFilter] = useState("");
    const [filterOpen, setFilterOpen] = useState(false);
    const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
    const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
    const [page, setPage] = useState(1);

    const [categories, setCategories] = useState<InventoryCategory[]>([]);
    const [allLocations, setAllLocations] = useState<InventoryLocation[]>([]);
    const locations = useMemo(
        () =>
            statusSite
                ? allLocations.filter((l) => l.site === statusSite)
                : allLocations,
        [allLocations, statusSite]
    );
    /** 현장 전체 자재 (서버에서 1번만 받음). 필터는 아래 items에서 화면 계산 */
    const [allItems, setAllItems] = useState<InventoryItemListRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [createMode, setCreateMode] = useState(false);
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
    const [selectedStockId, setSelectedStockId] = useState<string | null>(null);
    const [masterManageKind, setMasterManageKind] = useState<"category" | "location" | null>(null);
    const [listVersion, setListVersion] = useState(0);
    /** 등록 직후 목록에서 스크롤·하이라이트할 자재 */
    const [focusItemId, setFocusItemId] = useState<string | null>(null);

    const flatCategories = useMemo(
        () => flattenInventoryCategories(categories),
        [categories]
    );
    const categoryL1Options = useMemo(
        () =>
            flatCategories.filter(
                (c) => c.depth === 1 && !isInventoryUncategorizedCategory(c)
            ),
        [flatCategories]
    );
    const selectedCategoryNode = useMemo(
        () => flatCategories.find((c) => c.id === categoryFilter) ?? null,
        [flatCategories, categoryFilter]
    );
    const categoryL1SelectedId = useMemo(() => {
        if (!selectedCategoryNode) return null;
        if (selectedCategoryNode.depth === 1) return selectedCategoryNode.id;
        if (selectedCategoryNode.depth === 2) return selectedCategoryNode.parentId;
        return null;
    }, [selectedCategoryNode]);
    const categoryL2Options = useMemo(
        () =>
            categoryL1SelectedId
                ? flatCategories.filter(
                      (c) =>
                          c.depth === 2 && c.parentId === categoryL1SelectedId
                  )
                : [],
        [flatCategories, categoryL1SelectedId]
    );

    const locationL2Options = useMemo(() => {
        if (!locationSiteFilter) return [];
        return flattenInventoryLocations(allLocations, locationSiteFilter).filter(
            (l) => l.depth === 1
        );
    }, [allLocations, locationSiteFilter]);

    const items = useMemo(() => {
        let filtered = filterInventoryItems(allItems, categories, {
            search: debouncedSearch,
            categoryId: categoryFilter || null,
            locationId: null,
            status: "all",
        });
        if (locationFilter) {
            const locIds = new Set(
                collectLocationIdsWithDescendants(allLocations, locationFilter)
            );
            filtered = filtered.filter((item) =>
                item.stocks.some(
                    (s) => s.locationId != null && locIds.has(s.locationId)
                )
            );
        } else if (locationSiteFilter) {
            const siteLocIds = new Set(
                allLocations
                    .filter((l) => l.site === locationSiteFilter)
                    .map((l) => l.id)
            );
            filtered = filtered.filter((item) =>
                item.stocks.some((s) => {
                    const site = s.locationSite ?? item.site;
                    if (s.locationId != null && siteLocIds.has(s.locationId)) {
                        return true;
                    }
                    return !s.locationId && site === locationSiteFilter;
                })
            );
        }
        if (statusFilters.length > 0) {
            filtered = filtered.filter((item) =>
                statusFilters.includes(item.status)
            );
        }
        return filtered;
    }, [
        allItems,
        categories,
        debouncedSearch,
        categoryFilter,
        locationFilter,
        locationSiteFilter,
        allLocations,
        statusFilters,
    ]);

    /** 목록 탭: 위치가 여러 곳이면 행을 나눔 */
    const listRows = useMemo(() => {
        let rows = expandInventoryItemsByStock(items, {
            locationId: locationFilter || null,
            locations: allLocations,
        });
        if (!locationFilter && locationSiteFilter) {
            rows = rows.filter((row) => row.site === locationSiteFilter);
        }
        if (statusFilters.length > 0) {
            rows = rows.filter((row) => statusFilters.includes(row.status));
        }
        return rows;
    }, [
        items,
        locationFilter,
        locationSiteFilter,
        allLocations,
        statusFilters,
    ]);

    const stats = useMemo(
        () => computeInventoryStats(allItems, categories),
        [allItems, categories]
    );

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (categoryFilter) count += 1;
        if (statusFilters.length > 0) count += 1;
        if (locationSiteFilter || locationFilter) count += 1;
        return count;
    }, [categoryFilter, statusFilters, locationSiteFilter, locationFilter]);

    const itemCountByCategoryId = useMemo(() => {
        const map = new Map<string, number>();
        for (const item of allItems) {
            if (!item.categoryId) continue;
            map.set(item.categoryId, (map.get(item.categoryId) ?? 0) + 1);
        }
        return map;
    }, [allItems]);

    const itemCountByLocationId = useMemo(() => {
        const map = new Map<string, number>();
        for (const item of allItems) {
            for (const stock of item.stocks) {
                if (!stock.locationId) continue;
                map.set(stock.locationId, (map.get(stock.locationId) ?? 0) + 1);
            }
        }
        return map;
    }, [allItems]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedSearch(search);
            setPage(1);
        }, SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [search]);

    const loadMasters = useCallback(async () => {
        if (!statusSite) return;
        const [nextCategories, nextLocations] = await Promise.all([
            fetchInventoryCategories({ force: true }),
            fetchInventoryLocations(),
        ]);
        setCategories(nextCategories);
        setAllLocations(nextLocations);
    }, [statusSite]);

    const loadItems = useCallback(async () => {
        if (!statusSite) return;
        setLoading(true);
        try {
            // loadMasters와 같은 카테고리 요청을 공유 (중복 조회 안 함)
            const nextCategories = await fetchInventoryCategories();
            const nextItems = await fetchInventoryItems(
                { site: statusSite },
                { categories: nextCategories }
            );
            setAllItems(nextItems);
        } catch (error) {
            console.error(error);
            setAllItems([]);
            showError(error instanceof Error ? error.message : "목록을 불러오지 못했습니다.");
        } finally {
            setLoading(false);
        }
    }, [statusSite, showError]);

    useEffect(() => {
        setSearch("");
        setDebouncedSearch("");
        setCategoryFilter("");
        setStatusFilters([]);
        setLocationSiteFilter("");
        setLocationFilter("");
        setFilterOpen(false);
        setSelectedCategoryId(null);
        setSelectedLocationId(null);
        setSelectedItemId(null);
        setSelectedStockId(null);
        setCreateMode(false);
        setMasterManageKind(null);
        setPage(1);
        setAllItems([]);
        setAllLocations([]);
    }, [statusSite]);

    useEffect(() => {
        setPage(1);
    }, [categoryFilter, locationFilter, locationSiteFilter, statusFilters]);

    useEffect(() => {
        loadMasters().catch((error) => {
            console.error(error);
            showError(error instanceof Error ? error.message : "기준 정보를 불러오지 못했습니다.");
        });
    }, [loadMasters, showError, listVersion]);

    useEffect(() => {
        loadItems();
    }, [loadItems, listVersion]);

    useEffect(() => {
        if (
            selectedCategoryId &&
            categories.length > 0 &&
            !categories.some((c) => c.id === selectedCategoryId)
        ) {
            setSelectedCategoryId(null);
        }
    }, [categories, selectedCategoryId]);

    useEffect(() => {
        if (
            selectedLocationId &&
            selectedLocationId !== "__unlocated__" &&
            locations.length > 0 &&
            !locations.some((l) => l.id === selectedLocationId)
        ) {
            setSelectedLocationId(null);
        }
    }, [locations, selectedLocationId]);

    const refresh = () => setListVersion((v) => v + 1);

    const handleItemPanelClose = useCallback(() => {
        setCreateMode(false);
        setSelectedItemId(null);
        setSelectedStockId(null);
    }, []);

    const handleItemCreated = useCallback(
        (payload: { itemId: string; categoryId: string | null }) => {
            // 카테고리 사이드 필터는「전체」로 유지 — 등록 카테고리로 좁히면 다른 자재가 안 보임
            setSelectedCategoryId(null);
            setFocusItemId(payload.itemId);
            void payload.categoryId;
        },
        []
    );

    useEffect(() => {
        if (!focusItemId || loading) return;

        if (mainTab === "list") {
            const idx = listRows.findIndex((row) => row.itemId === focusItemId);
            if (idx >= 0) {
                const nextPage = Math.floor(idx / PAGE_SIZE) + 1;
                if (nextPage !== page) {
                    setPage(nextPage);
                    return;
                }
            }
        }

        let attempts = 0;
        let clearTimer: number | undefined;
        const tryScroll = () => {
            const el = document.querySelector<HTMLElement>(
                `[data-inventory-item-id="${focusItemId}"]`
            );
            if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "center" });
                clearTimer = window.setTimeout(
                    () => setFocusItemId(null),
                    2200
                );
                return;
            }
            attempts += 1;
            if (attempts < 8) {
                clearTimer = window.setTimeout(tryScroll, 100);
            } else {
                setFocusItemId(null);
            }
        };
        const timer = window.setTimeout(tryScroll, 80);

        return () => {
            window.clearTimeout(timer);
            if (clearTimer) window.clearTimeout(clearTimer);
        };
    }, [focusItemId, loading, mainTab, listRows, page, items]);

    if (!statusSite) {
        return <Navigate to={PATHS.materialsStatusFactory} replace />;
    }

    return (
        <div className="flex h-screen bg-white overflow-hidden">
            {sidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-40"
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            <div
                className={`fixed inset-y-0 left-0 z-50 w-[260px] max-w-[88vw] lg:max-w-none lg:w-[239px] h-screen shrink-0 transform transition-transform duration-300 ease-in-out ${
                    sidebarOpen ? "translate-x-0" : "-translate-x-full"
                }`}
                onClick={(e) => e.stopPropagation()}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} showCloseOnDesktop />
            </div>

            <div className="flex-1 flex flex-col h-screen overflow-hidden w-full">
                <Header
                    title={siteMeta.title}
                    onMenuClick={() => setSidebarOpen(!sidebarOpen)}
                    showMenuOnDesktop
                    rightContent={
                        <div className="flex items-center gap-0.5 md:gap-1">
                            <button
                                type="button"
                                className="p-2 rounded-lg text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
                                aria-label="카테고리 상세"
                                title="카테고리 상세"
                                onClick={() => setMasterManageKind("category")}
                            >
                                <IconCategory className="w-5 h-5 md:w-6 md:h-6" />
                            </button>
                            <button
                                type="button"
                                className="p-2 rounded-lg text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
                                aria-label="보관 위치 상세"
                                title="보관 위치 상세"
                                onClick={() => setMasterManageKind("location")}
                            >
                                <IconLocation className="w-5 h-5 md:w-6 md:h-6" />
                            </button>
                        </div>
                    }
                />

                <div className="flex-1 overflow-y-auto">
                    <PageContainer className="py-4 md:py-6 pb-24">
                        <InventoryStatsCards stats={stats} loading={loading && items.length === 0} />

                        <div className="mt-5 md:mt-6 flex flex-col gap-4">
                            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                                <Tabs
                                    items={[
                                        { value: "category", label: "카테고리별" },
                                        { value: "location", label: "보관 위치별" },
                                        { value: "list", label: "자재 리스트" },
                                    ]}
                                    value={mainTab}
                                    onChange={(value) => {
                                        setMainTab(value as MainTab);
                                        setPage(1);
                                    }}
                                />
                                {(mainTab === "list" || mainTab === "category") && (
                                    <div className="hidden items-center gap-1 rounded-xl border border-gray-200 p-1 md:flex">
                                        <button
                                            type="button"
                                            onClick={() => setViewMode("list")}
                                            className={`px-3 py-1.5 text-sm rounded-lg ${
                                                viewMode === "list"
                                                    ? "bg-gray-900 text-white"
                                                    : "text-gray-600 hover:bg-gray-50"
                                            }`}
                                        >
                                            목록
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setViewMode("card")}
                                            className={`px-3 py-1.5 text-sm rounded-lg ${
                                                viewMode === "card"
                                                    ? "bg-gray-900 text-white"
                                                    : "text-gray-600 hover:bg-gray-50"
                                            }`}
                                        >
                                            카드
                                        </button>
                                    </div>
                                )}
                            </div>

                            <div className="flex flex-col gap-2">
                                <div className="flex gap-2">
                                    {(mainTab === "list" || mainTab === "category") && (
                                        <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-gray-200 p-0.5 md:hidden">
                                            <button
                                                type="button"
                                                onClick={() => setViewMode("list")}
                                                className={`px-2.5 py-2 text-xs font-medium rounded-lg ${
                                                    viewMode === "list"
                                                        ? "bg-gray-900 text-white"
                                                        : "text-gray-600"
                                                }`}
                                            >
                                                목록
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setViewMode("card")}
                                                className={`px-2.5 py-2 text-xs font-medium rounded-lg ${
                                                    viewMode === "card"
                                                        ? "bg-gray-900 text-white"
                                                        : "text-gray-600"
                                                }`}
                                            >
                                                카드
                                            </button>
                                        </div>
                                    )}
                                    <Input
                                        value={search}
                                        onChange={setSearch}
                                        placeholder="자재명(초성), 규격, 코드로 검색"
                                        icon={searchIcon}
                                        iconPosition="left"
                                        className="min-w-0 flex-1"
                                    />
                                    <Button
                                        type="button"
                                        variant={filterOpen || activeFilterCount > 0 ? "primary" : "outline"}
                                        size="lg"
                                        icon={filterIcon}
                                        aria-expanded={filterOpen}
                                        aria-label="필터"
                                        onClick={() => setFilterOpen((open) => !open)}
                                        className="relative shrink-0 px-3 sm:px-4"
                                    >
                                        <span className="hidden sm:inline">필터</span>
                                        {activeFilterCount > 0 ? (
                                            <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-semibold text-white">
                                                {activeFilterCount}
                                            </span>
                                        ) : null}
                                    </Button>
                                </div>

                                {filterOpen ? (
                                    <div className="space-y-3 rounded-lg border border-gray-200 bg-white px-3 py-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-xs font-semibold text-gray-500">
                                                필터 조건
                                            </span>
                                            <button
                                                type="button"
                                                className="shrink-0 text-xs font-medium text-gray-500 hover:text-gray-800"
                                                onClick={() => {
                                                    setSearch("");
                                                    setDebouncedSearch("");
                                                    setCategoryFilter("");
                                                    setStatusFilters([]);
                                                    setLocationSiteFilter("");
                                                    setLocationFilter("");
                                                    setSelectedCategoryId(null);
                                                    setSelectedLocationId(null);
                                                    setPage(1);
                                                }}
                                            >
                                                초기화
                                            </button>
                                        </div>

                                        <FilterSection label="카테고리">
                                            <div className="space-y-1.5">
                                                <div className="flex flex-wrap gap-1.5">
                                                    <FilterChipButton
                                                        active={!categoryFilter}
                                                        onClick={() => {
                                                            setCategoryFilter("");
                                                            setPage(1);
                                                        }}
                                                    >
                                                        전체
                                                    </FilterChipButton>
                                                    {categoryL1Options.map((c) => (
                                                        <FilterChipButton
                                                            key={c.id}
                                                            active={
                                                                categoryL1SelectedId === c.id
                                                            }
                                                            onClick={() => {
                                                                setCategoryFilter(
                                                                    categoryL1SelectedId ===
                                                                        c.id &&
                                                                        selectedCategoryNode?.depth ===
                                                                            1
                                                                        ? ""
                                                                        : c.id
                                                                );
                                                                setPage(1);
                                                            }}
                                                        >
                                                            {c.name}
                                                        </FilterChipButton>
                                                    ))}
                                                </div>
                                                {categoryL2Options.length > 0 ? (
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {categoryL2Options.map((c) => (
                                                            <FilterChipButton
                                                                key={c.id}
                                                                active={categoryFilter === c.id}
                                                                onClick={() => {
                                                                    setCategoryFilter(
                                                                        categoryFilter === c.id
                                                                            ? (categoryL1SelectedId ??
                                                                              "")
                                                                            : c.id
                                                                    );
                                                                    setPage(1);
                                                                }}
                                                            >
                                                                {c.name}
                                                            </FilterChipButton>
                                                        ))}
                                                    </div>
                                                ) : null}
                                            </div>
                                        </FilterSection>

                                        <FilterSection label="상태">
                                            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                                                {STATUS_FILTER_OPTIONS.map((opt) => {
                                                    const checked = statusFilters.includes(
                                                        opt.value
                                                    );
                                                    return (
                                                        <label
                                                            key={opt.value}
                                                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs sm:text-sm ${
                                                                checked
                                                                    ? "border-gray-800 bg-gray-50 text-gray-900"
                                                                    : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                                                            }`}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => {
                                                                    setStatusFilters((prev) =>
                                                                        checked
                                                                            ? prev.filter(
                                                                                  (v) =>
                                                                                      v !==
                                                                                      opt.value
                                                                              )
                                                                            : [
                                                                                  ...prev,
                                                                                  opt.value,
                                                                              ]
                                                                    );
                                                                    setPage(1);
                                                                }}
                                                                className="h-3.5 w-3.5 rounded border-gray-300 text-gray-800 focus:ring-gray-800"
                                                            />
                                                            {opt.label}
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        </FilterSection>

                                        <FilterSection label="보관 위치">
                                            <div className="space-y-1.5">
                                                <div className="flex flex-wrap gap-1.5">
                                                    <FilterChipButton
                                                        active={!locationSiteFilter}
                                                        onClick={() => {
                                                            setLocationSiteFilter("");
                                                            setLocationFilter("");
                                                            setPage(1);
                                                        }}
                                                    >
                                                        전체
                                                    </FilterChipButton>
                                                    {LOCATION_SITE_FILTER_OPTIONS.map(
                                                        (site) => (
                                                            <FilterChipButton
                                                                key={site}
                                                                active={
                                                                    locationSiteFilter ===
                                                                    site
                                                                }
                                                                onClick={() => {
                                                                    if (
                                                                        locationSiteFilter ===
                                                                        site
                                                                    ) {
                                                                        setLocationSiteFilter(
                                                                            ""
                                                                        );
                                                                        setLocationFilter(
                                                                            ""
                                                                        );
                                                                    } else {
                                                                        setLocationSiteFilter(
                                                                            site
                                                                        );
                                                                        setLocationFilter(
                                                                            ""
                                                                        );
                                                                    }
                                                                    setPage(1);
                                                                }}
                                                            >
                                                                {inventorySiteLabel(site)}
                                                            </FilterChipButton>
                                                        )
                                                    )}
                                                </div>
                                                {locationL2Options.length > 0 ? (
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {locationL2Options.map((l) => (
                                                            <FilterChipButton
                                                                key={l.id}
                                                                active={
                                                                    locationFilter === l.id
                                                                }
                                                                onClick={() => {
                                                                    setLocationFilter(
                                                                        locationFilter === l.id
                                                                            ? ""
                                                                            : l.id
                                                                    );
                                                                    setPage(1);
                                                                }}
                                                            >
                                                                {l.name}
                                                            </FilterChipButton>
                                                        ))}
                                                    </div>
                                                ) : null}
                                            </div>
                                        </FilterSection>
                                    </div>
                                ) : null}
                            </div>

                            {loading && items.length === 0 ? (
                                <div className="rounded-2xl border border-gray-200 px-4 py-16 text-center text-gray-400">
                                    불러오는 중...
                                </div>
                            ) : mainTab === "list" ? (
                                <InventoryListView
                                    rows={listRows}
                                    viewMode={viewMode}
                                    page={page}
                                    pageSize={PAGE_SIZE}
                                    onPageChange={setPage}
                                    highlightItemId={focusItemId}
                                    onSelect={(itemId, stockId) => {
                                        setCreateMode(false);
                                        setSelectedItemId(itemId);
                                        setSelectedStockId(stockId);
                                    }}
                                />
                            ) : mainTab === "category" ? (
                                <InventoryCategoryView
                                    categories={categories}
                                    items={items}
                                    locations={allLocations}
                                    selectedCategoryId={selectedCategoryId}
                                    onSelectCategory={setSelectedCategoryId}
                                    onSelectItem={(itemId, stockId) => {
                                        setCreateMode(false);
                                        setSelectedItemId(itemId);
                                        setSelectedStockId(stockId);
                                    }}
                                    highlightItemId={focusItemId}
                                    viewMode={viewMode}
                                    canManage
                                    onEditMasters={() => setMasterManageKind("category")}
                                    onCategoriesChanged={() => {
                                        void loadMasters();
                                        void loadItems();
                                    }}
                                />
                            ) : (
                                <InventoryLocationView
                                    locations={locations}
                                    items={items}
                                    selectedLocationId={selectedLocationId}
                                    onSelectLocation={setSelectedLocationId}
                                    onSelectItem={(itemId, stockId) => {
                                        setCreateMode(false);
                                        setSelectedItemId(itemId);
                                        setSelectedStockId(stockId);
                                    }}
                                    highlightItemId={focusItemId}
                                    canManage
                                    onEditMasters={() => setMasterManageKind("location")}
                                />
                            )}
                        </div>
                    </PageContainer>
                </div>

                <div className="fixed bottom-4 right-4 z-20 md:bottom-6 md:right-6">
                    <Button
                        variant="primary"
                        size="lg"
                        icon={<IconPlus />}
                        onClick={() => {
                            setSelectedItemId(null);
                            setSelectedStockId(null);
                            setCreateMode(true);
                        }}
                        className="shadow-lg rounded-full h-14 px-5"
                    >
                        등록
                    </Button>
                </div>
            </div>

            <InventoryItemSidePanel
                site={statusSite}
                itemId={selectedItemId}
                focusStockId={selectedStockId}
                createMode={createMode}
                createPresetCategoryId={
                    mainTab === "category" ? selectedCategoryId : null
                }
                createPresetLocationId={
                    mainTab === "location" &&
                    selectedLocationId &&
                    selectedLocationId !== "__unlocated__"
                        ? selectedLocationId
                        : null
                }
                createStayOpen
                categories={categories}
                locations={allLocations}
                preferredLocationSite={statusSite}
                itemCountByCategoryId={itemCountByCategoryId}
                itemCountByLocationId={itemCountByLocationId}
                isAdmin={!!isAdmin}
                onClose={handleItemPanelClose}
                onChanged={refresh}
                onCreated={handleItemCreated}
            />

            <InventoryMasterManageSidePanel
                site={statusSite}
                kind={masterManageKind}
                categories={categories}
                locations={allLocations}
                itemCountByCategoryId={itemCountByCategoryId}
                itemCountByLocationId={itemCountByLocationId}
                canEditCategory={!!isAdmin}
                onClose={() => setMasterManageKind(null)}
                onChanged={refresh}
            />
        </div>
    );
}
