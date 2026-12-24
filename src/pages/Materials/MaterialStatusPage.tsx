import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
    type MouseEvent,
} from "react";
import { ShoppingBasket } from "lucide-react";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import useIsMobile from "../../hooks/useIsMobile";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import Button from "../../components/common/Button";
import Input from "../../components/common/Input";
import { IconCategory, IconLocation, IconPlus } from "../../components/icons/Icons";
import { useToast } from "../../components/ui/ToastProvider";
import { useAuth } from "../../store/auth";
import {
    filterInventoryItems,
    flattenInventoryCategories,
    isInventoryUncategorizedCategory,
    resolveInventoryCategoryImagePath,
    resolveInventoryCategoryImageUrl,
    type InventoryCategory,
    type InventoryItemListRow,
    type InventoryItemStatus,
    type InventoryLocation,
    type InventorySite,
} from "../../lib/inventoryApi";
import InventoryCategoryView from "./inventory/InventoryCategoryView";
import InventoryItemSidePanel from "./inventory/InventoryItemSidePanel";
import InventoryMasterManageSidePanel from "./inventory/InventoryMasterManageSidePanel";
import InventoryStatusFilterBar from "./inventory/InventoryStatusFilterBar";
import InventoryTransferCart from "./inventory/transfer/InventoryTransferCart";
import InventoryTransferConfirmModal from "./inventory/transfer/InventoryTransferConfirmModal";
import InventoryTransferMobilePanel from "./inventory/transfer/InventoryTransferMobilePanel";
import InventoryTransferStockPicker from "./inventory/transfer/InventoryTransferStockPicker";
import InventoryTransferQtyModal, {
    type TransferQtyPick,
} from "./inventory/transfer/InventoryTransferQtyModal";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import {
    endpointLabel,
    formatCartLinesFromLabel,
    formatStockLocationLabel,
} from "./inventory/transfer/transferEndpoints";
import { useInventoryTransferCart } from "./inventory/transfer/useInventoryTransferCart";
import { readWindowFixture } from "./inventory/transfer/inventoryTransferFixture";
import {
    fetchMaterialStatusData,
    takePrefetchedMaterialStatusData,
} from "./materialStatusData";
import { readMaterialStatusCache, writeMaterialStatusCache } from "./materialStatusCache";
import { useLeaveConfirm } from "./useLeaveConfirm";
import type { InventoryItemDetail, InventoryStock } from "../../lib/inventoryApi";
import {
    confirmInventoryTransfer,
    fetchInventoryItemDetail,
    returnInventoryTransfer,
} from "../../lib/inventoryApi";

const SEARCH_DEBOUNCE_MS = 300;
const PAGE_TITLE = "보유 현황";
/** 등록·마스터 패널 기본 사이트 (공장·작업팀 통합 화면) */
const DEFAULT_SITE: InventorySite = "factory";

const searchIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <line x1="16.65" y1="16.65" x2="21" y2="21" />
    </svg>
);

export default function MaterialStatusPage() {
    const { user } = useAuth();
    // Never carry an in-flight cart or stale callbacks to a different account.
    return <ScopedMaterialStatus key={user?.id ?? ""} />;
}

