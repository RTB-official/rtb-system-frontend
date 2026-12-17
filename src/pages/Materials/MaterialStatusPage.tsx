import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
    type MouseEvent,
} from "react";
import { Navigate, useParams } from "react-router-dom";
import { ShoppingBasket } from "lucide-react";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import useIsMobile from "../../hooks/useIsMobile";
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
    expandInventoryItemsByStock,
    fetchInventoryCategories,
    fetchInventoryItems,
    fetchInventoryLocations,
    filterInventoryItems,
    flattenInventoryCategories,
    isInventoryUncategorizedCategory,
    type InventoryCategory,
    type InventoryItemListRow,
    type InventoryItemStatus,
    type InventoryLocation,
    type InventorySite,
} from "../../lib/inventoryApi";
import InventoryListView from "./inventory/InventoryListView";
import InventoryCategoryView from "./inventory/InventoryCategoryView";
import InventoryLocationView from "./inventory/InventoryLocationView";
import InventoryItemSidePanel from "./inventory/InventoryItemSidePanel";
import InventoryMasterManageSidePanel from "./inventory/InventoryMasterManageSidePanel";
import InventoryStatusFilterBar from "./inventory/InventoryStatusFilterBar";
import InventoryTransferBar from "./inventory/transfer/InventoryTransferBar";
import InventoryTransferCart from "./inventory/transfer/InventoryTransferCart";
import InventoryTransferConfirmModal from "./inventory/transfer/InventoryTransferConfirmModal";
import InventoryTransferMobilePanel from "./inventory/transfer/InventoryTransferMobilePanel";
import InventoryTransferStockPicker from "./inventory/transfer/InventoryTransferStockPicker";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import {
    endpointLabel,
    stockMatchesFromEndpoint,
    type TransferEndpoint,
} from "./inventory/transfer/transferEndpoints";
import { useInventoryTransferCart } from "./inventory/transfer/useInventoryTransferCart";
import { readWindowFixture } from "./inventory/transfer/inventoryTransferFixture";
import type { InventoryItemDetail, InventoryStock } from "../../lib/inventoryApi";
import {
    confirmInventoryTransfer,
    fetchInventoryItemDetail,
    returnInventoryTransfer,
} from "../../lib/inventoryApi";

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

export default function MaterialStatusPage() {
    const { site } = useParams<{ site: string }>();
    const { user } = useAuth();
    // Never carry an in-flight cart or stale callbacks to a different account/site.
    return <ScopedMaterialStatus key={`${user?.id}:${site}`} />;
}

