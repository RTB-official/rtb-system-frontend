import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../../components/common/Button";
import Chip from "../../../components/ui/Chip";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import { IconCategory, IconClose } from "../../../components/icons/Icons";
import { useToast } from "../../../components/ui/ToastProvider";
import { useAuth } from "../../../store/auth";
import { useSidePanelHistory } from "../../../hooks/useSidePanelHistory";
import {
    buildInventoryInfoPatch,
    buildInventoryStockChanges,
    buildInventoryItemSpecLabel,
    computeItemStatus,
    createInventoryItem,
    deleteInventoryItem,
    fetchInventoryItemDetail,
    flattenInventoryCategories,
    formatInventoryFieldValueWithUnit,
    formatInventoryPrimaryLocationLabel,
    formatInventoryDateFieldDisplay,
    getInventoryDateDdayInfo,
    getInventoryDateDdayWarnDays,
    inventoryStatusLabel,
    inventoryStockBelongsToSite,
    isInventoryDateDdayField,
    isInventoryDateFormField,
    isInventoryQuantityFormField,
    normalizeInventoryActiveButtonIds,
    resolveInventoryCategoryFormButtonGroups,
    resolveInventoryCategoryFormFields,
    resolveInventoryCategoryImagePath,
    resolveInventoryCategoryImageUrl,
    saveInventoryItemEdits,
    type InventoryCategory,
    type InventoryItemDetail,
    type InventoryLocation,
    type InventorySite,
    type InventoryStock,
} from "../../../lib/inventoryApi";
import InventoryItemForm, {
    createEmptyInventoryItemFormValues,
    formatInventoryStockLocationBadge,
    type InventoryItemFormValues,
} from "./InventoryItemForm";
import InventoryLocationMovePopover from "./InventoryLocationMovePopover";
import { useSignedInventoryUrl } from "./InventorySignedImage";
import InventoryMasterManageSidePanel, {
    type InventoryMasterManageHandle,
} from "./InventoryMasterManageSidePanel";

interface InventoryItemSidePanelProps {
    site: InventorySite;
    /** 상세/수정: 아이템 id. 등록 모드일 때는 null */
    itemId: string | null;
    /** 목록에서 누른 재고 행 — 헤더 배지를 해당 위치만 표시 */
    focusStockId?: string | null;
    /** true면 등록 사이드패널 오픈 */
    createMode: boolean;
    /** 등록 시작 시 카테고리 미리 채움 (카테고리별 탭) */
    createPresetCategoryId?: string | null;
    /** 등록 시작 시 보관 위치 미리 채움 (보관 위치별 탭) */
    createPresetLocationId?: string | null;
    /** 등록 성공 후 패널 유지 + 자재명·카테고리·위치 이어가기 */
    createStayOpen?: boolean;
    categories: InventoryCategory[];
    locations: InventoryLocation[];
    /** 위치 선택 1차 기본값 (현재 페이지 사이트) */
    preferredLocationSite?: InventorySite;
    itemCountByCategoryId: Map<string, number>;
    itemCountByLocationId: Map<string, number>;
    isAdmin: boolean;
    onClose: () => void;
    onChanged: () => void;
    loadDetail?: typeof fetchInventoryItemDetail;
    onMove: (item: InventoryItemDetail, stock: InventoryStock, target: string | null, quantity: number) => Promise<boolean>;
    /** 등록 성공 시 생성된 자재 id (목록 포커스용) */
    onCreated?: (payload: {
        itemId: string;
        categoryId: string | null;
    }) => void;
}

function detailToFormValues(
    detail: InventoryItemDetail,
    fallbackSite: InventorySite,
    locations: InventoryLocation[] = []
): InventoryItemFormValues {
    const resolveSite = (locationId: string | null | undefined): InventorySite => {
        if (locationId) {
            const loc = locations.find((l) => l.id === locationId);
            if (loc) return loc.site;
        }
        return detail.site ?? fallbackSite;
    };
    return {
        name: detail.name,
        spec: detail.spec,
        categoryId: detail.categoryId ?? "",
        unit: detail.unit,
        minQuantity: String(detail.minQuantity),
        note: detail.note,
        modelName: detail.formData.modelName ?? "",
        manufacturer: detail.formData.manufacturer ?? "",
        fieldValues: { ...detail.formData.fieldValues },
        activeButtonIds: [...detail.formData.activeButtonIds],
        stocks:
            detail.stocks.length > 0
                ? detail.stocks.map((s) => ({
                      key: s.id,
                      id: s.id,
                      locationId: s.locationId ?? "",
                      site: s.locationSite ?? resolveSite(s.locationId),
                      slotCode: s.slotCode,
                      quantity: String(s.quantity),
                  }))
                : [
                      {
                          key: `new-${Date.now()}`,
                          locationId: "",
                          site: detail.site ?? fallbackSite,
                          slotCode: "",
                          quantity: "0",
                      },
                  ],
        newPhotos: [],
        newPreviews: [],
        existingPhotos: detail.photos.map((p) => ({ id: p.id, url: p.url })),
        removePhotoIds: [],
    };
}

