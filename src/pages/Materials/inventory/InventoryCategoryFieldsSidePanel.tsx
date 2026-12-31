import { useEffect, useRef, useState, type ReactNode } from "react";
import Button from "../../../components/common/Button";
import Input from "../../../components/common/Input";
import Select from "../../../components/common/Select";
import Chip from "../../../components/ui/Chip";
import { IconClose, IconEdit, IconPlus } from "../../../components/icons/Icons";
import { useToast } from "../../../components/ui/ToastProvider";
import { useSidePanelHistory } from "../../../hooks/useSidePanelHistory";
import {
    getInventoryCategoryDepth,
    getInventoryInheritedFormButtonGroups,
    getInventoryInheritedFormFields,
    getInventoryInheritedFormHashtags,
    inventoryInheritedDepthColor,
    INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS,
    isInventoryDateDdayField,
    isInventoryDateFormField,
    isInventoryQuantityFormField,
    getInventoryDateDdayWarnDays,
    removeInventoryCategoryImage,
    resolveInventoryCategoryImage,
    updateInventoryCategoryFormConfig,
    updateInventoryCategoryImage,
    withInventoryDefaultQuantityField,
    type InventoryCategory,
    type InventoryCategoryFormButtonGroup,
    type InventoryCategoryFormButtonSelection,
    type InventoryCategoryFormField,
    type InventoryCategoryFormHashtag,
} from "../../../lib/inventoryApi";
import CategoryAppearanceImageBox from "./CategoryAppearanceImageBox";
import { useSignedInventoryUrl } from "./InventorySignedImage";
import SidePanelBreadcrumb, { type SidePanelCrumb } from "./SidePanelBreadcrumb";