function ScopedMaterialStatus() {
    const { site } = useParams<{ site: string }>();
    const statusSite: InventorySite | null =
        site === "factory" || site === "workteam" || site === "ulsan"
            ? site === "ulsan"
                ? "workteam"
                : site
            : null;
    const siteMeta = statusSite ? SITE_META[statusSite] : SITE_META.factory;
    const { profile, user } = useAuth();
    const isAdmin = profile?.role === "admin";
    const isMobile = useIsMobile();
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    useEffect(() => {
        setSidebarOpen(false);
    }, [setSidebarOpen]);
    const { showError, showSuccess } = useToast();
    const [mobileCartOpen, setMobileCartOpen] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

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
    const [filterPinned, setFilterPinned] = useState(false);
    const filterSentinelRef = useRef<HTMLDivElement | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const savedFiltersRef = useRef<{
        locationSiteFilter: InventorySite | "";
        locationFilter: string;
    } | null>(null);
    const [stockPicker, setStockPicker] = useState<{
        itemId: string;
        itemName: string;
        itemSite: InventorySite;
        stocks: InventoryStock[];
        anchor: DOMRect | null;
    } | null>(null);
    const [pendingFromChange, setPendingFromChange] = useState<{
        endpoint: TransferEndpoint | null;
    } | null>(null);

    const itemsById = useMemo(() => {
        const map = new Map<string, InventoryItemListRow>();
        for (const item of allItems) map.set(item.id, item);
        return map;
    }, [allItems]);

    const transferAdapters = useMemo(() => {
        const readRpc = () =>
            import.meta.env.DEV && readWindowFixture() ? window.__RTB_INVENTORY_RPC_MOCK__ : undefined;
        return {
            fetchDetail: async (itemId: string, opts?: Parameters<typeof fetchInventoryItemDetail>[1]) => {
                const rpc = readRpc();
                const fixture = readWindowFixture();
                if (fixture) {
                    const item = fixture.items.find((i) => i.id === itemId);
                    if (!item) throw new Error("품목을 찾을 수 없습니다.");
                    const stocks = item.stocks.map((s) => {
                        if (rpc?.revisionBumpStockId && s.id === rpc.revisionBumpStockId) {
                            return {
                                ...s,
                                revision: (s.revision ?? 1) + 1,
                                quantity: Math.max(0, s.quantity - 1),
                            };
                        }
                        return s;
                    });
                    return {
                        ...item,
                        stocks,
                        revision: 1,
                        photos: [],
                    } as InventoryItemDetail;
                }
                return fetchInventoryItemDetail(itemId, opts);
            },
            confirmTransfer: async (input: Parameters<typeof confirmInventoryTransfer>[0]) => {
                const rpc = readRpc();
                if (rpc?.networkAmbiguous) {
                    throw new Error("Failed to fetch: network timeout");
                }
                if (rpc?.failStockId && input.lines.some((l) => l.fromStockId === rpc.failStockId)) {
                    const err = new Error("재고가 부족합니다.") as Error & {
                        failStockIds: string[];
                    };
                    err.failStockIds = [rpc.failStockId];
                    throw Object.assign(err, { code: "P0001" });
                }
                if (rpc?.confirm) return rpc.confirm(input);
                if (readWindowFixture()) throw new Error("테스트 RPC가 없습니다.");
                return confirmInventoryTransfer(input);
            },
            returnTransfer: async (input: Parameters<typeof returnInventoryTransfer>[0]) => {
                const rpc = readRpc();
                if (rpc?.networkAmbiguous) {
                    throw new Error("Failed to fetch: network timeout");
                }
                if (rpc?.returnTransfer) return rpc.returnTransfer(input);
                if (readWindowFixture()) throw new Error("테스트 RPC가 없습니다.");
                return returnInventoryTransfer(input);
            },
        };
    }, []);

    const transfer = useInventoryTransferCart({
        locations: allLocations,
        itemsById,
        showError: (message) => showError(message),
        showSuccess: (message) => showSuccess(message),
        adapters: transferAdapters,
        persistenceKey: {
            userKey: readWindowFixture() ? "dev-preview" : user?.id ?? "",
            siteKey: statusSite ?? "factory",
        },
    });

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

    const items = useMemo(() => {
        const transferUnlocated =
            transfer.enabled && transfer.from?.kind === "unlocated";
        let filtered = filterInventoryItems(
            allItems,
            categories,
            {
                search: debouncedSearch,
                categoryId: categoryFilter || null,
                locationId: transferUnlocated ? null : locationFilter || null,
                site:
                    locationFilter || transferUnlocated
                        ? undefined
                        : locationSiteFilter || undefined,
                status: "all",
            },
            allLocations
        );
        if (statusFilters.length > 0) {
            filtered = filtered.filter((item) => statusFilters.includes(item.status));
        }
        // 위치 미지정 상태 필터: 지정 재고가 섞이지 않도록 재고 행을 투영
        const statusUnlocatedOnly =
            statusFilters.length > 0 &&
            statusFilters.every((s) => s === "unlocated");
        if (statusUnlocatedOnly && !(transfer.enabled && transfer.from)) {
            filtered = filtered
                .map((item) => {
                    const stocks = item.stocks.filter(
                        (s) => s.quantity > 0 && !s.locationId
                    );
                    const totalQuantity = stocks.reduce((sum, s) => sum + s.quantity, 0);
                    return {
                        ...item,
                        stocks,
                        totalQuantity,
                        hasUnlocated: stocks.length > 0,
                    };
                })
                .filter((item) => item.stocks.length > 0);
        }
        if (transfer.enabled && transfer.from) {
            const from = transfer.from;
            filtered = filtered
                .map((item) => {
                    const stocks = item.stocks.filter((s) =>
                        stockMatchesFromEndpoint(s, item.site, from, allLocations)
                    );
                    const totalQuantity = stocks.reduce((sum, s) => sum + s.quantity, 0);
                    return {
                        ...item,
                        stocks,
                        totalQuantity,
                        hasUnlocated: stocks.some((s) => !s.locationId && s.quantity > 0),
                    };
                })
                .filter((item) => item.stocks.some((s) => s.quantity > 0));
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
        transfer.enabled,
        transfer.from,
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

    const itemCountByCategoryId = useMemo(() => {
        const map = new Map<string, number>();
        for (const item of items) {
            if (!item.categoryId) continue;
            map.set(item.categoryId, (map.get(item.categoryId) ?? 0) + 1);
        }
        return map;
    }, [items]);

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
        const fixture = readWindowFixture();
        if (fixture) {
            setCategories(fixture.categories);
            setAllLocations(fixture.locations);
            return;
        }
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
            const fixture = readWindowFixture();
            if (fixture) {
                setAllItems(
                    statusSite === "factory"
                        ? fixture.items
                        : fixture.items.filter((i) =>
                              i.stocks.some((s) => s.locationSite === "workteam")
                          )
                );
                return;
            }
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
        setSelectedCategoryId(null);
        setSelectedLocationId(null);
        setSelectedItemId(null);
        setSelectedStockId(null);
        setCreateMode(false);
        setMasterManageKind(null);
        setPage(1);
        setAllItems([]);
        setAllLocations([]);
        setFilterPinned(false);
    }, [statusSite]);

    useEffect(() => {
        setPage(1);
    }, [categoryFilter, locationFilter, locationSiteFilter, statusFilters]);

    useEffect(() => {
        const sentinel = filterSentinelRef.current;
        const root = scrollContainerRef.current;
        if (!sentinel || !root) return;

        const observer = new IntersectionObserver(
            ([entry]) => {
                setFilterPinned(!entry.isIntersecting);
            },
            { root, threshold: 0, rootMargin: "0px" }
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [statusSite]);

    const handleCategoryFilterChange = (id: string) => {
        setCategoryFilter(id);
        setPage(1);
    };
    const handleLocationSiteChange = (site: InventorySite | "") => {
        setLocationSiteFilter(site);
        setLocationFilter("");
        setPage(1);
    };
    const handleStatusToggle = (status: InventoryItemStatus) => {
        setStatusFilters((prev) =>
            prev.includes(status)
                ? prev.filter((v) => v !== status)
                : [...prev, status]
        );
        setPage(1);
    };
    const handleFilterReset = () => {
        setSearch("");
        setDebouncedSearch("");
        setCategoryFilter("");
        setStatusFilters([]);
        setLocationSiteFilter("");
        setLocationFilter("");
        setSelectedCategoryId(null);
        setSelectedLocationId(null);
        setPage(1);
    };

    const filterBarProps = {
        categoryOptions: categoryL1Options,
        categoryFilterId: categoryFilter,
        onCategoryChange: handleCategoryFilterChange,
        locationSiteFilter,
        onLocationSiteChange: handleLocationSiteChange,
        statusFilters,
        onStatusToggle: handleStatusToggle,
        onReset: handleFilterReset,
        search,
        onSearchChange: setSearch,
    };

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

    const applyFromFilter = useCallback((endpoint: TransferEndpoint | null) => {
        if (!endpoint) {
            setLocationSiteFilter("");
            setLocationFilter("");
            return;
        }
        if (endpoint.kind === "factory_all") {
            setLocationSiteFilter("factory");
            setLocationFilter("");
            return;
        }
        if (endpoint.kind === "unlocated") {
            setLocationSiteFilter("factory");
            setLocationFilter("");
            return;
        }
        if (endpoint.kind === "team_scope") {
            setLocationSiteFilter("workteam");
            setLocationFilter(endpoint.teamId);
            return;
        }
        const loc = allLocations.find((l) => l.id === endpoint.locationId);
        setLocationSiteFilter(loc?.site ?? "");
        setLocationFilter(endpoint.locationId);
    }, [allLocations]);

    const handleTransferToggle = useCallback(
        (next: boolean) => {
            if (next) {
                if (!transfer.enabled) {
                    savedFiltersRef.current = {
                        locationSiteFilter,
                        locationFilter,
                    };
                    setSelectedItemId(null);
                    setSelectedStockId(null);
                    setCreateMode(false);
                    transfer.requestEnable();
                    applyFromFilter(transfer.from);
                }
                return;
            }
            transfer.requestDisable();
        },
        [
            applyFromFilter,
            locationFilter,
            locationSiteFilter,
            transfer,
        ]
    );

    useEffect(() => {
        if (!transfer.enabled && savedFiltersRef.current) {
            setLocationSiteFilter(savedFiltersRef.current.locationSiteFilter);
            setLocationFilter(savedFiltersRef.current.locationFilter);
            savedFiltersRef.current = null;
        }
        if (!transfer.enabled || !isMobile) setMobileCartOpen(false);
    }, [transfer.enabled, isMobile]);

    useEffect(() => {
        if (!transfer.enabled) return;
        applyFromFilter(transfer.from);
    }, [transfer.enabled, transfer.from, applyFromFilter]);

    const commitFromChange = useCallback(
        (endpoint: TransferEndpoint | null) => {
            transfer.setFrom(endpoint);
            transfer.clearLines();
            setPendingFromChange(null);
        },
        [transfer]
    );

    const handleFromChange = useCallback(
        (endpoint: TransferEndpoint | null) => {
            if (transfer.resultAmbiguous || transfer.submitting) return;
            if (transfer.lines.length > 0) {
                setPendingFromChange({ endpoint });
                return;
            }
            transfer.setFrom(endpoint);
        },
        [transfer]
    );

    const handleSelectForTransfer = useCallback(
        (
            itemId: string,
            stockId: string | null,
            event?: MouseEvent | KeyboardEvent
        ) => {
            if (!transfer.enabled) {
                setCreateMode(false);
                setSelectedItemId(itemId);
                setSelectedStockId(stockId);
                return;
            }
            const result = transfer.toggleOrPickStocks(itemId, stockId);
            if (result.action === "need_pick") {
                const item = itemsById.get(itemId);
                const target = event?.currentTarget;
                const anchor =
                    target instanceof HTMLElement
                        ? target.getBoundingClientRect()
                        : null;
                setStockPicker({
                    itemId,
                    itemName: item?.name ?? "품목",
                    itemSite: item?.site ?? statusSite ?? "factory",
                    stocks: result.stocks,
                    anchor,
                });
            }
        },
        [itemsById, statusSite, transfer]
    );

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
                    bottomContent={
                        filterPinned ? (
                            <InventoryStatusFilterBar compact {...filterBarProps} />
                        ) : null
                    }
                />

                <div ref={scrollContainerRef} className="flex-1 overflow-y-auto overflow-x-hidden">
                    <PageContainer
                        className={`py-4 md:py-6 ${
                            transfer.enabled
                                ? "pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-24"
                                : "pb-24"
                        }`}
                    >
                        <div className="flex flex-col gap-4 min-w-0">
                            <div ref={filterSentinelRef}>
                                <InventoryStatusFilterBar {...filterBarProps} />
                            </div>

                            <InventoryTransferBar
                                enabled={transfer.enabled}
                                locked={transfer.resultAmbiguous || transfer.submitting}
                                onToggle={handleTransferToggle}
                                mobileFrom={isMobile}
                                locations={allLocations}
                                from={transfer.from}
                                onFromChange={handleFromChange}
                            />

                            <div
                                className={`flex min-w-0 gap-4 ${
                                    transfer.enabled && !isMobile
                                        ? "flex-col md:flex-row md:items-start"
                                        : "flex-col"
                                }`}
                            >
                                <div className="min-w-0 flex-1 flex flex-col gap-4">
                                    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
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
                                            <div className="flex items-center gap-1 self-start rounded-xl border border-gray-200 p-1 md:self-auto">
                                                <button
                                                    type="button"
                                                    onClick={() => setViewMode("list")}
                                                    className={`rounded-lg px-3 py-1.5 text-sm ${
                                                        viewMode === "list"
                                                            ? "bg-slate-800 text-white"
                                                            : "text-gray-600 hover:bg-gray-50"
                                                    }`}
                                                >
                                                    목록
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setViewMode("card")}
                                                    className={`rounded-lg px-3 py-1.5 text-sm ${
                                                        viewMode === "card"
                                                            ? "bg-slate-800 text-white"
                                                            : "text-gray-600 hover:bg-gray-50"
                                                    }`}
                                                >
                                                    카드
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    <Input
                                        value={search}
                                        onChange={setSearch}
                                        placeholder="자재명(초성), 규격, 코드로 검색"
                                        icon={searchIcon}
                                        iconPosition="left"
                                        className="w-full"
                                    />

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
                                            selectionMode={transfer.enabled}
                                            selectedStockIds={transfer.selectedStockIds}
                                            onSelect={handleSelectForTransfer}
                                        />
                                    ) : mainTab === "category" ? (
                                        <InventoryCategoryView
                                            categories={categories}
                                            items={items}
                                            locations={allLocations}
                                            selectedCategoryId={selectedCategoryId}
                                            onSelectCategory={setSelectedCategoryId}
                                            onSelectItem={handleSelectForTransfer}
                                            highlightItemId={focusItemId}
                                            viewMode={viewMode}
                                            selectionMode={transfer.enabled}
                                            selectedStockIds={transfer.selectedStockIds}
                                            canManage={!transfer.enabled}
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
                                            onSelectItem={handleSelectForTransfer}
                                            highlightItemId={focusItemId}
                                            selectionMode={transfer.enabled}
                                            selectedStockIds={transfer.selectedStockIds}
                                            canManage={!transfer.enabled}
                                            onEditMasters={() => setMasterManageKind("location")}
                                        />
                                    )}
                                </div>

                                {transfer.enabled && !isMobile ? (
                                    <div className="w-full shrink-0 md:w-[380px] xl:w-[400px]">
                                        <InventoryTransferCart
                                            locations={allLocations}
                                            from={transfer.from}
                                            to={transfer.to}
                                            toSlotCode={transfer.toSlotCode}
                                            lines={transfer.lines}
                                            memo={transfer.memo}
                                            summary={transfer.summary}
                                            routeError={transfer.routeError}
                                            canSubmit={transfer.canSubmit}
                                            submitting={transfer.submitting}
                                            resultAmbiguous={transfer.resultAmbiguous}
                                            onFromChange={handleFromChange}
                                            onToChange={transfer.setTo}
                                            onToSlotChange={transfer.setToSlotCode}
                                            onSwapRequest={transfer.requestSwap}
                                            onMemoChange={transfer.setMemo}
                                            onClearLinesRequest={() => setClearConfirmOpen(true)}
                                            onRemoveLine={transfer.removeLine}
                                            onChangeQuantity={transfer.setLineQuantity}
                                            onChangeQuantityText={transfer.setLineQuantityText}
                                            onMax={transfer.setMaxQuantity}
                                            onAcceptRevision={(key) => {
                                                const result = transfer.acceptPendingRevision(key);
                                                if (!result.ok && result.message) {
                                                    showError(result.message);
                                                } else if (result.qtyClamped) {
                                                    showSuccess(
                                                        "최신 재고를 반영했고 이동 수량을 보유량에 맞게 조정했습니다."
                                                    );
                                                }
                                            }}
                                            onConfirmClick={() => transfer.setConfirmOpen(true)}
                                            onCancelClick={transfer.requestDisable}
                                        />
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    </PageContainer>
                </div>

                {!transfer.enabled ? (
                    <div className="fixed bottom-4 right-4 z-20 pb-[env(safe-area-inset-bottom)] md:bottom-6 md:right-6">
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
                ) : isMobile ? (
                    <div className="fixed bottom-4 right-4 z-20 pb-[env(safe-area-inset-bottom)] md:bottom-6 md:right-6">
                        <button
                            type="button"
                            data-testid="inventory-transfer-fab"
                            aria-label="이동 장바구니 열기"
                            onClick={() => setMobileCartOpen(true)}
                            className="relative flex h-14 items-center gap-2 rounded-full bg-slate-900 px-5 text-white shadow-lg"
                        >
                            <ShoppingBasket className="h-5 w-5" />
                            <span className="text-sm font-semibold">장바구니</span>
                            {transfer.summary.itemCount > 0 ? (
                                <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-sky-500 px-1.5 text-xs font-bold text-white">
                                    {transfer.summary.itemCount}
                                </span>
                            ) : null}
                        </button>
                    </div>
                ) : null}
            </div>

            <InventoryItemSidePanel
                site={statusSite}
                itemId={transfer.enabled ? null : selectedItemId}
                focusStockId={transfer.enabled ? null : selectedStockId}
                createMode={transfer.enabled ? false : createMode}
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
                loadDetail={transferAdapters.fetchDetail}
                onMove={transfer.submitSingle}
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

            <InventoryTransferConfirmModal
                open={transfer.confirmOpen}
                fromLabel={endpointLabel(transfer.from, allLocations)}
                toLabel={endpointLabel(transfer.to, allLocations)}
                toSlotCode={transfer.toSlotCode}
                memo={transfer.memo}
                lines={transfer.lines}
                summary={transfer.summary}
                loading={transfer.submitting}
                onClose={() => transfer.setConfirmOpen(false)}
                onConfirm={async () => {
                    const result = await transfer.submit();
                    if (result) {
                        setMobileCartOpen(false);
                        try {
                            await loadItems();
                            await loadMasters();
                            refresh();
                        } catch {
                            showError(
                                "이동은 완료되었습니다. 목록 새로고침에 실패했습니다. 중복 이동하지 말고 새로고침해 주세요."
                            );
                        }
                    }
                }}
            />

            {isMobile ? (
                <InventoryTransferMobilePanel
                    open={transfer.enabled && mobileCartOpen}
                    locations={allLocations}
                    from={transfer.from}
                    to={transfer.to}
                    toSlotCode={transfer.toSlotCode}
                    lines={transfer.lines}
                    memo={transfer.memo}
                    summary={transfer.summary}
                    routeError={transfer.routeError}
                    canSubmit={transfer.canSubmit}
                    submitting={transfer.submitting}
                    resultAmbiguous={transfer.resultAmbiguous}
                    confirmOpen={transfer.confirmOpen || transfer.exitConfirmOpen ||
                        transfer.abandonConfirmOpen || clearConfirmOpen || transfer.swapConfirmOpen || !!pendingFromChange}
                    onClose={() => setMobileCartOpen(false)}
                    onDismissConfirm={() => {
                        if (transfer.confirmOpen) transfer.setConfirmOpen(false);
                        else if (transfer.abandonConfirmOpen) transfer.setAbandonConfirmOpen(false);
                        else if (transfer.exitConfirmOpen) transfer.setExitConfirmOpen(false);
                        else if (clearConfirmOpen) setClearConfirmOpen(false);
                        else if (transfer.swapConfirmOpen) transfer.setSwapConfirmOpen(false);
                        else setPendingFromChange(null);
                    }}
                    onFromChange={handleFromChange}
                    onToChange={transfer.setTo}
                    onToSlotChange={transfer.setToSlotCode}
                    onSwapRequest={transfer.requestSwap}
                    onMemoChange={transfer.setMemo}
                    onClearLinesRequest={() => setClearConfirmOpen(true)}
                    onRemoveLine={transfer.removeLine}
                    onChangeQuantity={transfer.setLineQuantity}
                    onChangeQuantityText={transfer.setLineQuantityText}
                    onMax={transfer.setMaxQuantity}
                    onAcceptRevision={(key) => {
                        const result = transfer.acceptPendingRevision(key);
                        if (!result.ok && result.message) showError(result.message);
                        else if (result.qtyClamped) {
                            showSuccess(
                                "최신 재고를 반영했고 이동 수량을 보유량에 맞게 조정했습니다."
                            );
                        }
                    }}
                    onConfirmClick={() => transfer.setConfirmOpen(true)}
                    onCancelClick={transfer.requestDisable}
                />
            ) : null}

            <ConfirmDialog
                isOpen={transfer.exitConfirmOpen}
                onClose={() => transfer.setExitConfirmOpen(false)}
                onConfirm={() => {
                    setMobileCartOpen(false);
                    transfer.confirmDisable();
                }}
                title="위치이동 종료"
                message={
                    "선택한 품목이 있습니다.\n장바구니를 비우고 위치이동을 종료하시겠습니까?"
                }
                confirmText="종료"
                cancelText="계속"
            />

            <ConfirmDialog
                isOpen={transfer.abandonConfirmOpen}
                onClose={() => transfer.setAbandonConfirmOpen(false)}
                onConfirm={() => {
                    transfer.setAbandonConfirmOpen(false);
                    transfer.setConfirmOpen(true);
                }}
                title="결과 미확인 요청 복구"
                message={
                    `기존 요청으로 다시 시도하면 완료된 전표는 재사용하고, 미처리 건은 이동합니다.\n반복 실패 시 관리자에게 요청 ID를 전달하세요.\n${transfer.requestId ?? ""}`
                }
                confirmText="요청 확인"
                cancelText="유지"
            />

            <ConfirmDialog
                isOpen={clearConfirmOpen}
                onClose={() => setClearConfirmOpen(false)}
                onConfirm={() => {
                    transfer.clearLines();
                    setClearConfirmOpen(false);
                }}
                title="장바구니 비우기"
                message={"선택한 품목을 모두 비우시겠습니까?"}
                confirmText="비우기"
                cancelText="취소"
            />

            <ConfirmDialog
                isOpen={transfer.swapConfirmOpen}
                onClose={() => transfer.setSwapConfirmOpen(false)}
                onConfirm={transfer.confirmSwap}
                title="출발지·도착지 전환"
                message={
                    "출발지와 도착지를 변경하면 선택한 품목이 초기화됩니다.\n계속하시겠습니까?"
                }
                confirmText="계속"
                cancelText="취소"
            />

            <ConfirmDialog
                isOpen={!!pendingFromChange}
                onClose={() => setPendingFromChange(null)}
                onConfirm={() => commitFromChange(pendingFromChange?.endpoint ?? null)}
                title="출발지 변경"
                message={
                    "출발지와 도착지를 변경하면 선택한 품목이 초기화됩니다.\n계속하시겠습니까?"
                }
                confirmText="변경"
                cancelText="취소"
            />

            <InventoryTransferStockPicker
                open={!!stockPicker}
                itemName={stockPicker?.itemName ?? ""}
                itemSite={stockPicker?.itemSite ?? "factory"}
                stocks={stockPicker?.stocks ?? []}
                locations={allLocations}
                selectedStockIds={transfer.selectedStockIds}
                anchorRect={stockPicker?.anchor ?? null}
                mobile={isMobile}
                onClose={() => setStockPicker(null)}
                onPick={(stockId) => {
                    if (!stockPicker) return;
                    void transfer.addStock(stockPicker.itemId, stockId);
                    setStockPicker(null);
                }}
            />
        </div>
    );
}