function ScopedMaterialStatus() {
    const { profile, user } = useAuth();
    const isAdmin = profile?.role === "admin";
    /** 새로고침 · 뒤로가기 전에 묻는다 */
    const leaveConfirm = useLeaveConfirm();
    const isMobile = useIsMobile();
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    useEffect(() => {
        setSidebarOpen(false);
    }, [setSidebarOpen]);
    const { showError, showSuccess } = useToast();
    const [mobileCartOpen, setMobileCartOpen] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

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

    /** 이 브라우저에 남겨 둔 마지막 목록 — 있으면 서버 응답 전에 먼저 보여 준다 */
    const [initialCache] = useState(() =>
        readWindowFixture() ? null : readMaterialStatusCache(user?.id ?? "")
    );
    const [categories, setCategories] = useState<InventoryCategory[]>(
        () => initialCache?.categories ?? []
    );
    const [allLocations, setAllLocations] = useState<InventoryLocation[]>(
        () => initialCache?.locations ?? []
    );
    /** 공장·작업팀 통합 자재 (서버에서 1번만 받음). 필터는 아래 items에서 화면 계산 */
    const [allItems, setAllItems] = useState<InventoryItemListRow[]>(
        () => initialCache?.items ?? []
    );
    const [loading, setLoading] = useState(true);
    /** 보이는 목록이 남겨 둔 예전 목록인지(새 목록을 아직 못 받음) */
    const [showingCached, setShowingCached] = useState(() => !!initialCache);
    const [refreshFailed, setRefreshFailed] = useState(false);
    const [createMode, setCreateMode] = useState(false);
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
    const [selectedStockId, setSelectedStockId] = useState<string | null>(null);
    const [masterManageKind, setMasterManageKind] = useState<"category" | "location" | null>(null);
    const [listVersion, setListVersion] = useState(0);
    /** 등록 직후 목록에서 스크롤·하이라이트할 자재 */
    const [focusItemId, setFocusItemId] = useState<string | null>(null);
    const [filterPinned, setFilterPinned] = useState(false);
    const filterSentinelRef = useRef<HTMLDivElement | null>(null);
    const searchSentinelRef = useRef<HTMLDivElement | null>(null);
    const headerChromeRef = useRef<HTMLDivElement | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const filterPinnedRef = useRef(false);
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
    const [qtyPick, setQtyPick] = useState<TransferQtyPick | null>(null);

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
        categories,
        showError: (message) => showError(message),
        showSuccess: (message) => showSuccess(message),
        adapters: transferAdapters,
        persistenceKey: {
            userKey: readWindowFixture() ? "dev-preview" : user?.id ?? "",
            siteKey: "all",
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
        let filtered = filterInventoryItems(
            allItems,
            categories,
            {
                search: debouncedSearch,
                categoryId: categoryFilter || null,
                locationId: locationFilter || null,
                site: locationFilter ? undefined : locationSiteFilter || undefined,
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
        if (statusUnlocatedOnly) {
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
        }, SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [search]);

    const userId = user?.id ?? "";

    /**
     * 자재 · 카테고리 · 보관 위치를 한 번에 받는다(동시에, 사진 주소 없이).
     * 처음에는 앱이 켜질 때 미리 보낸 요청(main.tsx)을 이어받는다.
     * 실패해도 지금 보이는 목록은 지우지 않는다 — 「최신 목록을 불러오지 못했습니다」를 띄운다.
     */
    const loadAll = useCallback(
        async (opts: { initial?: boolean; silent?: boolean } = {}): Promise<boolean> => {
            setLoading(true);
            try {
                const fixture = readWindowFixture();
                if (fixture) {
                    setCategories(fixture.categories);
                    setAllLocations(fixture.locations);
                    setAllItems(fixture.items);
                    return true;
                }
                const data = await ((opts.initial ? takePrefetchedMaterialStatusData(userId) : null) ??
                    fetchMaterialStatusData());
                setCategories(data.categories);
                setAllLocations(data.locations);
                setAllItems(data.items);
                setShowingCached(false);
                setRefreshFailed(false);
                // 다음에 열 때 바로 보여 줄 목록. 화면을 먼저 그리고 저장한다
                window.setTimeout(() => writeMaterialStatusCache(userId, data), 0);
                return true;
            } catch (error) {
                console.error(error);
                setRefreshFailed(true);
                if (!opts.silent) {
                    showError(
                        error instanceof Error ? error.message : "목록을 불러오지 못했습니다."
                    );
                }
                return false;
            } finally {
                setLoading(false);
            }
        },
        [showError, userId]
    );

    useEffect(() => {
        filterPinnedRef.current = filterPinned;
    }, [filterPinned]);

    /** PC: 본문 검색창이 헤더 타이틀바 아래로 완전히 벗어나면 고정 검색 표시. 모바일: 필터 바 기준 유지 */
    useEffect(() => {
        const root = scrollContainerRef.current;
        if (!root) return;

        if (isMobile) {
            const sentinel = filterSentinelRef.current;
            if (!sentinel) return;
            const observer = new IntersectionObserver(
                ([entry]) => {
                    const next = !entry.isIntersecting;
                    if (filterPinnedRef.current === next) return;
                    filterPinnedRef.current = next;
                    setFilterPinned(next);
                },
                { root, threshold: 0, rootMargin: "0px" }
            );
            observer.observe(sentinel);
            return () => observer.disconnect();
        }

        const searchEl = searchSentinelRef.current;
        const chromeEl = headerChromeRef.current;
        if (!searchEl || !chromeEl) return;

        let raf = 0;
        const update = () => {
            raf = 0;
            const searchBottom = searchEl.getBoundingClientRect().bottom;
            // 고정 영역의 bottomContent는 제외한 타이틀 바 하단 = 가림 기준선
            const coverLine = chromeEl.getBoundingClientRect().bottom;
            const next = searchBottom <= coverLine;
            if (filterPinnedRef.current === next) return;
            filterPinnedRef.current = next;
            setFilterPinned(next);
        };

        const onScrollOrResize = () => {
            if (raf) return;
            raf = requestAnimationFrame(update);
        };

        update();
        root.addEventListener("scroll", onScrollOrResize, { passive: true });
        window.addEventListener("resize", onScrollOrResize);
        const ro =
            typeof ResizeObserver !== "undefined"
                ? new ResizeObserver(onScrollOrResize)
                : null;
        ro?.observe(searchEl);
        ro?.observe(chromeEl);

        return () => {
            if (raf) cancelAnimationFrame(raf);
            root.removeEventListener("scroll", onScrollOrResize);
            window.removeEventListener("resize", onScrollOrResize);
            ro?.disconnect();
        };
    }, [isMobile]);

    const handleCategoryFilterChange = (id: string) => {
        setCategoryFilter(id);
    };
    const handleLocationFilterChange = (next: {
        site: InventorySite | "";
        locationId: string;
    }) => {
        setLocationSiteFilter(next.site);
        setLocationFilter(next.locationId);
    };
    const handleStatusToggle = (status: InventoryItemStatus) => {
        setStatusFilters((prev) =>
            prev.includes(status)
                ? prev.filter((v) => v !== status)
                : [...prev, status]
        );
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
    };

    const filterBarProps = {
        categoryOptions: categoryL1Options,
        categoryFilterId: categoryFilter,
        onCategoryChange: handleCategoryFilterChange,
        locations: allLocations,
        locationFilterValue: {
            site: locationSiteFilter,
            locationId: locationFilter,
        },
        onLocationFilterChange: handleLocationFilterChange,
        statusFilters,
        onStatusToggle: handleStatusToggle,
        onReset: handleFilterReset,
        search,
        onSearchChange: setSearch,
    };

    const loadedOnceRef = useRef(false);
    useEffect(() => {
        const initial = !loadedOnceRef.current;
        loadedOnceRef.current = true;
        void loadAll({ initial });
    }, [loadAll, listVersion]);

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
            allLocations.length > 0 &&
            !allLocations.some((l) => l.id === selectedLocationId)
        ) {
            setSelectedLocationId(null);
        }
    }, [allLocations, selectedLocationId]);

    const refresh = () => setListVersion((v) => v + 1);

    useEffect(() => {
        if (!transfer.enabled || !isMobile) setMobileCartOpen(false);
    }, [transfer.enabled, isMobile]);

    // PC·모바일 공통: 위치이동 상시 ON (파란 토글 바 없음)
    useEffect(() => {
        if (transfer.enabled) return;
        if (!savedFiltersRef.current) {
            savedFiltersRef.current = {
                locationSiteFilter,
                locationFilter,
            };
        }
        transfer.requestEnable();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 비활성 시에만 강제 ON
    }, [transfer.enabled, transfer.requestEnable]);

    const handleOpenItemDetail = useCallback(
        (itemId: string, stockId: string | null) => {
            setCreateMode(false);
            setSelectedItemId(itemId);
            setSelectedStockId(stockId);
        },
        []
    );

    const openQtyPickIfNeeded = useCallback(
        (itemId: string, stock: InventoryStock) => {
            const item = itemsById.get(itemId);
            if (isMobile && stock.quantity >= 1) {
                setQtyPick({
                    itemId,
                    stockId: stock.id,
                    name: item?.name ?? "품목",
                    spec: item?.spec ?? "",
                    unit: item?.unit ?? "EA",
                    maxQty: stock.quantity,
                    fromLabel: formatStockLocationLabel(
                        stock,
                        item?.site ?? DEFAULT_SITE,
                        allLocations
                    ),
                    thumbUrl: item?.thumbUrl ?? null,
                    categoryThumbUrl: item
                        ? resolveInventoryCategoryImageUrl(categories, item.categoryId)
                        : null,
                    thumbPath: item?.thumbPath ?? null,
                    categoryThumbPath: item
                        ? resolveInventoryCategoryImagePath(categories, item.categoryId)
                        : null,
                });
                return true;
            }
            return false;
        },
        [allLocations, categories, isMobile, itemsById]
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

            // 모바일: 수량 2 이상이면 체크 시 수량 모달 (해제는 즉시)
            if (isMobile) {
                const item = itemsById.get(itemId);
                if (item) {
                    const positive = item.stocks.filter((s) => s.quantity > 0);
                    let target: InventoryStock | undefined;
                    if (stockId) {
                        target = positive.find((s) => s.id === stockId);
                    } else if (positive.length === 1) {
                        target = positive[0];
                    }
                    if (target) {
                        if (transfer.selectedStockIds.has(target.id)) {
                            transfer.toggleOrPickStocks(itemId, target.id);
                            return;
                        }
                        if (openQtyPickIfNeeded(itemId, target)) return;
                        void transfer.addStock(itemId, target.id);
                        return;
                    }
                }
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
                    itemSite: item?.site ?? DEFAULT_SITE,
                    stocks: result.stocks,
                    anchor,
                });
            }
        },
        [isMobile, itemsById, openQtyPickIfNeeded, transfer]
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
    }, [focusItemId, loading, items]);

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
                    title={PAGE_TITLE}
                    onMenuClick={() => setSidebarOpen(!sidebarOpen)}
                    showMenuOnDesktop
                    chromeRef={headerChromeRef}
                    rightContent={
                        <div className="flex items-center gap-1 md:gap-2">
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
                            {!isMobile ? (
                                <Button
                                    variant="primary"
                                    size="lg"
                                    icon={<IconPlus />}
                                    onClick={() => {
                                        setSelectedItemId(null);
                                        setSelectedStockId(null);
                                        setCreateMode(true);
                                    }}
                                    data-testid="inventory-create-inline"
                                >
                                    등록
                                </Button>
                            ) : null}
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

                            <div
                                className={`flex min-w-0 gap-4 ${
                                    !isMobile
                                        ? "flex-col md:flex-row md:items-start"
                                        : "flex-col"
                                }`}
                            >
                                <div className="min-w-0 flex-1 flex flex-col gap-4">
                                    <div ref={searchSentinelRef}>
                                        <Input
                                            value={search}
                                            onChange={setSearch}
                                            placeholder="자재명(초성), 규격, 코드로 검색"
                                            icon={searchIcon}
                                            iconPosition="left"
                                            className="w-full"
                                        />
                                    </div>

                                    {showingCached && (loading || refreshFailed) ? (
                                        <div
                                            role="status"
                                            className={`-mt-1 text-[13px] ${
                                                refreshFailed ? "text-red-500" : "text-gray-400"
                                            }`}
                                        >
                                            {refreshFailed ? (
                                                <>
                                                    최신 목록을 불러오지 못했습니다. 이전에 받은 목록입니다.{" "}
                                                    <button
                                                        type="button"
                                                        className="underline"
                                                        onClick={() => void loadAll()}
                                                    >
                                                        다시 불러오기
                                                    </button>
                                                </>
                                            ) : (
                                                "최신 목록 확인 중"
                                            )}
                                        </div>
                                    ) : null}

                                    {loading && items.length === 0 ? (
                                        <div className="rounded-2xl border border-gray-200 px-4 py-16 text-center text-gray-400">
                                            불러오는 중...
                                        </div>
                                    ) : (
                                        <InventoryCategoryView
                                            categories={categories}
                                            items={items}
                                            locations={allLocations}
                                            selectedCategoryId={selectedCategoryId}
                                            onSelectCategory={setSelectedCategoryId}
                                            onSelectItem={handleSelectForTransfer}
                                            onOpenItem={handleOpenItemDetail}
                                            highlightItemId={focusItemId}
                                            viewMode="list"
                                            selectionMode={transfer.enabled}
                                            selectedStockIds={transfer.selectedStockIds}
                                            canManage
                                            onEditMasters={() => setMasterManageKind("category")}
                                            onCategoriesChanged={() => {
                                                void loadAll();
                                            }}
                                        />
                                    )}
                                </div>

                                {!isMobile ? (
                                    <div className="sticky top-4 z-10 mb-4 w-full shrink-0 self-start md:w-[380px] xl:w-[400px]">
                                        <InventoryTransferCart
                                            locations={allLocations}
                                            to={transfer.to}
                                            lines={transfer.lines}
                                            memo={transfer.memo}
                                            summary={transfer.summary}
                                            routeError={transfer.routeError}
                                            canSubmit={transfer.canSubmit}
                                            submitting={transfer.submitting}
                                            resultAmbiguous={transfer.resultAmbiguous}
                                            onToChange={transfer.setTo}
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
                                            onCancelClick={() => {
                                                if (transfer.lines.length > 0) {
                                                    setClearConfirmOpen(true);
                                                }
                                            }}
                                        />
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    </PageContainer>
                </div>

                {/* 모바일만 하단 FAB: 바구니 + 등록. PC 등록은 툴바 인라인 */}
                {isMobile ? (
                    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex items-end justify-between px-4 pb-[env(safe-area-inset-bottom)]">
                        {transfer.enabled ? (
                            <button
                                type="button"
                                data-testid="inventory-transfer-fab"
                                aria-label="이동 바구니 열기"
                                onClick={() => setMobileCartOpen(true)}
                                className="pointer-events-auto relative flex h-14 w-14 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg"
                            >
                                <ShoppingBasket className="h-6 w-6" aria-hidden />
                                {transfer.summary.itemCount > 0 ? (
                                    <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-sky-500 px-1.5 text-xs font-bold text-white">
                                        {transfer.summary.itemCount}
                                    </span>
                                ) : null}
                            </button>
                        ) : (
                            <span className="h-14 w-14" aria-hidden />
                        )}
                        <Button
                            variant="primary"
                            size="lg"
                            icon={<IconPlus />}
                            onClick={() => {
                                setSelectedItemId(null);
                                setSelectedStockId(null);
                                setCreateMode(true);
                            }}
                            className="pointer-events-auto h-14 rounded-full px-5 shadow-lg"
                        >
                            등록
                        </Button>
                    </div>
                ) : null}
            </div>

            <InventoryItemSidePanel
                site={DEFAULT_SITE}
                itemId={createMode ? null : selectedItemId}
                focusStockId={createMode ? null : selectedStockId}
                createMode={createMode}
                createPresetCategoryId={selectedCategoryId}
                createPresetLocationId={null}
                createStayOpen
                categories={categories}
                locations={allLocations}
                preferredLocationSite={DEFAULT_SITE}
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
                site={DEFAULT_SITE}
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
                fromLabel={formatCartLinesFromLabel(transfer.lines)}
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
                            // refresh() 를 더 부르면 같은 목록을 한 번 더 받는다
                            if (!(await loadAll({ silent: true }))) throw new Error("reload");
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
                    to={transfer.to}
                    lines={transfer.lines}
                    memo={transfer.memo}
                    summary={transfer.summary}
                    routeError={transfer.routeError}
                    canSubmit={transfer.canSubmit}
                    submitting={transfer.submitting}
                    resultAmbiguous={transfer.resultAmbiguous}
                    confirmOpen={
                        transfer.confirmOpen ||
                        transfer.exitConfirmOpen ||
                        transfer.abandonConfirmOpen ||
                        clearConfirmOpen ||
                        !!qtyPick
                    }
                    onClose={() => setMobileCartOpen(false)}
                    onDismissConfirm={() => {
                        if (qtyPick) setQtyPick(null);
                        else if (transfer.confirmOpen) transfer.setConfirmOpen(false);
                        else if (transfer.abandonConfirmOpen) transfer.setAbandonConfirmOpen(false);
                        else if (transfer.exitConfirmOpen) transfer.setExitConfirmOpen(false);
                        else if (clearConfirmOpen) setClearConfirmOpen(false);
                    }}
                    onToChange={transfer.setTo}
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
                    onCancelClick={() => setMobileCartOpen(false)}
                />
            ) : null}

            <ConfirmDialog
                isOpen={leaveConfirm.open}
                onClose={leaveConfirm.stay}
                onConfirm={leaveConfirm.leave}
                title={leaveConfirm.kind === "reload" ? "새로고침" : "페이지 나가기"}
                message={
                    leaveConfirm.kind === "reload"
                        ? "보유 현황을 새로고침하시겠습니까?"
                        : "보유 현황에서 나가시겠습니까?"
                }
                confirmText={leaveConfirm.kind === "reload" ? "새로고침" : "나가기"}
                cancelText="머무르기"
            />

            <ConfirmDialog
                isOpen={transfer.exitConfirmOpen}
                onClose={() => transfer.setExitConfirmOpen(false)}
                onConfirm={() => {
                    setMobileCartOpen(false);
                    transfer.confirmDisable();
                }}
                title="위치이동 종료"
                message={
                    "선택한 품목이 있습니다.\n바구니를 비우고 위치이동을 종료하시겠습니까?"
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
                title="바구니 비우기"
                message={"선택한 품목을 모두 비우시겠습니까?"}
                confirmText="비우기"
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
                    const stock = stockPicker.stocks.find((s) => s.id === stockId);
                    setStockPicker(null);
                    if (stock && openQtyPickIfNeeded(stockPicker.itemId, stock)) {
                        return;
                    }
                    void transfer.addStock(stockPicker.itemId, stockId);
                }}
            />

            <InventoryTransferQtyModal
                pick={qtyPick}
                onClose={() => setQtyPick(null)}
                onConfirm={(quantity) => {
                    if (!qtyPick) return;
                    const { itemId, stockId } = qtyPick;
                    setQtyPick(null);
                    void transfer.addStock(itemId, stockId, quantity);
                }}
            />
        </div>
    );
}