function normalizeHashtagInput(value: string) {
    const trimmed = value.trim().replace(/^#+/, "").trim();
    return trimmed ? `#${trimmed}` : "";
}

/** "가, 나, 다" → ["가", "나", "다"] — 쉼표로 여러 버튼명 일괄 추가 */
function parseButtonLabels(raw: string): string[] {
    return raw
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
}

function cloneButtonGroups(
    groups: InventoryCategoryFormButtonGroup[]
): InventoryCategoryFormButtonGroup[] {
    return groups.map((g) => ({
        ...g,
        buttons: g.buttons.map((b) => ({ ...b })),
    }));
}

function createEmptyButtonGroup(): InventoryCategoryFormButtonGroup {
    return {
        id: crypto.randomUUID(),
        name: "",
        selection: "single",
        buttons: [],
    };
}

/** 단계별로 묶어 [3단] 칩칩칩 형태로 렌더 */
function groupByDepth<T extends { sourceDepth: number }>(
    items: T[]
): { depth: number; items: T[] }[] {
    const map = new Map<number, T[]>();
    for (const item of items) {
        const list = map.get(item.sourceDepth);
        if (list) list.push(item);
        else map.set(item.sourceDepth, [item]);
    }
    return Array.from(map.entries())
        .sort(([a], [b]) => a - b)
        .map(([depth, grouped]) => ({ depth, items: grouped }));
}

function DepthChipRow({
    depth,
    badge,
    children,
    uniform = false,
}: {
    depth?: number;
    /** depth 대신 표시할 배지 문구 (예: 공통) */
    badge?: string;
    children: ReactNode;
    /** true면 가로 3열 균일 배지 */
    uniform?: boolean;
}) {
    const label = badge ?? (depth != null ? `${depth}단` : "");
    return (
        <div className="flex flex-col gap-1">
            <span className="w-fit rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-bold leading-none text-gray-600">
                {label}
            </span>
            <div
                className={
                    uniform
                        ? "grid grid-cols-3 gap-1.5"
                        : "flex flex-wrap gap-1.5"
                }
            >
                {children}
            </div>
        </div>
    );
}

interface InventoryCategoryFieldsSidePanelProps {
    open: boolean;
    category: InventoryCategory | null;
    categories: InventoryCategory[];
    onClose: () => void;
    onSaved: () => void;
    /** false면 조회만 (staff) — 저장·편집 UI 비활성 */
    canEdit?: boolean;
    /** 모바일 헤더 경로 (마지막은 현재 카테고리로 자동 추가) */
    mobileCrumbs?: SidePanelCrumb[];
}

export default function InventoryCategoryFieldsSidePanel({
    open,
    category,
    categories,
    onClose,
    onSaved,
    canEdit = false,
    mobileCrumbs = [],
}: InventoryCategoryFieldsSidePanelProps) {
    useSidePanelHistory(open && !!category, onClose);
    const { showError, showSuccess } = useToast();
    const [fields, setFields] = useState<InventoryCategoryFormField[]>([]);
    const [buttonGroups, setButtonGroups] = useState<InventoryCategoryFormButtonGroup[]>([]);
    const [hashtags, setHashtags] = useState<InventoryCategoryFormHashtag[]>([]);
    const [draftLabel, setDraftLabel] = useState("");
    const [draftUnit, setDraftUnit] = useState("");
    /** 입력란 추가 시 단위를 라벨 앞에 둘지 */
    const [draftUnitFirst, setDraftUnitFirst] = useState(false);
    /** true면 단위 입력 박스 숨김 (단위 없는 입력란) */
    const [draftUnitOff, setDraftUnitOff] = useState(false);
    /** 배지 클릭으로 수정 중인 입력란 id */
    const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
    const [draftDateLabel, setDraftDateLabel] = useState("");
    /** 날짜 추가 시 만료일(D-day) 추적 */
    const [draftDateDday, setDraftDateDday] = useState(false);
    /** D-day 임박 기준 일수 */
    const [draftDateWarnDays, setDraftDateWarnDays] = useState(
        String(INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS)
    );
    /** 배지 클릭으로 수정 중인 날짜 필드 id */
    const [editingDateFieldId, setEditingDateFieldId] = useState<string | null>(
        null
    );
    const [draftButtonLabels, setDraftButtonLabels] = useState<Record<string, string>>({});
    const [draftHashtag, setDraftHashtag] = useState("");
    const [disabledInheritedFieldIds, setDisabledInheritedFieldIds] = useState<
        string[]
    >([]);
    const [disabledInheritedButtonGroupIds, setDisabledInheritedButtonGroupIds] =
        useState<string[]>([]);
    const [disabledInheritedHashtagIds, setDisabledInheritedHashtagIds] = useState<
        string[]
    >([]);
    const [saving, setSaving] = useState(false);
    const controlsDisabled = saving || !canEdit;
    const [loadedForId, setLoadedForId] = useState<string | null>(null);
    /** 입력 폼으로 열린 그룹 id (없으면 카드 표시) */
    const [editingGroupIds, setEditingGroupIds] = useState<string[]>([]);
    /** 수정 시작 시점 스냅샷 — null이면 새로 추가한 미저장 그룹 */
    const buttonGroupSnapshotsRef = useRef<
        Record<string, InventoryCategoryFormButtonGroup | null>
    >({});
    const fieldLabelInputRef = useRef<HTMLInputElement>(null);
    /** 상위(상속) 버튼 그룹 수정 중인 id */
    const [editingInheritedGroupIds, setEditingInheritedGroupIds] = useState<string[]>([]);
    /** 상위 버튼 그룹 수정 초안 (groupId → draft) */
    const [inheritedGroupDrafts, setInheritedGroupDrafts] = useState<
        Record<string, InventoryCategoryFormButtonGroup>
    >({});

    const inheritedFields = category
        ? getInventoryInheritedFormFields(categories, category.id)
        : [];
    const inheritedButtonGroups = category
        ? getInventoryInheritedFormButtonGroups(categories, category.id)
        : [];
    const inheritedHashtags = category
        ? getInventoryInheritedFormHashtags(categories, category.id)
        : [];
    const disabledFieldSet = new Set(disabledInheritedFieldIds);
    const disabledGroupSet = new Set(disabledInheritedButtonGroupIds);
    const disabledHashtagSet = new Set(disabledInheritedHashtagIds);
    const ownDepth = category
        ? getInventoryCategoryDepth(categories, category.id)
        : 0;
    const ownDepthColor = inventoryInheritedDepthColor(ownDepth);
    const appearanceImage = category
        ? resolveInventoryCategoryImage(categories, category.id)
        : {
              url: null,
              inherited: false,
              sourceCategoryId: null,
              sourceCategoryName: null,
          };
    // 재고 현황은 카테고리를 사진 주소 없이 받는다 → 이 칸에서 저장 경로로 받아 온다
    const appearanceImagePath = appearanceImage.sourceCategoryId
        ? categories.find((row) => row.id === appearanceImage.sourceCategoryId)?.imagePath ?? null
        : null;
    const appearanceSigned = useSignedInventoryUrl(appearanceImage.url, appearanceImagePath);

    if (open && category && loadedForId !== category.id) {
        setLoadedForId(category.id);
        const nextDisabledFields = [...category.disabledInheritedFieldIds];
        const nextDisabledFieldSet = new Set(nextDisabledFields);
        const qtyOn = getInventoryInheritedFormFields(categories, category.id).some(
            (f) => isInventoryQuantityFormField(f) && !nextDisabledFieldSet.has(f.id)
        );
        // 상위에 수량(on) 있으면 기본 수량 중복 추가 안 함
        setFields(
            qtyOn
                ? category.formFields.map((f) => ({ ...f }))
                : withInventoryDefaultQuantityField(category.formFields)
        );
        setButtonGroups(cloneButtonGroups(category.formButtonGroups));
        setEditingGroupIds([]);
        setEditingInheritedGroupIds([]);
        setInheritedGroupDrafts({});
        buttonGroupSnapshotsRef.current = {};
        setHashtags(category.formHashtags.map((h) => ({ ...h })));
        setDisabledInheritedFieldIds(nextDisabledFields);
        setDisabledInheritedButtonGroupIds([
            ...category.disabledInheritedButtonGroupIds,
        ]);
        setDisabledInheritedHashtagIds([...category.disabledInheritedHashtagIds]);
        setDraftLabel("");
        setDraftUnit("");
        setDraftUnitFirst(false);
        setDraftUnitOff(false);
        setEditingFieldId(null);
        setDraftDateLabel("");
        setDraftDateDday(false);
        setDraftDateWarnDays(String(INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS));
        setEditingDateFieldId(null);
        setDraftButtonLabels({});
        setDraftHashtag("");
    }
    if (!open && loadedForId != null) {
        setLoadedForId(null);
    }

    const toggleInheritedField = (fieldId: string) => {
        setDisabledInheritedFieldIds((current) =>
            current.includes(fieldId)
                ? current.filter((id) => id !== fieldId)
                : [...current, fieldId]
        );
    };

    const toggleInheritedButtonGroup = (groupId: string) => {
        setDisabledInheritedButtonGroupIds((current) =>
            current.includes(groupId)
                ? current.filter((id) => id !== groupId)
                : [...current, groupId]
        );
    };

    const toggleInheritedHashtag = (tagId: string) => {
        setDisabledInheritedHashtagIds((current) =>
            current.includes(tagId)
                ? current.filter((id) => id !== tagId)
                : [...current, tagId]
        );
    };

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !saving) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, saving, onClose]);

    const formatFieldChipLabel = (field: InventoryCategoryFormField) => {
        if (isInventoryDateFormField(field)) {
            if (!isInventoryDateDdayField(field)) return field.label;
            const warn = getInventoryDateDdayWarnDays(field);
            return `${field.label} · D-day · ${warn}일`;
        }
        if (!field.unit) return field.label;
        return field.unitFirst
            ? `${field.unit} · ${field.label}`
            : `${field.label} · ${field.unit}`;
    };

    const buildDateFieldPayload = (
        id: string,
        label: string
    ): InventoryCategoryFormField => {
        const warnParsed = Number(draftDateWarnDays.trim());
        const warnDays =
            Number.isFinite(warnParsed) && warnParsed >= 0
                ? Math.floor(warnParsed)
                : INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS;
        return {
            id,
            label,
            unit: "",
            kind: "date",
            ...(draftDateDday
                ? {
                      dday: true as const,
                      ddayWarnDays: warnDays,
                  }
                : {}),
        };
    };

    const textInheritedFields = inheritedFields.filter(
        (f) => !isInventoryDateFormField(f)
    );
    const dateInheritedFields = inheritedFields.filter(isInventoryDateFormField);
    const textFields = fields.filter((f) => !isInventoryDateFormField(f));
    const dateFields = fields.filter(isInventoryDateFormField);
    /** 수량·EA는 단수와 무관하게 최상위 "공통"으로 표시 */
    const quantityInheritedFields = textInheritedFields.filter(
        isInventoryQuantityFormField
    );
    const nonQuantityInheritedFields = textInheritedFields.filter(
        (f) => !isInventoryQuantityFormField(f)
    );
    const quantityOwnFields = textFields.filter(isInventoryQuantityFormField);
    const nonQuantityOwnFields = textFields.filter(
        (f) => !isInventoryQuantityFormField(f)
    );

    const clearFieldDraft = () => {
        setEditingFieldId(null);
        setDraftLabel("");
        setDraftUnit("");
        setDraftUnitFirst(false);
        setDraftUnitOff(false);
    };

    const clearDateDraft = () => {
        setEditingDateFieldId(null);
        setDraftDateLabel("");
        setDraftDateDday(false);
        setDraftDateWarnDays(String(INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS));
    };

    const startEditField = (field: InventoryCategoryFormField) => {
        if (isInventoryDateFormField(field)) return;
        clearDateDraft();
        setEditingFieldId(field.id);
        setDraftLabel(field.label);
        const noUnit = !field.unit.trim();
        setDraftUnitOff(noUnit);
        setDraftUnit(field.unit);
        setDraftUnitFirst(!noUnit && !!field.unitFirst);
    };

    const startEditDateField = (field: InventoryCategoryFormField) => {
        if (!isInventoryDateFormField(field)) return;
        clearFieldDraft();
        setEditingDateFieldId(field.id);
        setDraftDateLabel(field.label);
        setDraftDateDday(isInventoryDateDdayField(field));
        setDraftDateWarnDays(String(getInventoryDateDdayWarnDays(field)));
    };

    const focusFieldLabelInput = () => {
        requestAnimationFrame(() => {
            fieldLabelInputRef.current?.focus();
        });
    };

    const addOrUpdateField = () => {
        const label = draftLabel.trim();
        const unit = draftUnitOff ? "" : draftUnit.trim();
        if (!label) {
            showError("라벨을 입력해 주세요.");
            return;
        }
        if (editingFieldId) {
            setFields((current) =>
                current.map((field) => {
                    if (field.id !== editingFieldId) return field;
                    if (isInventoryDateFormField(field)) return field;
                    const next: InventoryCategoryFormField = {
                        id: field.id,
                        label,
                        unit,
                    };
                    if (!draftUnitOff && draftUnitFirst) next.unitFirst = true;
                    return next;
                })
            );
            clearFieldDraft();
            focusFieldLabelInput();
            return;
        }
        setFields((current) => [
            ...current,
            {
                id: crypto.randomUUID(),
                label,
                unit,
                ...(!draftUnitOff && draftUnitFirst ? { unitFirst: true } : {}),
            },
        ]);
        clearFieldDraft();
        focusFieldLabelInput();
    };

    const addOrUpdateDateField = () => {
        const label = draftDateLabel.trim();
        if (!label) {
            showError("날짜 라벨을 입력해 주세요.");
            return;
        }
        if (draftDateDday) {
            const warnParsed = Number(draftDateWarnDays.trim());
            if (
                !Number.isFinite(warnParsed) ||
                warnParsed < 0 ||
                !Number.isInteger(warnParsed)
            ) {
                showError("임박 기준 일수를 0 이상의 정수로 입력해 주세요.");
                return;
            }
        }
        if (editingDateFieldId) {
            setFields((current) =>
                current.map((field) => {
                    if (field.id !== editingDateFieldId) return field;
                    return buildDateFieldPayload(field.id, label);
                })
            );
            clearDateDraft();
            return;
        }
        setFields((current) => [
            ...current,
            buildDateFieldPayload(crypto.randomUUID(), label),
        ]);
        clearDateDraft();
    };

    const addButtonGroup = () => {
        const next = createEmptyButtonGroup();
        buttonGroupSnapshotsRef.current[next.id] = null;
        setButtonGroups((current) => [...current, next]);
        setEditingGroupIds((current) => [...current, next.id]);
    };

    const updateButtonGroup = (
        groupId: string,
        partial: Partial<Pick<InventoryCategoryFormButtonGroup, "name" | "selection">>
    ) => {
        setButtonGroups((current) =>
            current.map((g) => (g.id === groupId ? { ...g, ...partial } : g))
        );
    };

    const removeButtonGroup = (groupId: string) => {
        delete buttonGroupSnapshotsRef.current[groupId];
        setButtonGroups((current) => current.filter((g) => g.id !== groupId));
        setEditingGroupIds((current) => current.filter((id) => id !== groupId));
        setDraftButtonLabels((current) => {
            const next = { ...current };
            delete next[groupId];
            return next;
        });
    };

    const addButtonToGroup = (groupId: string) => {
        const labels = parseButtonLabels(draftButtonLabels[groupId] ?? "");
        if (labels.length === 0) {
            showError("버튼명을 입력해 주세요.");
            return;
        }
        setButtonGroups((current) =>
            current.map((g) =>
                g.id === groupId
                    ? {
                          ...g,
                          buttons: [
                              ...g.buttons,
                              ...labels.map((label) => ({
                                  id: crypto.randomUUID(),
                                  label,
                              })),
                          ],
                      }
                    : g
            )
        );
        setDraftButtonLabels((current) => ({ ...current, [groupId]: "" }));
    };

    const commitButtonGroup = (groupId: string) => {
        const group = buttonGroups.find((g) => g.id === groupId);
        if (!group) return;
        const pendingLabels = parseButtonLabels(draftButtonLabels[groupId] ?? "");
        const nextButtons =
            pendingLabels.length > 0
                ? [
                      ...group.buttons,
                      ...pendingLabels.map((label) => ({
                          id: crypto.randomUUID(),
                          label,
                      })),
                  ]
                : group.buttons;
        if (!group.name.trim()) {
            showError("그룹명을 입력해 주세요.");
            return;
        }
        if (nextButtons.length === 0) {
            showError("버튼을 하나 이상 추가해 주세요.");
            return;
        }
        setButtonGroups((current) =>
            current.map((g) =>
                g.id === groupId ? { ...g, buttons: nextButtons } : g
            )
        );
        setDraftButtonLabels((current) => ({ ...current, [groupId]: "" }));
        setEditingGroupIds((current) => current.filter((id) => id !== groupId));
        delete buttonGroupSnapshotsRef.current[groupId];
    };

    const startEditButtonGroup = (groupId: string) => {
        const group = buttonGroups.find((g) => g.id === groupId);
        if (group && !(groupId in buttonGroupSnapshotsRef.current)) {
            buttonGroupSnapshotsRef.current[groupId] = cloneButtonGroups([group])[0];
        }
        setEditingGroupIds((current) =>
            current.includes(groupId) ? current : [...current, groupId]
        );
    };

    const cancelEditButtonGroup = (groupId: string) => {
        const snapshot = buttonGroupSnapshotsRef.current[groupId];
        delete buttonGroupSnapshotsRef.current[groupId];
        setDraftButtonLabels((current) => {
            const next = { ...current };
            delete next[groupId];
            return next;
        });
        setEditingGroupIds((current) => current.filter((id) => id !== groupId));
        if (snapshot == null) {
            // 새로 추가 후 저장 전 → 그룹 자체 제거
            setButtonGroups((current) => current.filter((g) => g.id !== groupId));
            return;
        }
        setButtonGroups((current) =>
            current.map((g) => (g.id === groupId ? cloneButtonGroups([snapshot])[0] : g))
        );
    };

    const cancelEditInheritedButtonGroup = (groupId: string) => {
        setEditingInheritedGroupIds((current) => current.filter((id) => id !== groupId));
        setInheritedGroupDrafts((current) => {
            const { [groupId]: _, ...rest } = current;
            return rest;
        });
        setDraftButtonLabels((current) => {
            const { [groupId]: _, ...rest } = current;
            return rest;
        });
    };

    const startEditInheritedButtonGroup = (
        group: (typeof inheritedButtonGroups)[number]
    ) => {
        setInheritedGroupDrafts((current) => ({
            ...current,
            [group.id]: {
                id: group.id,
                name: group.name,
                selection: group.selection,
                buttons: group.buttons.map((b) => ({ ...b })),
            },
        }));
        setEditingInheritedGroupIds((current) =>
            current.includes(group.id) ? current : [...current, group.id]
        );
        setDraftButtonLabels((current) => ({ ...current, [group.id]: "" }));
    };

    const updateInheritedGroupDraft = (
        groupId: string,
        patch: Partial<InventoryCategoryFormButtonGroup>
    ) => {
        setInheritedGroupDrafts((current) => {
            const base = current[groupId];
            if (!base) return current;
            return { ...current, [groupId]: { ...base, ...patch } };
        });
    };

    const addButtonToInheritedGroupDraft = (groupId: string) => {
        const labels = parseButtonLabels(draftButtonLabels[groupId] ?? "");
        if (labels.length === 0) {
            showError("버튼명을 입력해 주세요.");
            return;
        }
        updateInheritedGroupDraft(groupId, {
            buttons: [
                ...(inheritedGroupDrafts[groupId]?.buttons ?? []),
                ...labels.map((label) => ({
                    id: crypto.randomUUID(),
                    label,
                })),
            ],
        });
        setDraftButtonLabels((current) => ({ ...current, [groupId]: "" }));
    };

    const removeButtonFromInheritedGroupDraft = (groupId: string, buttonId: string) => {
        const draft = inheritedGroupDrafts[groupId];
        if (!draft) return;
        updateInheritedGroupDraft(groupId, {
            buttons: draft.buttons.filter((b) => b.id !== buttonId),
        });
    };

    const saveSourceCategoryButtonGroups = async (
        sourceCategoryId: string,
        nextGroups: InventoryCategoryFormButtonGroup[]
    ) => {
        const source = categories.find((row) => row.id === sourceCategoryId);
        if (!source) throw new Error("상위 카테고리를 찾을 수 없습니다.");
        await updateInventoryCategoryFormConfig(sourceCategoryId, {
            formFields: source.formFields,
            formButtonGroups: nextGroups,
            formHashtags: source.formHashtags,
            disabledInheritedFieldIds: source.disabledInheritedFieldIds,
            disabledInheritedButtonGroupIds: source.disabledInheritedButtonGroupIds,
            disabledInheritedHashtagIds: source.disabledInheritedHashtagIds,
        });
    };

    const commitInheritedButtonGroup = async (groupId: string) => {
        const sourceMeta = inheritedButtonGroups.find((g) => g.id === groupId);
        const draft = inheritedGroupDrafts[groupId];
        if (!sourceMeta || !draft) return;
        const pendingLabels = parseButtonLabels(draftButtonLabels[groupId] ?? "");
        const nextDraft: InventoryCategoryFormButtonGroup = {
            ...draft,
            buttons:
                pendingLabels.length > 0
                    ? [
                          ...draft.buttons,
                          ...pendingLabels.map((label) => ({
                              id: crypto.randomUUID(),
                              label,
                          })),
                      ]
                    : draft.buttons,
        };
        setSaving(true);
        try {
            const source = categories.find((row) => row.id === sourceMeta.sourceCategoryId);
            if (!source) throw new Error("상위 카테고리를 찾을 수 없습니다.");
            const nextGroups = source.formButtonGroups.map((g) =>
                g.id === groupId ? nextDraft : g
            );
            await saveSourceCategoryButtonGroups(sourceMeta.sourceCategoryId, nextGroups);
            showSuccess("버튼 그룹이 수정되었습니다.");
            setEditingInheritedGroupIds((current) => current.filter((id) => id !== groupId));
            setInheritedGroupDrafts((current) => {
                const { [groupId]: _, ...rest } = current;
                return rest;
            });
            setDraftButtonLabels((current) => {
                const { [groupId]: _, ...rest } = current;
                return rest;
            });
            onSaved();
        } catch (error) {
            showError(error instanceof Error ? error.message : "수정에 실패했습니다.");
        } finally {
            setSaving(false);
        }
    };

    const deleteInheritedButtonGroup = async (groupId: string) => {
        const sourceMeta = inheritedButtonGroups.find((g) => g.id === groupId);
        if (!sourceMeta) return;
        setSaving(true);
        try {
            const source = categories.find((row) => row.id === sourceMeta.sourceCategoryId);
            if (!source) throw new Error("상위 카테고리를 찾을 수 없습니다.");
            const nextGroups = source.formButtonGroups.filter((g) => g.id !== groupId);
            await saveSourceCategoryButtonGroups(sourceMeta.sourceCategoryId, nextGroups);
            showSuccess("버튼 그룹이 삭제되었습니다.");
            setEditingInheritedGroupIds((current) => current.filter((id) => id !== groupId));
            setInheritedGroupDrafts((current) => {
                const { [groupId]: _, ...rest } = current;
                return rest;
            });
            onSaved();
        } catch (error) {
            showError(error instanceof Error ? error.message : "삭제에 실패했습니다.");
        } finally {
            setSaving(false);
        }
    };

    const ownGroupCardClass =
        ownDepth <= 4
            ? "bg-orange-500 text-white"
            : ownDepth === 5
              ? "bg-purple-500 text-white"
              : "bg-green-700 text-white";

    const removeButtonFromGroup = (groupId: string, buttonId: string) => {
        setButtonGroups((current) =>
            current.map((g) =>
                g.id === groupId
                    ? { ...g, buttons: g.buttons.filter((b) => b.id !== buttonId) }
                    : g
            )
        );
    };

    const addHashtagAsChip = () => {
        const label = normalizeHashtagInput(draftHashtag);
        if (!label) {
            showError("해시태그를 입력해 주세요.");
            return;
        }
        if (hashtags.some((h) => h.label === label)) {
            showError("이미 추가된 해시태그입니다.");
            return;
        }
        setHashtags((current) => [
            ...current,
            {
                id: crypto.randomUUID(),
                label,
            },
        ]);
        setDraftHashtag("");
    };

    const removeField = (id: string) => {
        setFields((current) => current.filter((f) => f.id !== id));
        if (editingFieldId === id) clearFieldDraft();
        if (editingDateFieldId === id) clearDateDraft();
    };

    const removeHashtag = (id: string) => {
        setHashtags((current) => current.filter((h) => h.id !== id));
    };

    const handleSave = async () => {
        if (!canEdit) {
            showError("카테고리 설정은 관리자만 저장할 수 있습니다.");
            return;
        }
        if (!category) return;
        const draftLabelTrimmed = draftLabel.trim();
        const draftUnitTrimmed = draftUnitOff ? "" : draftUnit.trim();
        const draftDateLabelTrimmed = draftDateLabel.trim();
        // 수정 중이면 패널 저장 시 초안을 해당 필드에 반영
        let fieldsForSave = fields;
        if (editingFieldId && draftLabelTrimmed) {
            fieldsForSave = fieldsForSave.map((field) => {
                if (field.id !== editingFieldId) return field;
                if (isInventoryDateFormField(field)) return field;
                const next: InventoryCategoryFormField = {
                    id: field.id,
                    label: draftLabelTrimmed,
                    unit: draftUnitTrimmed,
                };
                if (!draftUnitOff && draftUnitFirst) next.unitFirst = true;
                return next;
            });
        }
        if (editingDateFieldId && draftDateLabelTrimmed) {
            fieldsForSave = fieldsForSave.map((field) => {
                if (field.id !== editingDateFieldId) return field;
                return buildDateFieldPayload(field.id, draftDateLabelTrimmed);
            });
        }
        const pendingFields: InventoryCategoryFormField[] = [];
        if (!editingFieldId && draftLabelTrimmed.length > 0) {
            pendingFields.push({
                id: crypto.randomUUID(),
                label: draftLabelTrimmed,
                unit: draftUnitTrimmed,
                ...(!draftUnitOff && draftUnitFirst
                    ? { unitFirst: true as const }
                    : {}),
            });
        }
        if (!editingDateFieldId && draftDateLabelTrimmed.length > 0) {
            pendingFields.push(
                buildDateFieldPayload(crypto.randomUUID(), draftDateLabelTrimmed)
            );
        }

        const groupsToSave = buttonGroups.map((group) => {
            const pendingLabels = parseButtonLabels(draftButtonLabels[group.id] ?? "");
            const pendingButtons = pendingLabels.map((label) => ({
                id: crypto.randomUUID(),
                label,
            }));
            return {
                ...group,
                buttons: [...group.buttons, ...pendingButtons],
            };
        });

        const pendingHashtag = normalizeHashtagInput(draftHashtag);
        const pendingHashtags =
            pendingHashtag.length > 1
                ? [
                      {
                          id: crypto.randomUUID(),
                          label: pendingHashtag,
                      },
                  ]
                : [];
        setSaving(true);
        try {
            await updateInventoryCategoryFormConfig(category.id, {
                formFields: [...fieldsForSave, ...pendingFields],
                formButtonGroups: groupsToSave,
                formHashtags: [...hashtags, ...pendingHashtags],
                disabledInheritedFieldIds,
                disabledInheritedButtonGroupIds,
                disabledInheritedHashtagIds,
            });
            showSuccess("입력 항목 설정이 저장되었습니다.");
            if (
                (editingFieldId && draftLabelTrimmed) ||
                (editingDateFieldId && draftDateLabelTrimmed)
            ) {
                setFields(fieldsForSave);
            }
            clearFieldDraft();
            clearDateDraft();
            setDraftButtonLabels({});
            setDraftHashtag("");
            onSaved();
        } catch (error) {
            showError(
                error instanceof Error ? error.message : "저장에 실패했습니다."
            );
        } finally {
            setSaving(false);
        }
    };

    if (!open || !category) return null;

    return (
        <aside
            className="h-full w-[calc(100vw-3.5rem)] md:w-[360px] md:max-w-[360px] shrink-0 border-r border-gray-200 bg-white flex flex-col animate-[fadeSlideIn_280ms_ease-out] max-md:border-r-0"
            aria-hidden={false}
        >
            <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-4">
                <div className="min-w-0 flex-1">
                    <SidePanelBreadcrumb
                        className="md:hidden"
                        items={[
                            ...mobileCrumbs,
                            { label: category?.name ?? "카테고리" },
                        ]}
                    />
                    <h3 className="hidden min-w-0 truncate text-lg font-semibold text-gray-900 md:block">
                        {category?.name ?? "카테고리"}
                    </h3>
                </div>
                <button
                    type="button"
                    className="p-2 rounded-lg hover:bg-gray-100 text-gray-500 shrink-0"
                    onClick={onClose}
                    aria-label="닫기"
                >
                    <IconClose className="w-5 h-5" />
                </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-5">
                {/* 생김새 사진 */}
                <CategoryAppearanceImageBox
                    imageUrl={appearanceSigned.url}
                    imageLoading={appearanceSigned.loading}
                    alt={`${category?.name ?? "카테고리"} 생김새`}
                    subtitle={
                        appearanceImage.inherited && appearanceImage.sourceCategoryName
                            ? `${appearanceImage.sourceCategoryName}에서 상속`
                            : undefined
                    }
                    canEdit={canEdit}
                    disabled={saving}
                    boxClassName="aspect-[4/3]"
                    onUpload={async (file) => {
                        if (!canEdit || !category) return;
                        await updateInventoryCategoryImage(category.id, file);
                        onSaved();
                    }}
                    onRemove={
                        canEdit && category?.imagePath
                            ? async () => {
                                  await removeInventoryCategoryImage(category.id);
                                  onSaved();
                              }
                            : undefined
                    }
                />

                <div className="border-t border-gray-200" aria-hidden />

                {/* 입력란(라벨·단위) */}
                <section className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-gray-900">입력란</p>
                        <div className="flex shrink-0 items-center gap-1">
                            <Button
                                type="button"
                                variant={draftUnitOff ? "primary" : "ghost"}
                                size="sm"
                                disabled={controlsDisabled}
                                onClick={() => {
                                    setDraftUnitOff((v) => {
                                        if (!v) setDraftUnitFirst(false);
                                        return !v;
                                    });
                                }}
                                title="단위 입력란 끄기"
                            >
                                단위 없음
                            </Button>
                            {!draftUnitOff ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled={controlsDisabled}
                                    onClick={() =>
                                        setDraftUnitFirst((v) => !v)
                                    }
                                    title="라벨과 단위 입력 위치 바꾸기"
                                >
                                    {draftUnitFirst
                                        ? "단위 ↔ 라벨"
                                        : "라벨 ↔ 단위"}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                    {draftUnitOff ? (
                        <Input
                            label="라벨"
                            value={draftLabel}
                            onChange={setDraftLabel}
                            placeholder="예: 시리얼번호"
                            disabled={controlsDisabled}
                            inputRef={fieldLabelInputRef}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    addOrUpdateField();
                                }
                            }}
                        />
                    ) : (
                        <div
                            className={`grid gap-2 ${
                                draftUnitFirst
                                    ? "grid-cols-[minmax(5.5rem,7rem)_1fr]"
                                    : "grid-cols-[1fr_minmax(5.5rem,7rem)]"
                            }`}
                        >
                            {draftUnitFirst ? (
                                <>
                                    <Input
                                        label="단위"
                                        value={draftUnit}
                                        onChange={setDraftUnit}
                                        placeholder="예: M"
                                        disabled={controlsDisabled}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                addOrUpdateField();
                                            }
                                        }}
                                    />
                                    <Input
                                        label="라벨"
                                        value={draftLabel}
                                        onChange={setDraftLabel}
                                        placeholder="예: 나사규격"
                                        disabled={controlsDisabled}
                                        inputRef={fieldLabelInputRef}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                addOrUpdateField();
                                            }
                                        }}
                                    />
                                </>
                            ) : (
                                <>
                                    <Input
                                        label="라벨"
                                        value={draftLabel}
                                        onChange={setDraftLabel}
                                        placeholder="예: 토크"
                                        disabled={controlsDisabled}
                                        inputRef={fieldLabelInputRef}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                addOrUpdateField();
                                            }
                                        }}
                                    />
                                    <Input
                                        label="단위"
                                        value={draftUnit}
                                        onChange={setDraftUnit}
                                        placeholder="예: Nm"
                                        disabled={controlsDisabled}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                addOrUpdateField();
                                            }
                                        }}
                                    />
                                </>
                            )}
                        </div>
                    )}
                    <div className="flex gap-2">
                        {editingFieldId ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="md"
                                disabled={controlsDisabled}
                                onClick={clearFieldDraft}
                                className="shrink-0"
                            >
                                취소
                            </Button>
                        ) : null}
                        <Button
                            type="button"
                            variant={editingFieldId ? "primary" : "outline"}
                            size="md"
                            disabled={controlsDisabled}
                            icon={
                                editingFieldId ? undefined : <IconPlus className="w-4 h-4" />
                            }
                            onClick={addOrUpdateField}
                            className="min-w-0 flex-1"
                        >
                            {editingFieldId ? "수정 저장" : "추가"}
                        </Button>
                    </div>
                    {(quantityInheritedFields.length > 0 ||
                        quantityOwnFields.length > 0 ||
                        nonQuantityInheritedFields.length > 0 ||
                        nonQuantityOwnFields.length > 0) && (
                        <div className="flex flex-col gap-1.5">
                            {(quantityInheritedFields.length > 0 ||
                                quantityOwnFields.length > 0) && (
                                <DepthChipRow badge="공통" uniform>
                                    {quantityInheritedFields.map((field) => {
                                        const on = !disabledFieldSet.has(field.id);
                                        return (
                                            <Chip
                                                key={`inherited-qty-${field.id}`}
                                                color={on ? "blue-500" : "gray-400"}
                                                variant={on ? "filled" : "outline"}
                                                size="md"
                                                className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 ${
                                                    on
                                                        ? "hover:brightness-110 hover:shadow-sm hover:ring-2 hover:ring-black/10"
                                                        : "hover:border-gray-500 hover:bg-gray-50 hover:text-gray-700"
                                                } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                onClick={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () =>
                                                              toggleInheritedField(
                                                                  field.id
                                                              )
                                                }
                                            >
                                                <span className="min-w-0 truncate">
                                                    {formatFieldChipLabel(field)}
                                                </span>
                                            </Chip>
                                        );
                                    })}
                                    {quantityOwnFields.map((field) => {
                                        const isEditing = editingFieldId === field.id;
                                        return (
                                            <Chip
                                                key={field.id}
                                                color="blue-500"
                                                variant="filled"
                                                size="md"
                                                className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 hover:brightness-110 hover:shadow-sm hover:ring-2 hover:ring-black/15 ${
                                                    isEditing
                                                        ? "ring-2 ring-gray-900 ring-offset-1"
                                                        : ""
                                                } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                onClick={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () => startEditField(field)
                                                }
                                                onRemove={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () => removeField(field.id)
                                                }
                                            >
                                                <span className="min-w-0 truncate">
                                                    {formatFieldChipLabel(field)}
                                                </span>
                                            </Chip>
                                        );
                                    })}
                                </DepthChipRow>
                            )}
                            {groupByDepth(nonQuantityInheritedFields).map(
                                ({ depth, items: depthFields }) => (
                                    <DepthChipRow
                                        key={`fields-${depth}`}
                                        depth={depth}
                                        uniform
                                    >
                                        {depthFields.map((field) => {
                                            const on = !disabledFieldSet.has(field.id);
                                            const depthColor =
                                                inventoryInheritedDepthColor(
                                                    field.sourceDepth
                                                );
                                            return (
                                                <Chip
                                                    key={`inherited-${field.id}`}
                                                    color={on ? depthColor : "gray-400"}
                                                    variant={on ? "filled" : "outline"}
                                                    size="md"
                                                    className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 ${
                                                        on
                                                            ? "hover:brightness-110 hover:shadow-sm hover:ring-2 hover:ring-black/10"
                                                            : "hover:border-gray-500 hover:bg-gray-50 hover:text-gray-700"
                                                    } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                    onClick={
                                                        controlsDisabled
                                                            ? undefined
                                                            : () =>
                                                                  toggleInheritedField(
                                                                      field.id
                                                                  )
                                                    }
                                                >
                                                    <span className="min-w-0 truncate">
                                                        {formatFieldChipLabel(field)}
                                                    </span>
                                                </Chip>
                                            );
                                        })}
                                    </DepthChipRow>
                                )
                            )}
                            {nonQuantityOwnFields.length > 0 && (
                                <DepthChipRow depth={ownDepth} uniform>
                                    {nonQuantityOwnFields.map((field) => {
                                        const isEditing = editingFieldId === field.id;
                                        return (
                                            <Chip
                                                key={field.id}
                                                color={ownDepthColor}
                                                variant="filled"
                                                size="md"
                                                className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 hover:brightness-110 hover:shadow-sm hover:ring-2 hover:ring-black/15 ${
                                                    isEditing
                                                        ? "ring-2 ring-gray-900 ring-offset-1"
                                                        : ""
                                                } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                onClick={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () => startEditField(field)
                                                }
                                                onRemove={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () => removeField(field.id)
                                                }
                                            >
                                                <span className="min-w-0 truncate">
                                                    {formatFieldChipLabel(field)}
                                                </span>
                                            </Chip>
                                        );
                                    })}
                                </DepthChipRow>
                            )}
                        </div>
                    )}
                </section>

                <div className="border-t border-gray-200" aria-hidden />

                {/* 버튼 그룹 */}
                <section className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-gray-900">버튼 그룹</p>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={controlsDisabled}
                            icon={<IconPlus className="w-4 h-4" />}
                            onClick={addButtonGroup}
                        >
                            그룹 추가
                        </Button>
                    </div>

                    {inheritedButtonGroups.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                            {inheritedButtonGroups.map((group) => {
                                const on = !disabledGroupSet.has(group.id);
                                const depthColor = inventoryInheritedDepthColor(
                                    group.sourceDepth
                                );
                                const onBoxClass =
                                    group.sourceDepth <= 4
                                        ? "bg-orange-500 text-white"
                                        : group.sourceDepth === 5
                                          ? "bg-purple-500 text-white"
                                          : "bg-green-700 text-white";
                                const isEditing = editingInheritedGroupIds.includes(
                                    group.id
                                );
                                const draft = inheritedGroupDrafts[group.id];

                                if (isEditing && draft) {
                                    return (
                                        <div
                                            key={`inherited-group-${group.id}`}
                                            className="rounded-xl bg-gray-50 p-3 flex flex-col gap-3"
                                        >
                                            <div className="flex flex-col gap-2 w-full">
                                                <div className="flex items-center justify-between gap-2">
                                                    <label className="text-sm font-medium text-gray-700">
                                                        그룹명
                                                        <span className="ml-1.5 text-xs font-normal text-gray-400">
                                                            {group.sourceDepth}단계 ·{" "}
                                                            {group.sourceName}
                                                        </span>
                                                    </label>
                                                    <button
                                                        type="button"
                                                        disabled={controlsDisabled}
                                                        className="p-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-200/80 disabled:opacity-50"
                                                        onClick={() =>
                                                            cancelEditInheritedButtonGroup(
                                                                group.id
                                                            )
                                                        }
                                                        aria-label="수정 취소"
                                                    >
                                                        <IconClose className="w-4 h-4" />
                                                    </button>
                                                </div>
                                                <Input
                                                    value={draft.name}
                                                    onChange={(name) =>
                                                        updateInheritedGroupDraft(group.id, {
                                                            name,
                                                        })
                                                    }
                                                    placeholder="예: 상태, 검교정"
                                                    disabled={controlsDisabled}
                                                />
                                            </div>
                                            <Select
                                                label="선택 방식"
                                                value={draft.selection}
                                                onChange={(value) =>
                                                    updateInheritedGroupDraft(group.id, {
                                                        selection:
                                                            value as InventoryCategoryFormButtonSelection,
                                                    })
                                                }
                                                options={[
                                                    {
                                                        value: "single",
                                                        label: "한 개만 선택",
                                                    },
                                                    {
                                                        value: "multiple",
                                                        label: "중복 선택",
                                                    },
                                                ]}
                                                fullWidth
                                                disabled={controlsDisabled}
                                            />
                                            <Input
                                                label="버튼명"
                                                value={draftButtonLabels[group.id] ?? ""}
                                                onChange={(v) =>
                                                    setDraftButtonLabels((current) => ({
                                                        ...current,
                                                        [group.id]: v,
                                                    }))
                                                }
                                                placeholder='예: 3/8", 1/2", 3/4"'
                                                disabled={controlsDisabled}
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter") {
                                                        e.preventDefault();
                                                        addButtonToInheritedGroupDraft(
                                                            group.id
                                                        );
                                                    }
                                                }}
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="md"
                                                disabled={controlsDisabled}
                                                icon={<IconPlus className="w-4 h-4" />}
                                                onClick={() =>
                                                    addButtonToInheritedGroupDraft(group.id)
                                                }
                                                className="w-full"
                                            >
                                                버튼 추가
                                            </Button>
                                            {draft.buttons.length > 0 && (
                                                <div className="flex flex-wrap gap-1.5">
                                                    {draft.buttons.map((button) => (
                                                        <Chip
                                                            key={button.id}
                                                            color="gray-500"
                                                            variant="outline"
                                                            size="md"
                                                            onRemove={
                                                                controlsDisabled ? undefined
                                                                    : () =>
                                                                          removeButtonFromInheritedGroupDraft(
                                                                              group.id,
                                                                              button.id
                                                                          )
                                                            }
                                                        >
                                                            {button.label}
                                                        </Chip>
                                                    ))}
                                                </div>
                                            )}
                                            <Button
                                                type="button"
                                                variant="primary"
                                                size="md"
                                                disabled={controlsDisabled}
                                                onClick={() =>
                                                    void commitInheritedButtonGroup(group.id)
                                                }
                                                className="w-full"
                                            >
                                                저장
                                            </Button>
                                        </div>
                                    );
                                }

                                return (
                                    <div
                                        key={`inherited-group-${group.id}`}
                                        className={`rounded-xl p-3 flex flex-col gap-2 transition-all duration-150 ${
                                            on
                                                ? `${onBoxClass} shadow-sm`
                                                : "bg-gray-50 text-gray-500"
                                        }`}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <button
                                                type="button"
                                                disabled={controlsDisabled}
                                                onClick={() =>
                                                    toggleInheritedButtonGroup(group.id)
                                                }
                                                className="min-w-0 flex-1 text-left disabled:opacity-60"
                                            >
                                                <p className="text-sm font-medium">
                                                    {group.name || "그룹"}
                                                    <span
                                                        className={`ml-1.5 text-xs font-normal ${
                                                            on
                                                                ? "text-white/70"
                                                                : "text-gray-400"
                                                        }`}
                                                    >
                                                        {group.sourceDepth}단계 ·{" "}
                                                        {on ? "ON" : "OFF"} ·{" "}
                                                        {group.selection === "single"
                                                            ? "한 개만"
                                                            : "중복 가능"}
                                                    </span>
                                                </p>
                                            </button>
                                            <div className="flex items-center gap-0.5 shrink-0">
                                                <button
                                                    type="button"
                                                    disabled={controlsDisabled}
                                                    className={`p-1 rounded-md disabled:opacity-50 ${
                                                        on
                                                            ? "text-white/80 hover:text-white hover:bg-white/15"
                                                            : "text-gray-400 hover:text-gray-700 hover:bg-gray-200/80"
                                                    }`}
                                                    onClick={() =>
                                                        startEditInheritedButtonGroup(group)
                                                    }
                                                    aria-label="그룹 수정"
                                                >
                                                    <IconEdit className="w-4 h-4" />
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={controlsDisabled}
                                                    className={`p-1 rounded-md disabled:opacity-50 ${
                                                        on
                                                            ? "text-white/80 hover:text-white hover:bg-white/15"
                                                            : "text-gray-400 hover:text-gray-700 hover:bg-gray-200/80"
                                                    }`}
                                                    onClick={() =>
                                                        void deleteInheritedButtonGroup(
                                                            group.id
                                                        )
                                                    }
                                                    aria-label="그룹 삭제"
                                                >
                                                    <IconClose className="w-4 h-4" />
                                                </button>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={controlsDisabled}
                                            onClick={() =>
                                                toggleInheritedButtonGroup(group.id)
                                            }
                                            className="flex flex-wrap gap-1.5 text-left disabled:opacity-60"
                                        >
                                            {group.buttons.map((button) => (
                                                <Chip
                                                    key={button.id}
                                                    color={on ? depthColor : "gray-400"}
                                                    variant={on ? "filled" : "outline"}
                                                    size="md"
                                                    className="pointer-events-none"
                                                >
                                                    {button.label}
                                                </Chip>
                                            ))}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {buttonGroups.length > 0 && (
                        <div className="flex flex-col gap-3">
                            {buttonGroups.map((group) => {
                                const isEditing = editingGroupIds.includes(group.id);
                                if (!isEditing) {
                                    return (
                                        <div
                                            key={group.id}
                                            className={`rounded-xl p-3 flex flex-col gap-2 ${ownGroupCardClass} shadow-sm`}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <p className="min-w-0 flex-1 text-sm font-medium">
                                                    {group.name || "그룹"}
                                                    <span className="ml-1.5 text-xs font-normal text-white/70">
                                                        {group.selection === "single"
                                                            ? "한 개만"
                                                            : "중복 가능"}
                                                    </span>
                                                </p>
                                                <div className="flex items-center gap-0.5 shrink-0">
                                                    <button
                                                        type="button"
                                                        disabled={controlsDisabled}
                                                        className="p-1 rounded-md text-white/80 hover:text-white hover:bg-white/15 disabled:opacity-50"
                                                        onClick={() =>
                                                            startEditButtonGroup(group.id)
                                                        }
                                                        aria-label="그룹 수정"
                                                    >
                                                        <IconEdit className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={controlsDisabled}
                                                        className="p-1 rounded-md text-white/80 hover:text-white hover:bg-white/15 disabled:opacity-50"
                                                        onClick={() =>
                                                            removeButtonGroup(group.id)
                                                        }
                                                        aria-label="그룹 삭제"
                                                    >
                                                        <IconClose className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="flex flex-wrap gap-1.5">
                                                {group.buttons.map((button) => (
                                                    <Chip
                                                        key={button.id}
                                                        color={ownDepthColor}
                                                        variant="filled"
                                                        size="md"
                                                        className="pointer-events-none ring-1 ring-white/30"
                                                    >
                                                        {button.label}
                                                    </Chip>
                                                ))}
                                            </div>
                                        </div>
                                    );
                                }

                                return (
                                    <div
                                        key={group.id}
                                        className="rounded-xl bg-gray-50 p-3 flex flex-col gap-3"
                                    >
                                        <div className="flex flex-col gap-2 w-full">
                                            <div className="flex items-center justify-between gap-2">
                                                <label className="text-sm font-medium text-gray-700">
                                                    그룹명
                                                </label>
                                                <button
                                                    type="button"
                                                    disabled={controlsDisabled}
                                                    className="p-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-200/80 disabled:opacity-50"
                                                    onClick={() =>
                                                        cancelEditButtonGroup(group.id)
                                                    }
                                                    aria-label="수정 취소"
                                                >
                                                    <IconClose className="w-4 h-4" />
                                                </button>
                                            </div>
                                            <Input
                                                value={group.name}
                                                onChange={(name) =>
                                                    updateButtonGroup(group.id, { name })
                                                }
                                                placeholder="예: 상태, 검교정"
                                                disabled={controlsDisabled}
                                            />
                                        </div>
                                        <Select
                                            label="선택 방식"
                                            value={group.selection}
                                            onChange={(value) =>
                                                updateButtonGroup(group.id, {
                                                    selection:
                                                        value as InventoryCategoryFormButtonSelection,
                                                })
                                            }
                                            options={[
                                                {
                                                    value: "single",
                                                    label: "한 개만 선택",
                                                },
                                                {
                                                    value: "multiple",
                                                    label: "중복 선택",
                                                },
                                            ]}
                                            fullWidth
                                            disabled={controlsDisabled}
                                        />
                                        <Input
                                            label="버튼명"
                                            value={draftButtonLabels[group.id] ?? ""}
                                            onChange={(v) =>
                                                setDraftButtonLabels((current) => ({
                                                    ...current,
                                                    [group.id]: v,
                                                }))
                                            }
                                            placeholder='예: 3/8", 1/2", 3/4"'
                                            disabled={controlsDisabled}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                    e.preventDefault();
                                                    addButtonToGroup(group.id);
                                                }
                                            }}
                                        />
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="md"
                                            disabled={controlsDisabled}
                                            icon={<IconPlus className="w-4 h-4" />}
                                            onClick={() => addButtonToGroup(group.id)}
                                            className="w-full"
                                        >
                                            버튼 추가
                                        </Button>
                                        {group.buttons.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5">
                                                {group.buttons.map((button) => (
                                                    <Chip
                                                        key={button.id}
                                                        color="gray-500"
                                                        variant="outline"
                                                        size="md"
                                                        onRemove={
                                                            controlsDisabled ? undefined
                                                                : () =>
                                                                      removeButtonFromGroup(
                                                                          group.id,
                                                                          button.id
                                                                      )
                                                        }
                                                    >
                                                        {button.label}
                                                    </Chip>
                                                ))}
                                            </div>
                                        )}
                                        <Button
                                            type="button"
                                            variant="primary"
                                            size="md"
                                            disabled={controlsDisabled}
                                            onClick={() => commitButtonGroup(group.id)}
                                            className="w-full"
                                        >
                                            저장
                                        </Button>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>

                <div className="border-t border-gray-200" aria-hidden />

                {/* 날짜 */}
                <section className="flex flex-col gap-3">
                    <p className="text-sm font-semibold text-gray-900">날짜</p>
                    <div className="flex items-end gap-2">
                        <Input
                            label="라벨"
                            value={draftDateLabel}
                            onChange={setDraftDateLabel}
                            placeholder="예: 교정일, 구매일"
                            disabled={controlsDisabled}
                            className="min-w-0 flex-1"
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    addOrUpdateDateField();
                                }
                            }}
                        />
                        <button
                            type="button"
                            disabled={controlsDisabled}
                            onClick={() => setDraftDateDday((v) => !v)}
                            className={`h-12 shrink-0 rounded-xl border px-4 text-sm font-medium transition-colors disabled:opacity-50 ${
                                draftDateDday
                                    ? "border-gray-800 bg-gray-800 text-white"
                                    : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
                            }`}
                        >
                            D-day
                        </button>
                    </div>
                    {draftDateDday ? (
                        <div className="grid w-full max-w-[14rem] grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                            <Input
                                label="임박 기준"
                                value={draftDateWarnDays}
                                onChange={setDraftDateWarnDays}
                                placeholder="30"
                                disabled={controlsDisabled}
                                inputMode="numeric"
                                inputClassName="text-center"
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault();
                                        addOrUpdateDateField();
                                    }
                                }}
                            />
                            <div
                                className="flex h-12 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm text-gray-700"
                                aria-hidden
                            >
                                일 전
                            </div>
                        </div>
                    ) : null}
                    <div className="flex gap-2">
                        {editingDateFieldId ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="md"
                                disabled={controlsDisabled}
                                onClick={clearDateDraft}
                                className="shrink-0"
                            >
                                취소
                            </Button>
                        ) : null}
                        <Button
                            type="button"
                            variant={editingDateFieldId ? "primary" : "outline"}
                            size="md"
                            disabled={controlsDisabled}
                            icon={
                                editingDateFieldId ? undefined : (
                                    <IconPlus className="w-4 h-4" />
                                )
                            }
                            onClick={addOrUpdateDateField}
                            className="min-w-0 flex-1"
                        >
                            {editingDateFieldId ? "수정 저장" : "추가"}
                        </Button>
                    </div>
                    {(dateInheritedFields.length > 0 || dateFields.length > 0) && (
                        <div className="flex flex-col gap-1.5">
                            {groupByDepth(dateInheritedFields).map(
                                ({ depth, items: depthFields }) => (
                                    <DepthChipRow
                                        key={`date-fields-${depth}`}
                                        depth={depth}
                                        uniform
                                    >
                                        {depthFields.map((field) => {
                                            const on = !disabledFieldSet.has(field.id);
                                            const depthColor =
                                                inventoryInheritedDepthColor(
                                                    field.sourceDepth
                                                );
                                            return (
                                                <Chip
                                                    key={`inherited-date-${field.id}`}
                                                    color={on ? depthColor : "gray-400"}
                                                    variant={on ? "filled" : "outline"}
                                                    size="md"
                                                    className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 ${
                                                        on
                                                            ? "hover:brightness-110 hover:shadow-sm hover:ring-2 hover:ring-black/10"
                                                            : "hover:border-gray-500 hover:bg-gray-50 hover:text-gray-700"
                                                    } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                    onClick={
                                                        controlsDisabled
                                                            ? undefined
                                                            : () =>
                                                                  toggleInheritedField(
                                                                      field.id
                                                                  )
                                                    }
                                                >
                                                    <span className="min-w-0 truncate">
                                                        {formatFieldChipLabel(field)}
                                                    </span>
                                                </Chip>
                                            );
                                        })}
                                    </DepthChipRow>
                                )
                            )}
                            {dateFields.length > 0 && (
                                <DepthChipRow depth={ownDepth} uniform>
                                    {dateFields.map((field) => {
                                        const isEditing =
                                            editingDateFieldId === field.id;
                                        return (
                                            <Chip
                                                key={field.id}
                                                color={ownDepthColor}
                                                variant="filled"
                                                size="md"
                                                className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 hover:brightness-110 hover:shadow-sm hover:ring-2 hover:ring-black/15 ${
                                                    isEditing
                                                        ? "ring-2 ring-gray-900 ring-offset-1"
                                                        : ""
                                                } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                onClick={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () =>
                                                              startEditDateField(field)
                                                }
                                                onRemove={
                                                    controlsDisabled
                                                        ? undefined
                                                        : () => removeField(field.id)
                                                }
                                            >
                                                <span className="min-w-0 truncate">
                                                    {formatFieldChipLabel(field)}
                                                </span>
                                            </Chip>
                                        );
                                    })}
                                </DepthChipRow>
                            )}
                        </div>
                    )}
                </section>

                <div className="border-t border-gray-200" aria-hidden />

                {/* 해시태그 */}
                <section className="flex flex-col gap-3">
                    <p className="text-sm font-semibold text-gray-900">해시태그</p>
                    <Input
                        value={draftHashtag}
                        onChange={setDraftHashtag}
                        placeholder="예: 전동, 정밀"
                        disabled={controlsDisabled}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                addHashtagAsChip();
                            }
                        }}
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="md"
                        disabled={controlsDisabled}
                        icon={<IconPlus className="w-4 h-4" />}
                        onClick={addHashtagAsChip}
                        className="w-full"
                    >
                        추가
                    </Button>
                    {(inheritedHashtags.length > 0 || hashtags.length > 0) && (
                        <div className="flex flex-col gap-1.5">
                            {groupByDepth(inheritedHashtags).map(
                                ({ depth, items: depthTags }) => (
                                    <DepthChipRow
                                        key={`tags-${depth}`}
                                        depth={depth}
                                        uniform
                                    >
                                        {depthTags.map((tag) => {
                                            const on = !disabledHashtagSet.has(tag.id);
                                            const depthColor =
                                                inventoryInheritedDepthColor(
                                                    tag.sourceDepth
                                                );
                                            return (
                                                <Chip
                                                    key={`inherited-tag-${tag.id}`}
                                                    color={on ? depthColor : "gray-400"}
                                                    variant={on ? "filled" : "outline"}
                                                    size="md"
                                                    className={`w-full min-w-0 max-w-full overflow-hidden transition-all duration-150 ${
                                                        on
                                                            ? "hover:brightness-110 hover:shadow-sm"
                                                            : "hover:border-gray-500 hover:bg-gray-50"
                                                    } ${controlsDisabled ? "pointer-events-none opacity-60" : ""}`}
                                                    onClick={
                                                        controlsDisabled ? undefined
                                                            : () =>
                                                                  toggleInheritedHashtag(
                                                                      tag.id
                                                                  )
                                                    }
                                                >
                                                    <span className="min-w-0 truncate">
                                                        {tag.label}
                                                    </span>
                                                </Chip>
                                            );
                                        })}
                                    </DepthChipRow>
                                )
                            )}
                            {hashtags.length > 0 && (
                                <DepthChipRow depth={ownDepth} uniform>
                                    {hashtags.map((tag) => (
                                        <Chip
                                            key={tag.id}
                                            color={ownDepthColor}
                                            variant="filled"
                                            size="md"
                                            className="w-full min-w-0 max-w-full overflow-hidden"
                                            onRemove={
                                                controlsDisabled ? undefined
                                                    : () => removeHashtag(tag.id)
                                            }
                                        >
                                            <span className="min-w-0 truncate">
                                                {tag.label}
                                            </span>
                                        </Chip>
                                    ))}
                                </DepthChipRow>
                            )}
                        </div>
                    )}
                </section>
            </div>

            <div className="border-t border-gray-200 px-4 py-4 flex gap-2 justify-end">
                <Button
                    variant="outline"
                    size="lg"
                    disabled={saving}
                    onClick={onClose}
                >
                    닫기
                </Button>
                {canEdit ? (
                    <Button
                        variant="primary"
                        size="lg"
                        loading={saving}
                        onClick={() => void handleSave()}
                    >
                        저장
                    </Button>
                ) : null}
            </div>
        </aside>
    );
}