function revokePreviews(values: InventoryItemFormValues) {
    values.newPreviews.forEach((url) => URL.revokeObjectURL(url));
}

export default function InventoryItemSidePanel({
    site,
    itemId,
    focusStockId = null,
    createMode,
    createPresetCategoryId = null,
    createPresetLocationId = null,
    createStayOpen = false,
    categories,
    locations,
    preferredLocationSite,
    itemCountByCategoryId,
    itemCountByLocationId,
    isAdmin,
    onClose,
    onChanged,
    loadDetail = fetchInventoryItemDetail,
    onMove,
    onCreated,
}: InventoryItemSidePanelProps) {
    const { user } = useAuth();
    const { showError, showSuccess } = useToast();
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [detail, setDetail] = useState<InventoryItemDetail | null>(null);
    const [editing, setEditing] = useState(false);
    const [form, setForm] = useState<InventoryItemFormValues>(
        createEmptyInventoryItemFormValues
    );
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [categoryManageOpen, setCategoryManageOpen] = useState(false);
    const [locationPopoverStockId, setLocationPopoverStockId] = useState<
        string | null
    >(null);
    const [locationMoving, setLocationMoving] = useState(false);
    const wasCreateModeRef = useRef(false);
    const pickingFileRef = useRef(false);
    const pickingFileTimerRef = useRef<number | null>(null);
    const categoryManageRef = useRef<InventoryMasterManageHandle>(null);
    const onCloseRef = useRef(onClose);
    const showErrorRef = useRef(showError);
    const categoriesRef = useRef(categories);
    onCloseRef.current = onClose;
    showErrorRef.current = showError;
    categoriesRef.current = categories;

    const isOpen = createMode || !!itemId;
    useSidePanelHistory(isOpen, onClose);
    const isCreate = createMode;
    const canDelete =
        !!detail && (isAdmin || (!!user?.id && detail.createdBy === user.id));

    const markPickingFile = () => {
        pickingFileRef.current = true;
        if (pickingFileTimerRef.current != null) {
            window.clearTimeout(pickingFileTimerRef.current);
        }
        // 모바일 카메라/앨범 복귀 직후 합성 click 이 백드롭으로 전달되는 것을 무시
        pickingFileTimerRef.current = window.setTimeout(() => {
            pickingFileRef.current = false;
            pickingFileTimerRef.current = null;
        }, 1200);
    };

    useEffect(() => {
        return () => {
            if (pickingFileTimerRef.current != null) {
                window.clearTimeout(pickingFileTimerRef.current);
            }
        };
    }, []);

    const buildCreateForm = (
        carry?: Partial<
            Pick<InventoryItemFormValues, "name" | "categoryId">
        > & { locationId?: string; locationSite?: InventorySite }
    ): InventoryItemFormValues => {
        const blank = createEmptyInventoryItemFormValues();
        const locId =
            carry?.locationId ?? createPresetLocationId ?? "";
        const loc =
            locId ? locations.find((l) => l.id === locId) : null;
        const stockSite =
            carry?.locationSite ??
            loc?.site ??
            preferredLocationSite ??
            site;
        return {
            ...blank,
            name: carry?.name ?? "",
            categoryId: carry?.categoryId ?? createPresetCategoryId ?? "",
            stocks: blank.stocks.map((s) => ({
                ...s,
                site: stockSite,
                locationId: locId,
                quantity: "1",
            })),
        };
    };

    // 등록 모드 진입 시에만 폼 초기화 (의존성 변경으로 카메라 복귀 후 폼이 리셋되지 않게)
    useEffect(() => {
        if (createMode) {
            if (!wasCreateModeRef.current) {
                setDetail(null);
                setEditing(true);
                setForm(buildCreateForm());
                setLoading(false);
                setCategoryManageOpen(false);
            }
            wasCreateModeRef.current = true;
            return;
        }
        wasCreateModeRef.current = false;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 등록 진입 시에만 초기화
    }, [createMode]);

    useEffect(() => {
        if (!isOpen) {
            setCategoryManageOpen(false);
            setLocationPopoverStockId(null);
        }
    }, [isOpen]);

    // 모바일에서 배경 스크롤이 전환을 끊지 않도록
    useEffect(() => {
        if (!isOpen) return;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = prevOverflow;
        };
    }, [isOpen]);

    useEffect(() => {
        if (createMode) return;
        if (!itemId) {
            setDetail(null);
            setEditing(false);
            setCategoryManageOpen(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setEditing(false);
        const knownCategories = categoriesRef.current;
        loadDetail(
            itemId,
            knownCategories.length > 0 ? { categories: knownCategories } : {}
        )
            .then((next) => {
                if (cancelled) return;
                const visibleOnSite =
                    (next.totalQuantity === 0 && next.site === site) ||
                    next.stocks.some((s) => s.quantity > 0 && inventoryStockBelongsToSite(s, next.site, site));
                if (!visibleOnSite) {
                    showErrorRef.current("이 화면에 표시할 재고가 없는 자재입니다.");
                    onCloseRef.current();
                    return;
                }
                setDetail(next);
            })
            .catch((error) => {
                if (cancelled) return;
                showErrorRef.current(
                    error instanceof Error ? error.message : "상세를 불러오지 못했습니다."
                );
                onCloseRef.current();
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [itemId, createMode, site, loadDetail]);

    useEffect(() => {
        return () => {
            revokePreviews(form);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount cleanup only
    }, []);

    const defaultLocationSite = preferredLocationSite ?? site;

    const emptyForm = (): InventoryItemFormValues => {
        const next = createEmptyInventoryItemFormValues();
        return {
            ...next,
            stocks: next.stocks.map((s) => ({
                ...s,
                site: defaultLocationSite,
            })),
        };
    };

    const startEdit = () => {
        if (!detail) return;
        revokePreviews(form);
        setLocationPopoverStockId(null);
        const initial = detailToFormValues(detail, defaultLocationSite, locations);
        // 기존 수량 입력란은 첫 행을 편집한다. 행에서 진입했다면 바로 그 재고로 고정한다.
        const index = initial.stocks.findIndex((stock) => stock.id === focusStockId);
        if (index > 0) initial.stocks.unshift(...initial.stocks.splice(index, 1));
        setForm(initial);
        setEditing(true);
    };

    const cancelEdit = () => {
        revokePreviews(form);
        if (isCreate) {
            setForm(emptyForm());
            onClose();
            return;
        }
        setForm(emptyForm());
        setEditing(false);
    };

    const handleFormChange = (next: InventoryItemFormValues) => {
        setForm(next);
    };

    const refreshAfterWrite = async (id: string) => {
        onChanged();
        try {
            const next = await loadDetail(id, categories.length ? { categories } : {});
            if (next.totalQuantity > 0 && !next.stocks.some((s) =>
                s.quantity > 0 && inventoryStockBelongsToSite(s, next.site, site)
            )) {
                onClose();
                return;
            }
            setDetail(next);
        } catch {
            onClose();
            throw new Error("저장은 완료됐지만 상세 조회에 실패했습니다. 목록을 새로고침해 주세요.");
        }
    };

    const save = async () => {
        if (!form.name.trim()) {
            showError("자재명을 입력해 주세요.");
            return;
        }
        if (!form.categoryId.trim()) {
            showError("카테고리를 선택해 주세요. 「미분류」를 선택할 수 있습니다.");
            return;
        }
        for (const stock of form.stocks) {
            const qty = Number(stock.quantity.replace(/,/g, ""));
            if (!Number.isFinite(qty) || qty < 0) {
                showError("수량을 확인해 주세요.");
                return;
            }
        }

        setSaving(true);
        try {
            const selectedCategory = form.categoryId
                ? flattenInventoryCategories(categories).find(
                      (c) => c.id === form.categoryId
                  ) ?? null
                : null;
            const orderedButtonIds = normalizeInventoryActiveButtonIds(
                form.activeButtonIds,
                resolveInventoryCategoryFormButtonGroups(
                    selectedCategory,
                    categories
                )
            );
            const buttonsChanged = isCreate || !detail ||
                JSON.stringify(form.activeButtonIds) !== JSON.stringify(detail.formData.activeButtonIds);
            const formData = {
                fieldValues: form.fieldValues,
                activeButtonIds: buttonsChanged ? orderedButtonIds : form.activeButtonIds,
                modelName: form.modelName,
                manufacturer: form.manufacturer,
            };
            const specChanged = buttonsChanged || !detail || detail.categoryId !== form.categoryId ||
                JSON.stringify(form.fieldValues) !== JSON.stringify(detail.formData.fieldValues);
            const spec = specChanged
                ? buildInventoryItemSpecLabel(formData, selectedCategory, categories, form.spec)
                : form.spec;

            if (isCreate) {
                const createdId = await createInventoryItem({
                    site,
                    name: form.name,
                    spec,
                    categoryId: form.categoryId || null,
                    unit: form.unit,
                    minQuantity: Number(form.minQuantity) || 0,
                    note: form.note,
                    formData,
                    stocks: form.stocks.map((s) => ({
                        site: s.site,
                        locationId: s.locationId || null,
                        slotCode: s.slotCode,
                        quantity: Number(s.quantity.replace(/,/g, "")) || 0,
                    })),
                    photos: form.newPhotos,
                });
                showSuccess("자재가 등록되었습니다.");
                revokePreviews(form);
                onChanged();
                onCreated?.({
                    itemId: createdId,
                    categoryId: form.categoryId || null,
                });
                if (createStayOpen) {
                    // 연속 등록: 자재명·카테고리·보관위치 유지, 수량·사진 등은 초기화
                    const keptLocationId =
                        form.stocks[0]?.locationId ||
                        createPresetLocationId ||
                        "";
                    setForm(
                        buildCreateForm({
                            name: form.name,
                            categoryId: form.categoryId,
                            locationId: keptLocationId,
                            locationSite: form.stocks[0]?.site,
                        })
                    );
                } else {
                    setForm(createEmptyInventoryItemFormValues());
                    onClose();
                }
                return;
            }

            if (!detail) return;
            const changes = buildInventoryStockChanges(detail, form.stocks, form.removedStockIds);
            if (changes.length) {
                throw new Error("기본정보 저장으로 재고를 조정할 수 없습니다. 이동은 위치 바로 변경을 이용해 주세요.");
            }
            const patch = buildInventoryInfoPatch(detail, {
                name: form.name, spec, categoryId: form.categoryId || null,
                minQuantity: Number(form.minQuantity) || 0, note: form.note, formData,
            });
            if (form.removePhotoIds.length) patch.remove_photos = form.removePhotoIds;
            const warning = await saveInventoryItemEdits(detail, patch, changes, form.newPhotos);
            revokePreviews(form);
            setForm(createEmptyInventoryItemFormValues());
            setEditing(false);
            await refreshAfterWrite(detail.id);
            if (warning) showError(warning);
            else showSuccess("저장되었습니다.");
        } catch (error) {
            showError(
                error instanceof Error
                    ? error.message
                    : isCreate
                      ? "등록에 실패했습니다."
                      : "저장에 실패했습니다."
            );
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!detail) return;
        setDeleting(true);
        try {
            if (focusStockId && !detail.stocks.some((s) => s.id === focusStockId)) {
                throw new Error("선택한 위치의 재고가 변경되었습니다. 목록을 새로고침해 주세요.");
            }
            if (detail.totalQuantity > 0) {
                throw new Error("재고가 남은 자재는 삭제할 수 없습니다.");
            }
            const warning = await deleteInventoryItem(detail.id, detail.revision);
            if (warning) showError(warning);
            else showSuccess("삭제되었습니다.");
            setDeleteOpen(false);
            onChanged();
            onClose();
        } catch (error) {
            showError(error instanceof Error ? error.message : "삭제에 실패했습니다.");
        } finally {
            setDeleting(false);
        }
    };

    const handleLocationMove = async (change: {
        site: InventorySite;
        location_id: string | null;
        quantity: number;
        sourceStockId: string;
    }) => {
        if (!detail) return;
        const source = detail.stocks.find((s) => s.id === change.sourceStockId);
        if (!source) {
            showError("재고를 다시 확인해 주세요.");
            return;
        }
        setLocationMoving(true);
        try {
            if (!change.location_id && change.site !== "factory") {
                throw new Error("작업팀은 위치 미지정을 사용할 수 없습니다.");
            }
            if (!await onMove(detail, source, change.location_id, change.quantity)) return;
            setLocationPopoverStockId(null);
            try {
                await refreshAfterWrite(detail.id);
                showSuccess("위치가 변경되었습니다.");
            } catch {
                showError("위치 변경은 완료되었습니다. 다시 이동하지 말고 목록을 새로고침해 주세요.");
            }
        } catch (error) {
            showError(
                error instanceof Error
                    ? error.message
                    : "위치를 변경하지 못했습니다."
            );
        } finally {
            setLocationMoving(false);
        }
    };

    const title = isCreate
        ? "자재 등록"
        : detail?.name || form.name || "자재 상세";
    const showForm = isCreate || editing;

    const detailStocksForHeader = (() => {
        if (!detail) return [];
        if (detail.stocks.length === 0) return [];
        const visible = detail.stocks.filter((s) => s.quantity > 0 && inventoryStockBelongsToSite(s, detail.site, site));
        if (focusStockId) {
            const focused = visible.filter((s) => s.id === focusStockId);
            if (focused.length > 0) return focused;
        }
        return visible;
    })();
    const selectedQuantity = detailStocksForHeader.reduce((sum, s) => sum + s.quantity, 0);

    const headerLocationBadges = showForm
        ? form.stocks.map((stock) =>
              formatInventoryStockLocationBadge(
                  stock,
                  locations,
                  stock.site ?? defaultLocationSite
              )
          )
        : detail
          ? detailStocksForHeader.length > 0
              ? detailStocksForHeader.map((stock) => {
                    const loc = stock.locationId
                        ? locations.find((l) => l.id === stock.locationId)
                        : null;
                    return formatInventoryStockLocationBadge(
                        {
                            locationId: stock.locationId ?? "",
                            site: loc?.site ?? stock.locationSite ?? detail.site,
                        },
                        locations,
                        detail.site
                    );
                })
              : []
          : [];

    const liveFormStatus = (() => {
        if (!showForm) return null;
        const totalQty = form.stocks.reduce(
            (sum, s) => sum + (Number(s.quantity.replace(/,/g, "")) || 0),
            0
        );
        const minQty = Number(form.minQuantity) || 0;
        const hasUnlocated = form.stocks.some((s) => !s.locationId && Number(s.quantity.replace(/,/g, "")) > 0);
        return inventoryStatusLabel(
            computeItemStatus(totalQty, minQty, hasUnlocated),
            defaultLocationSite
        );
    })();

    const status = showForm
        ? liveFormStatus
        : detail
          ? inventoryStatusLabel(computeItemStatus(selectedQuantity, detail.minQuantity,
                detailStocksForHeader.some((s) => !s.locationId)), site)
          : null;
    const detailCategory = detail?.categoryId
        ? flattenInventoryCategories(categories).find((c) => c.id === detail.categoryId) ??
          null
        : null;
    const detailFields = resolveInventoryCategoryFormFields(
        detailCategory,
        categories
    );
    const detailTextFields = detailFields.filter(
        (field) => !isInventoryDateFormField(field)
    );
    const detailDateFields = detailFields.filter(isInventoryDateFormField);
    const detailButtonGroups = resolveInventoryCategoryFormButtonGroups(
        detailCategory,
        categories
    );
    // 재고 현황은 카테고리를 사진 주소 없이 받는다 → 주소가 없으면 저장 경로로 받아 온다
    const categoryFallback = useSignedInventoryUrl(
        detail ? resolveInventoryCategoryImageUrl(categories, detail.categoryId) : null,
        detail ? resolveInventoryCategoryImagePath(categories, detail.categoryId) : null
    );
    const categoryFallbackImageUrl = categoryFallback.url;

    return createPortal(
        <>
            <button
                type="button"
                className={`fixed inset-0 z-[90] bg-black/30 transition-opacity duration-300 ease-out ${
                    isOpen ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
                aria-label="닫기"
                aria-hidden={!isOpen}
                tabIndex={isOpen ? 0 : -1}
                onClick={() => {
                    if (saving || pickingFileRef.current || !isOpen) return;
                    // 모바일 스택: 3단 → 2단 → 1단 순으로 닫기
                    if (categoryManageOpen) {
                        if (categoryManageRef.current?.popStack()) return;
                        setCategoryManageOpen(false);
                        return;
                    }
                    // 자재 등록: 바깥 영역 클릭 시 닫기
                    if (isCreate) {
                        revokePreviews(form);
                        setForm(emptyForm());
                        onClose();
                        return;
                    }
                    // 기존 품목 편집 중에는 실수 닫기 방지
                    if (editing) return;
                    onClose();
                }}
            />
            <div
                className="fixed inset-y-0 right-0 z-[91] flex max-w-[100vw] shadow-xl will-change-transform"
                style={{
                    transform: isOpen ? "translate3d(0,0,0)" : "translate3d(100%,0,0)",
                    transition: "transform 320ms cubic-bezier(0.32, 0.72, 0, 1)",
                    pointerEvents: isOpen ? "auto" : "none",
                }}
                aria-hidden={!isOpen}
            >
                <InventoryMasterManageSidePanel
                    ref={categoryManageRef}
                    embedded
                    site={site}
                    kind={categoryManageOpen && isOpen ? "category" : null}
                    categories={categories}
                    locations={locations}
                    itemCountByCategoryId={itemCountByCategoryId}
                    itemCountByLocationId={itemCountByLocationId}
                    canEditCategory={isAdmin}
                    onClose={() => setCategoryManageOpen(false)}
                    onChanged={onChanged}
                    stackParent={{
                        label: title,
                        onClick: () => setCategoryManageOpen(false),
                    }}
                />
                <aside
                    className={`h-full w-[calc(100vw-3.5rem)] sm:w-[480px] md:w-[560px] max-w-[100vw] shrink-0 bg-white flex flex-col border-l border-gray-200 min-w-0 ${
                        categoryManageOpen ? "max-md:hidden" : ""
                    }`}
                >
                <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-4 sm:px-6">
                    <div className="min-w-0 flex items-center gap-2">
                        <h2 className="text-lg font-semibold text-gray-900 truncate">
                            {title}
                        </h2>
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 shrink-0">
                            {headerLocationBadges.map((badge, index) => {
                                const stockForBadge =
                                    !showForm && detailStocksForHeader.length > 0
                                        ? detailStocksForHeader[index] ?? null
                                        : null;
                                const badgeActive =
                                    !!stockForBadge &&
                                    locationPopoverStockId === stockForBadge.id;
                                return (
                                    <div
                                        key={`loc-${index}-${badge.label}`}
                                        {...(stockForBadge
                                            ? { "data-location-badge": true }
                                            : {})}
                                    >
                                        <Chip
                                            color={
                                                badge.located
                                                    ? "green-500"
                                                    : "orange-500"
                                            }
                                            variant="solid"
                                            size="sm"
                                            className={
                                                stockForBadge
                                                    ? `cursor-pointer ${
                                                          badgeActive
                                                              ? "ring-2 ring-gray-900/20 ring-offset-1"
                                                              : ""
                                                      }`
                                                    : undefined
                                            }
                                            onClick={
                                                stockForBadge
                                                    ? () =>
                                                          setLocationPopoverStockId(
                                                              (prev) =>
                                                                  prev ===
                                                                  stockForBadge.id
                                                                      ? null
                                                                      : stockForBadge.id
                                                          )
                                                    : undefined
                                            }
                                        >
                                            {badge.label}
                                        </Chip>
                                    </div>
                                );
                            })}
                            {status &&
                                status.label !== "위치 미지정" &&
                                !headerLocationBadges.some((b) => !b.located) && (
                                    <Chip
                                        color={status.color}
                                        variant="solid"
                                        size="sm"
                                    >
                                        {status.label}
                                    </Chip>
                                )}
                        </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        <button
                            type="button"
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
                                categoryManageOpen
                                    ? "bg-gray-900 text-white"
                                    : "text-gray-600 hover:bg-gray-100"
                            }`}
                            title="카테고리 상세"
                            onClick={() => setCategoryManageOpen((open) => !open)}
                        >
                            <IconCategory className="w-4 h-4" />
                            <span className="hidden sm:inline">카테고리</span>
                        </button>
                        <button
                            type="button"
                            className="p-2 rounded-lg hover:bg-gray-100 text-gray-500"
                            onClick={() => {
                                if (saving) return;
                                if (categoryManageOpen) {
                                    if (categoryManageRef.current?.popStack()) return;
                                    setCategoryManageOpen(false);
                                    return;
                                }
                                if (showForm && !isCreate) {
                                    cancelEdit();
                                } else {
                                    onClose();
                                }
                            }}
                        >
                            <IconClose className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {(() => {
                    const moveStock =
                        !showForm && detail && locationPopoverStockId
                            ? detail.stocks.find(
                                  (s) => s.id === locationPopoverStockId
                              ) ?? null
                            : null;
                    if (!moveStock || !detail) return null;
                    return (
                        <InventoryLocationMovePopover
                            open
                            onClose={() => setLocationPopoverStockId(null)}
                            locations={locations}
                            preferredSite={preferredLocationSite ?? site}
                            sourceStock={moveStock}
                            unit={detail.unit}
                            disabled={locationMoving}
                            saving={locationMoving}
                            onConfirm={handleLocationMove}
                        />
                    );
                })()}

                <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
                    {!isCreate && (loading || !detail) ? (
                        <div className="text-gray-400 py-10 text-center">불러오는 중...</div>
                    ) : showForm ? (
                        <InventoryItemForm
                            editing={!isCreate}
                            values={form}
                            onChange={handleFormChange}
                            categories={categories}
                            locations={locations}
                            preferredLocationSite={preferredLocationSite ?? site}
                            disabled={saving}
                            onPickFile={markPickingFile}
                        />
                    ) : detail ? (
                        <div className="flex flex-col gap-5">
                            {detail.photos.length > 0 ? (
                                <div className="flex flex-col gap-2">
                                    {detail.photos.map((photo) => (
                                        <div
                                            key={photo.id}
                                            className="overflow-hidden rounded-xl bg-gray-50"
                                        >
                                            <img
                                                src={photo.url}
                                                alt=""
                                                className="w-full aspect-[4/3] object-contain"
                                            />
                                        </div>
                                    ))}
                                </div>
                            ) : categoryFallback.loading ? (
                                <div className="w-full aspect-[4/3] rounded-xl bg-gray-50" aria-busy="true" />
                            ) : categoryFallbackImageUrl ? (
                                <div className="rounded-xl bg-gray-50 overflow-hidden">
                                    <img
                                        src={categoryFallbackImageUrl}
                                        alt=""
                                        className="w-full aspect-[4/3] object-contain"
                                    />
                                    <p className="px-3 py-2 text-xs text-gray-400 text-center">
                                        카테고리 생김새 사진
                                    </p>
                                </div>
                            ) : (
                                <div className="rounded-xl bg-gray-50 py-10 text-center text-sm text-gray-400">
                                    등록된 사진이 없습니다.
                                </div>
                            )}
                            <dl className="grid grid-cols-1 gap-3 text-sm">
                                <div>
                                    <dt className="text-gray-500">카테고리</dt>
                                    <dd className="mt-1 font-medium text-gray-900">
                                        {detailCategory?.pathLabel ||
                                            detail.categoryName ||
                                            "—"}
                                    </dd>
                                </div>
                                {detailTextFields.length > 0 && (
                                    <div className="grid grid-cols-2 gap-2">
                                        {detailTextFields.map((field) => {
                                            const isQty =
                                                isInventoryQuantityFormField(field);
                                            const raw = isQty
                                                ? String(selectedQuantity)
                                                : detail.formData.fieldValues[
                                                      field.id
                                                  ]?.trim() || "";
                                            const unit = isQty
                                                ? detail.unit || field.unit
                                                : field.unit;
                                            const value = raw
                                                ? formatInventoryFieldValueWithUnit(
                                                      raw,
                                                      unit,
                                                      isQty ? false : field.unitFirst
                                                  )
                                                : "—";
                                            return (
                                                <dd
                                                    key={field.id}
                                                    className="rounded-xl border border-gray-100 px-3 py-2 flex flex-col gap-0.5 min-w-0"
                                                >
                                                    <span className="text-xs text-gray-500">
                                                        {field.label}
                                                    </span>
                                                    <span className="font-medium text-gray-900 truncate">
                                                        {value}
                                                    </span>
                                                </dd>
                                            );
                                        })}
                                    </div>
                                )}
                                {detailButtonGroups.some(
                                    (g) => g.buttons.length > 0
                                ) ? (
                                    <div className="space-y-2 rounded-xl border border-gray-100 px-3 py-2.5">
                                        {detailButtonGroups.map((group) =>
                                            group.buttons.length === 0 ? null : (
                                                <div
                                                    key={group.id}
                                                    className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3"
                                                >
                                                    <dt className="w-16 shrink-0 pt-0.5 text-xs text-gray-500 sm:w-20">
                                                        {group.name?.trim() || "옵션"}
                                                    </dt>
                                                    <dd className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                                                        {group.buttons.map((btn) => {
                                                            const active =
                                                                detail.formData.activeButtonIds.includes(
                                                                    btn.id
                                                                );
                                                            return (
                                                                <Chip
                                                                    key={btn.id}
                                                                    color={
                                                                        active
                                                                            ? "blue-600"
                                                                            : "gray-400"
                                                                    }
                                                                    variant={
                                                                        active
                                                                            ? "filled"
                                                                            : "outline"
                                                                    }
                                                                    size="sm"
                                                                >
                                                                    {btn.label}
                                                                </Chip>
                                                            );
                                                        })}
                                                    </dd>
                                                </div>
                                            )
                                        )}
                                    </div>
                                ) : null}
                                {detailDateFields.length > 0 ? (
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        {detailDateFields.map((field) => {
                                            const raw =
                                                detail.formData.fieldValues[
                                                    field.id
                                                ]?.trim() || "";
                                            const value = raw
                                                ? formatInventoryDateFieldDisplay(
                                                      raw
                                                  )
                                                : "—";
                                            const dday =
                                                isInventoryDateDdayField(field) &&
                                                raw
                                                    ? getInventoryDateDdayInfo(
                                                          raw,
                                                          getInventoryDateDdayWarnDays(
                                                              field
                                                          )
                                                      )
                                                    : null;
                                            const ddayColor =
                                                dday?.status === "expired"
                                                    ? "red-500"
                                                    : dday?.status === "soon"
                                                      ? "orange-500"
                                                      : "green-500";
                                            return (
                                                <dd
                                                    key={field.id}
                                                    className="flex min-w-0 flex-col gap-1 rounded-xl border border-gray-100 px-3 py-2"
                                                >
                                                    <span className="text-xs text-gray-500">
                                                        {field.label}
                                                    </span>
                                                    <span className="truncate font-medium text-gray-900">
                                                        {value}
                                                    </span>
                                                    {dday ? (
                                                        <Chip
                                                            color={ddayColor}
                                                            variant="solid"
                                                            size="sm"
                                                            className="w-fit"
                                                        >
                                                            {dday.label}
                                                        </Chip>
                                                    ) : null}
                                                </dd>
                                            );
                                        })}
                                    </div>
                                ) : null}
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <dt className="text-gray-500">제조사</dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            {detail.formData.manufacturer?.trim() ||
                                                "—"}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-gray-500">모델명</dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            {detail.formData.modelName?.trim() ||
                                                "—"}
                                        </dd>
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <dt className="text-gray-500">총 수량</dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            {detail.totalQuantity} {detail.unit}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-gray-500">최소 수량</dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            {detail.minQuantity}
                                        </dd>
                                    </div>
                                </div>
                                <div>
                                    <dt className="text-gray-500 mb-2">보관 위치</dt>
                                    <dd className="flex flex-col gap-2">
                                        {detail.totalQuantity === 0 ? (
                                            <span className="font-medium text-gray-900">
                                                보유 재고 없음
                                            </span>
                                        ) : (
                                            detail.stocks.filter((stock) => stock.quantity > 0).map((stock) => (
                                                <div
                                                    key={stock.id}
                                                    className="rounded-xl border border-gray-100 px-3 py-2 flex justify-between gap-2"
                                                >
                                                    <span className="text-gray-800">
                                                        {formatInventoryPrimaryLocationLabel(
                                                            stock.locationSite ?? detail.site,
                                                            stock.locationId
                                                                ? stock.locationName
                                                                : null,
                                                            stock.slotCode
                                                        )}
                                                    </span>
                                                    <span className="font-medium text-gray-900 shrink-0">
                                                        {stock.quantity} {detail.unit}
                                                    </span>
                                                </div>
                                            ))
                                        )}
                                    </dd>
                                </div>
                                {detail.note ? (
                                    <div>
                                        <dt className="text-gray-500">비고</dt>
                                        <dd className="mt-1 text-gray-900 whitespace-pre-wrap">
                                            {detail.note}
                                        </dd>
                                    </div>
                                ) : null}
                                <div>
                                    <dt className="text-gray-500">최근 수정일</dt>
                                    <dd className="mt-1 text-gray-900">{detail.updatedAtLabel}</dd>
                                </div>
                            </dl>
                        </div>
                    ) : null}
                </div>

                <div className="border-t border-gray-200 px-4 py-4 sm:px-6 flex flex-wrap gap-2 justify-end">
                    {showForm ? (
                        <>
                            <Button
                                variant="outline"
                                size="lg"
                                disabled={saving}
                                onClick={cancelEdit}
                            >
                                취소
                            </Button>
                            <Button
                                variant="primary"
                                size="lg"
                                loading={saving}
                                onClick={() => void save()}
                            >
                                {isCreate ? "등록" : "저장"}
                            </Button>
                        </>
                    ) : (
                        <>
                            {canDelete && (
                                <Button
                                    variant="outline"
                                    size="lg"
                                    className="text-red-600! border-red-200!"
                                    onClick={() => setDeleteOpen(true)}
                                >
                                    삭제
                                </Button>
                            )}
                            <Button variant="primary" size="lg" onClick={startEdit}>
                                수정
                            </Button>
                        </>
                    )}
                </div>
            </aside>
            </div>

            <ConfirmDialog
                isOpen={deleteOpen}
                onClose={() => {
                    if (deleting) return;
                    setDeleteOpen(false);
                }}
                onConfirm={handleDelete}
                title="삭제 확인"
                message="이 자재를 삭제하시겠습니까? 재고가 남아 있으면 삭제할 수 없습니다."
                confirmText="삭제"
                cancelText="취소"
                confirmVariant="danger"
                isLoading={deleting}
            />
        </>,
        document.body
    );
}
