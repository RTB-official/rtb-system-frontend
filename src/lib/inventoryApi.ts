import { matchesKoreanSearch } from "../utils/koreanChosung";
import { supabase } from "./supabase";
import {
    createSignedUrls as createStorageSignedUrls,
    removeFiles as removeStorageFiles,
    uploadFile as uploadStorageFile,
} from "./fileStorage";
import { compressReceiptImage } from "./workLogApi";

const PHOTO_BUCKET = "inventory-item-photos";

export type InventoryLocationKind = "zone" | "shelf" | "other";
export type InventoryItemStatus = "normal" | "low" | "unlocated";
export type InventorySite = "factory" | "workteam";

export type InventoryCategoryFormFieldKind = "text" | "date";

/** 날짜 필드 임박 경고 기본 일수 */
export const INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS = 30;

export interface InventoryCategoryFormField {
    id: string;
    label: string;
    unit: string;
    /** true면 등록 폼에서 단위를 왼쪽, 라벨 입력란을 오른쪽에 배치 */
    unitFirst?: boolean;
    /** text(기본)=일반 입력란, date=달력 날짜 */
    kind?: InventoryCategoryFormFieldKind;
    /** date일 때 만료일(D-day) 추적 */
    dday?: boolean;
    /** dday일 때 임박 경고 기준 일수 (기본 30) */
    ddayWarnDays?: number;
}

export interface InventoryCategoryFormButton {
    id: string;
    label: string;
}

/** 그룹 내 버튼 선택 방식: single=한 개만 on, multiple=중복 선택 */
export type InventoryCategoryFormButtonSelection = "single" | "multiple";

export interface InventoryCategoryFormButtonGroup {
    id: string;
    name: string;
    selection: InventoryCategoryFormButtonSelection;
    buttons: InventoryCategoryFormButton[];
}

export interface InventoryCategoryFormHashtag {
    id: string;
    label: string;
}

export interface InventoryCategory {
    id: string;
    parentId: string | null;
    name: string;
    sortOrder: number;
    isActive: boolean;
    /** 말단 카테고리 자재 입력란 정의 (metadata.formFields) */
    formFields: InventoryCategoryFormField[];
    /** 말단 카테고리 버튼 그룹 (metadata.formButtonGroups) */
    formButtonGroups: InventoryCategoryFormButtonGroup[];
    /** 말단 카테고리 해시태그 정의 (metadata.formHashtags) */
    formHashtags: InventoryCategoryFormHashtag[];
    /** 상위 상속 입력란 중 off 한 id (metadata.disabledInheritedFieldIds) */
    disabledInheritedFieldIds: string[];
    /** 상위 상속 버튼 그룹 중 off 한 id */
    disabledInheritedButtonGroupIds: string[];
    /** 상위 상속 해시태그 중 off 한 id */
    disabledInheritedHashtagIds: string[];
    /** 카테고리 생김새 사진 storage path (metadata.imagePath) */
    imagePath: string | null;
    /** 서명 URL (목록 조회 시 채워짐) */
    imageUrl: string | null;
    /** 시스템 카테고리 키 (예: uncategorized = 미분류) */
    systemKey: string | null;
}

/** 미분류용 시스템 카테고리 */
export const INVENTORY_UNCATEGORIZED_SYSTEM_KEY = "uncategorized";
export const INVENTORY_UNCATEGORIZED_CATEGORY_NAME = "미분류";

const INVENTORY_UNCATEGORIZED_LEGACY_NAMES = new Set([
    "미분류",
    "카테고리 미정",
    "카테고리 없음",
]);

export function isInventoryUncategorizedCategory(
    category: Pick<InventoryCategory, "name" | "systemKey"> | null | undefined
): boolean {
    if (!category) return false;
    return (
        category.systemKey === INVENTORY_UNCATEGORIZED_SYSTEM_KEY ||
        INVENTORY_UNCATEGORIZED_LEGACY_NAMES.has(category.name)
    );
}

/** 시스템 카테고리 표시명 정규화 (구명칭 포함) */
export function normalizeInventoryCategoryDisplayName(
    name: string,
    systemKey: string | null | undefined
): string {
    if (
        systemKey === INVENTORY_UNCATEGORIZED_SYSTEM_KEY ||
        INVENTORY_UNCATEGORIZED_LEGACY_NAMES.has(name)
    ) {
        return INVENTORY_UNCATEGORIZED_CATEGORY_NAME;
    }
    return name;
}

export function findInventoryUncategorizedCategory(
    categories: InventoryCategory[]
): InventoryCategory | null {
    return categories.find((c) => isInventoryUncategorizedCategory(c)) ?? null;
}

export function flattenInventoryCategoryFormButtons(
    groups: InventoryCategoryFormButtonGroup[]
): InventoryCategoryFormButton[] {
    return groups.flatMap((g) => g.buttons);
}

function parseCategoryFormFields(metadata: unknown): InventoryCategoryFormField[] {
    if (!metadata || typeof metadata !== "object") return [];
    const raw = (metadata as { formFields?: unknown }).formFields;
    if (!Array.isArray(raw)) return [];
    return raw
        .map((row, index): InventoryCategoryFormField | null => {
            if (!row || typeof row !== "object") return null;
            const item = row as {
                id?: unknown;
                label?: unknown;
                unit?: unknown;
                unitFirst?: unknown;
                kind?: unknown;
                dday?: unknown;
                ddayWarnDays?: unknown;
            };
            const label = typeof item.label === "string" ? item.label.trim() : "";
            if (!label) return null;
            const kind: InventoryCategoryFormFieldKind | undefined =
                item.kind === "date" ? "date" : undefined;
            const dday = kind === "date" && item.dday === true;
            const warnRaw =
                typeof item.ddayWarnDays === "number"
                    ? item.ddayWarnDays
                    : typeof item.ddayWarnDays === "string"
                      ? Number(item.ddayWarnDays)
                      : NaN;
            const ddayWarnDays =
                dday && Number.isFinite(warnRaw) && warnRaw >= 0
                    ? Math.floor(warnRaw)
                    : undefined;
            return {
                id:
                    typeof item.id === "string" && item.id
                        ? item.id
                        : `field-${index}`,
                label,
                unit:
                    kind === "date"
                        ? ""
                        : typeof item.unit === "string"
                          ? item.unit.trim()
                          : "",
                unitFirst: kind === "date" ? false : item.unitFirst === true,
                ...(kind ? { kind } : {}),
                ...(dday ? { dday: true as const } : {}),
                ...(ddayWarnDays != null ? { ddayWarnDays } : {}),
            };
        })
        .filter((row): row is InventoryCategoryFormField => row != null);
}

function parseLegacyFlatFormButtons(raw: unknown): InventoryCategoryFormButton[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((row, index) => {
            if (!row || typeof row !== "object") return null;
            const item = row as { id?: unknown; label?: unknown };
            const label = typeof item.label === "string" ? item.label.trim() : "";
            if (!label) return null;
            return {
                id:
                    typeof item.id === "string" && item.id
                        ? item.id
                        : `button-${index}`,
                label,
            };
        })
        .filter((row): row is InventoryCategoryFormButton => row != null);
}

function parseCategoryFormButtonGroups(
    metadata: unknown
): InventoryCategoryFormButtonGroup[] {
    if (!metadata || typeof metadata !== "object") return [];
    const meta = metadata as {
        formButtonGroups?: unknown;
        formButtons?: unknown;
    };

    if (Array.isArray(meta.formButtonGroups)) {
        return meta.formButtonGroups
            .map((row, index) => {
                if (!row || typeof row !== "object") return null;
                const item = row as {
                    id?: unknown;
                    name?: unknown;
                    selection?: unknown;
                    buttons?: unknown;
                };
                const name =
                    typeof item.name === "string" ? item.name.trim() : "";
                const buttons = parseLegacyFlatFormButtons(item.buttons);
                const selection: InventoryCategoryFormButtonSelection =
                    item.selection === "single" ? "single" : "multiple";
                // 이름·버튼 모두 비어 있으면 스킵
                if (!name && buttons.length === 0) return null;
                return {
                    id:
                        typeof item.id === "string" && item.id
                            ? item.id
                            : `button-group-${index}`,
                    name: name || `그룹 ${index + 1}`,
                    selection,
                    buttons,
                };
            })
            .filter((row): row is InventoryCategoryFormButtonGroup => row != null);
    }

    // 구버전 flat formButtons → 단일 그룹으로 승격
    const legacy = parseLegacyFlatFormButtons(meta.formButtons);
    if (legacy.length === 0) return [];
    return [
        {
            id: "legacy-button-group",
            name: "버튼",
            selection: "multiple",
            buttons: legacy,
        },
    ];
}

function normalizeHashtagLabel(value: string) {
    const trimmed = value.trim().replace(/^#+/, "").trim();
    return trimmed ? `#${trimmed}` : "";
}

function parseIdList(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === "string" && !!id);
}

function parseDisabledInheritedFieldIds(metadata: unknown): string[] {
    if (!metadata || typeof metadata !== "object") return [];
    return parseIdList((metadata as { disabledInheritedFieldIds?: unknown }).disabledInheritedFieldIds);
}

function parseDisabledInheritedButtonGroupIds(metadata: unknown): string[] {
    if (!metadata || typeof metadata !== "object") return [];
    return parseIdList(
        (metadata as { disabledInheritedButtonGroupIds?: unknown })
            .disabledInheritedButtonGroupIds
    );
}

function parseDisabledInheritedHashtagIds(metadata: unknown): string[] {
    if (!metadata || typeof metadata !== "object") return [];
    return parseIdList(
        (metadata as { disabledInheritedHashtagIds?: unknown }).disabledInheritedHashtagIds
    );
}

function parseCategorySystemKey(metadata: unknown): string | null {
    if (!metadata || typeof metadata !== "object") return null;
    const raw = (metadata as { systemKey?: unknown }).systemKey;
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function parseCategoryImagePath(metadata: unknown): string | null {
    if (!metadata || typeof metadata !== "object") return null;
    const raw = (metadata as { imagePath?: unknown }).imagePath;
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    return trimmed || null;
}

function parseCategoryFormHashtags(metadata: unknown): InventoryCategoryFormHashtag[] {
    if (!metadata || typeof metadata !== "object") return [];
    const raw = (metadata as { formHashtags?: unknown }).formHashtags;
    if (!Array.isArray(raw)) return [];
    return raw
        .map((row, index) => {
            if (!row || typeof row !== "object") return null;
            const item = row as { id?: unknown; label?: unknown };
            const label =
                typeof item.label === "string" ? normalizeHashtagLabel(item.label) : "";
            if (!label) return null;
            return {
                id:
                    typeof item.id === "string" && item.id
                        ? item.id
                        : `hashtag-${index}`,
                label,
            };
        })
        .filter((row): row is InventoryCategoryFormHashtag => row != null);
}

/** 카테고리 깊이: 1=루트(공구/자재 등), 공구 하위 4단계 포함 최대 5 */
export const INVENTORY_CATEGORY_MAX_DEPTH = 6;

/** 입력란·버튼 설정 패널/상속이 시작되는 깊이 (3단계~) */
export const INVENTORY_FORM_CONFIG_MIN_DEPTH = 3;

export function getInventoryCategoryDepth(
    categories: InventoryCategory[],
    categoryId: string | null | undefined
): number {
    if (!categoryId) return 0;
    const byId = new Map(categories.map((c) => [c.id, c]));
    let depth = 0;
    let current: string | null | undefined = categoryId;
    const seen = new Set<string>();
    while (current) {
        if (seen.has(current)) break;
        seen.add(current);
        depth += 1;
        current = byId.get(current)?.parentId ?? null;
        if (depth > INVENTORY_CATEGORY_MAX_DEPTH + 2) break;
    }
    return depth;
}

export function getInventoryCategoryPathLabel(
    categories: InventoryCategory[],
    categoryId: string | null | undefined
): string {
    if (!categoryId) return "";
    const byId = new Map(categories.map((c) => [c.id, c]));
    const parts: string[] = [];
    let current: string | null | undefined = categoryId;
    const seen = new Set<string>();
    while (current) {
        if (seen.has(current)) break;
        seen.add(current);
        const node = byId.get(current);
        if (!node) break;
        parts.unshift(node.name);
        current = node.parentId;
    }
    return parts.join(" › ");
}

/** 선택 카테고리 + 하위 전체 id */
export function getInventoryCategoryDescendantIds(
    categories: InventoryCategory[],
    categoryId: string
): string[] {
    const children = new Map<string | null, InventoryCategory[]>();
    for (const c of categories) {
        const key = c.parentId;
        const list = children.get(key) ?? [];
        list.push(c);
        children.set(key, list);
    }
    const result: string[] = [categoryId];
    const stack = [categoryId];
    while (stack.length > 0) {
        const id = stack.pop()!;
        for (const child of children.get(id) ?? []) {
            result.push(child.id);
            stack.push(child.id);
        }
    }
    return result;
}

/** 트리 순서로 flat 목록 (들여쓰기용 depth 포함) */
export function flattenInventoryCategories(
    categories: InventoryCategory[]
): Array<InventoryCategory & { depth: number; pathLabel: string }> {
    const children = new Map<string | null, InventoryCategory[]>();
    for (const c of categories) {
        const key = c.parentId;
        const list = children.get(key) ?? [];
        list.push(c);
        children.set(key, list);
    }
    for (const list of children.values()) {
        list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko"));
    }
    const out: Array<InventoryCategory & { depth: number; pathLabel: string }> = [];
    const walk = (parentId: string | null, depth: number, prefix: string[]) => {
        for (const node of children.get(parentId) ?? []) {
            const path = [...prefix, node.name];
            out.push({
                ...node,
                depth,
                pathLabel: path.join(" › "),
            });
            if (depth < INVENTORY_CATEGORY_MAX_DEPTH) {
                walk(node.id, depth + 1, path);
            }
        }
    };
    walk(null, 1, []);
    return out;
}

export interface InventoryLocation {
    id: string;
    parentId: string | null;
    name: string;
    kind: InventoryLocationKind;
    sortOrder: number;
    site: InventorySite;
}

/** UI 1차(공장/작업팀) 제외 — DB 루트=2차, 자식=3차, 손자=4차 */
export const INVENTORY_LOCATION_MAX_DEPTH = 3;

export function getInventoryLocationDepth(
    locations: InventoryLocation[],
    locationId: string
): number {
    const byId = new Map(locations.map((l) => [l.id, l]));
    let depth = 0;
    let cur: string | null | undefined = locationId;
    const seen = new Set<string>();
    while (cur) {
        if (seen.has(cur)) break;
        seen.add(cur);
        depth += 1;
        cur = byId.get(cur)?.parentId ?? null;
        if (depth > INVENTORY_LOCATION_MAX_DEPTH + 2) break;
    }
    return depth;
}

export function flattenInventoryLocations(
    locations: InventoryLocation[],
    site?: InventorySite
): Array<InventoryLocation & { depth: number; pathLabel: string }> {
    const scoped = site ? locations.filter((l) => l.site === site) : locations;
    const children = new Map<string | null, InventoryLocation[]>();
    for (const loc of scoped) {
        const key = loc.parentId;
        const list = children.get(key) ?? [];
        list.push(loc);
        children.set(key, list);
    }
    for (const list of children.values()) {
        list.sort(
            (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko")
        );
    }
    const out: Array<InventoryLocation & { depth: number; pathLabel: string }> = [];
    const walk = (parentId: string | null, depth: number, prefix: string[]) => {
        for (const loc of children.get(parentId) ?? []) {
            const path = [...prefix, loc.name];
            out.push({ ...loc, depth, pathLabel: path.join(" › ") });
            if (depth < INVENTORY_LOCATION_MAX_DEPTH) {
                walk(loc.id, depth + 1, path);
            }
        }
    };
    walk(null, 1, []);
    return out;
}

export interface InventoryPhoto {
    id: string;
    storagePath: string;
    fileName: string;
    contentType: string;
    sortOrder: number;
    url: string;
}

export interface InventoryStock {
    id: string;
    /** 상세 조회에서만 제공. 목록 캐시로는 수정할 수 없다. */
    revision?: number;
    locationId: string | null;
    locationName: string | null;
    /** 위치가 속한 사이트 (공장/작업팀). 없으면 아이템 site 사용 */
    locationSite: InventorySite | null;
    slotCode: string;
    quantity: number;
}

/** 목록용: 같은 자재라도 보관 위치(재고)마다 별도 행 */
export interface InventoryItemStockListRow {
    rowKey: string;
    itemId: string;
    stockId: string | null;
    name: string;
    spec: string;
    /** 배지·위치 문구용 사이트 (해당 재고 위치 기준) */
    site: InventorySite;
    categoryName: string | null;
    unit: string;
    quantity: number;
    locationLabel: string;
    status: InventoryItemStatus;
    thumbUrl: string | null;
    updatedAtLabel: string;
}

export interface InventoryItemFormData {
    /** 카테고리 formFields 입력값 (fieldId → value) */
    fieldValues: Record<string, string>;
    /** 선택된 카테고리 버튼 id 목록 */
    activeButtonIds: string[];
    /** 모델명 (선택) */
    modelName: string;
    /** 제조사 */
    manufacturer: string;
}

export interface InventoryItemListRow {
    id: string;
    name: string;
    spec: string;
    site: InventorySite;
    categoryId: string | null;
    categoryName: string | null;
    unit: string;
    minQuantity: number;
    note: string;
    createdBy: string | null;
    updatedAt: string;
    updatedAtLabel: string;
    totalQuantity: number;
    hasUnlocated: boolean;
    primaryLocationLabel: string;
    status: InventoryItemStatus;
    thumbUrl: string | null;
    /** 자재 첫 사진의 저장 경로. 주소를 미리 받지 않은 목록에서 사진을 볼 때 쓴다 */
    thumbPath?: string | null;
    stocks: InventoryStock[];
    formData: InventoryItemFormData;
}

export interface InventoryItemDetail extends InventoryItemListRow {
    revision: number;
    photos: InventoryPhoto[];
}

export function parseInventoryItemFormData(metadata: unknown): InventoryItemFormData {
    if (!metadata || typeof metadata !== "object") {
        return {
            fieldValues: {},
            activeButtonIds: [],
            modelName: "",
            manufacturer: "",
        };
    }
    const raw = metadata as {
        fieldValues?: unknown;
        activeButtonIds?: unknown;
        modelName?: unknown;
        manufacturer?: unknown;
    };
    const fieldValues: Record<string, string> = {};
    if (raw.fieldValues && typeof raw.fieldValues === "object" && !Array.isArray(raw.fieldValues)) {
        for (const [key, value] of Object.entries(raw.fieldValues as Record<string, unknown>)) {
            if (typeof value === "string") fieldValues[key] = value;
            else if (value != null) fieldValues[key] = String(value);
        }
    }
    const activeButtonIds = Array.isArray(raw.activeButtonIds)
        ? raw.activeButtonIds.filter((id): id is string => typeof id === "string" && !!id)
        : [];
    const modelName =
        typeof raw.modelName === "string"
            ? raw.modelName
            : raw.modelName != null
              ? String(raw.modelName)
              : "";
    const manufacturer =
        typeof raw.manufacturer === "string"
            ? raw.manufacturer
            : raw.manufacturer != null
              ? String(raw.manufacturer)
              : "";
    return { fieldValues, activeButtonIds, modelName, manufacturer };
}

/** 자재 사진 없을 때 쓸 카테고리 생김새의 저장 경로 (자신 → 상위 순) */
export function resolveInventoryCategoryImagePath(
    categories: InventoryCategory[],
    categoryId: string | null | undefined
): string | null {
    const { sourceCategoryId } = resolveInventoryCategoryImage(categories, categoryId);
    if (!sourceCategoryId) return null;
    return categories.find((c) => c.id === sourceCategoryId)?.imagePath ?? null;
}

/** 자재 사진 없을 때 쓸 카테고리 생김새 URL (자신 → 상위 순) */
export function resolveInventoryCategoryImageUrl(
    categories: InventoryCategory[],
    categoryId: string | null | undefined
): string | null {
    return resolveInventoryCategoryImage(categories, categoryId).url;
}

/** 카테고리 생김새: 자신 사진 없으면 상위 카테고리 사진을 상속 */
export function resolveInventoryCategoryImage(
    categories: InventoryCategory[],
    categoryId: string | null | undefined
): {
    url: string | null;
    inherited: boolean;
    sourceCategoryId: string | null;
    sourceCategoryName: string | null;
} {
    if (!categoryId) {
        return {
            url: null,
            inherited: false,
            sourceCategoryId: null,
            sourceCategoryName: null,
        };
    }
    const byId = new Map(categories.map((c) => [c.id, c]));
    let current: string | null | undefined = categoryId;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
        seen.add(current);
        const cat = byId.get(current);
        // imageUrl(서명 성공)이 아니라 imagePath(실제 보유) 기준으로 상속 — 서명 실패 시 상위으로 오인하지 않음
        if (cat?.imagePath) {
            const inherited = cat.id !== categoryId;
            return {
                url: cat.imageUrl,
                inherited,
                sourceCategoryId: cat.id,
                sourceCategoryName: inherited ? cat.name : null,
            };
        }
        current = cat?.parentId ?? null;
    }
    return {
        url: null,
        inherited: false,
        sourceCategoryId: null,
        sourceCategoryName: null,
    };
}

/**
 * 선택된 버튼 id를 카테고리 버튼 정의 순서(그룹 → 버튼)로 고정.
 * 클릭/입력 순서와 무관하게 동일 스펙이 같은 문자열이 되게 한다.
 */
export function normalizeInventoryActiveButtonIds(
    activeButtonIds: string[],
    groups: InventoryCategoryFormButtonGroup[]
): string[] {
    if (activeButtonIds.length === 0) return [];
    const active = new Set(activeButtonIds);
    const ordered: string[] = [];
    for (const group of groups) {
        for (const btn of group.buttons) {
            if (active.has(btn.id)) ordered.push(btn.id);
        }
    }
    // 정의에 없는 id는 뒤에 안정적으로 유지
    for (const id of activeButtonIds) {
        if (!ordered.includes(id)) ordered.push(id);
    }
    return ordered;
}

/**
 * 목록·검색용 규격 표시 문자열.
 * 카테고리 입력란(수량 제외) + 선택된 버튼 라벨을 합친다. 예: "12 mm · 3/4\""
 * 입력란·버튼 모두 카테고리 정의 순서로 고정 (입력/클릭 순서 무시).
 */
export function buildInventoryItemSpecLabel(
    formData: InventoryItemFormData,
    category: InventoryCategory | null | undefined,
    allCategories?: InventoryCategory[],
    fallbackSpec = ""
): string {
    const fields = resolveInventoryCategoryFormFields(category, allCategories);
    const groups = resolveInventoryCategoryFormButtonGroups(category, allCategories);
    const parts: string[] = [];

    for (const field of fields) {
        if (isInventoryQuantityFormField(field)) continue;
        if (isInventoryDateFormField(field)) continue;
        const raw = formData.fieldValues[field.id]?.trim();
        if (!raw) continue;
        parts.push(
            formatInventoryFieldValueWithUnit(raw, field.unit, field.unitFirst)
        );
    }

    const orderedButtonIds = normalizeInventoryActiveButtonIds(
        formData.activeButtonIds,
        groups
    );
    const buttonById = new Map(
        flattenInventoryCategoryFormButtons(groups).map((btn) => [btn.id, btn.label])
    );
    for (const id of orderedButtonIds) {
        const label = buttonById.get(id)?.trim();
        if (label) parts.push(label);
    }

    if (parts.length > 0) return parts.join(" · ");
    return fallbackSpec.trim();
}

export const INVENTORY_DEFAULT_QUANTITY_FIELD: InventoryCategoryFormField = {
    id: "default-quantity",
    label: "수량",
    unit: "EA",
};

export function isInventoryQuantityFormField(field: InventoryCategoryFormField) {
    return (
        field.id === INVENTORY_DEFAULT_QUANTITY_FIELD.id ||
        field.label.trim() === "수량"
    );
}

export function isInventoryDateFormField(field: InventoryCategoryFormField) {
    return field.kind === "date";
}

export function isInventoryDateDdayField(field: InventoryCategoryFormField) {
    return field.kind === "date" && field.dday === true;
}

export function getInventoryDateDdayWarnDays(
    field: InventoryCategoryFormField
): number {
    if (!isInventoryDateDdayField(field)) {
        return INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS;
    }
    const n = field.ddayWarnDays;
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) {
        return Math.floor(n);
    }
    return INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS;
}

export type InventoryDateDdayStatus = "ok" | "soon" | "expired";

export interface InventoryDateDdayInfo {
    daysLeft: number;
    /** 예: D-7, D-day, 만료 D+3 */
    label: string;
    status: InventoryDateDdayStatus;
}

function parseIsoDateLocal(value: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
}

/** 만료일 기준 남은 일수·상태 계산 */
export function getInventoryDateDdayInfo(
    isoDate: string,
    warnDays: number = INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS,
    today: Date = new Date()
): InventoryDateDdayInfo | null {
    const target = parseIsoDateLocal(isoDate);
    if (!target) return null;
    const start = new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate()
    );
    const daysLeft = Math.round(
        (target.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)
    );
    if (daysLeft < 0) {
        return {
            daysLeft,
            label: `만료 D+${Math.abs(daysLeft)}`,
            status: "expired",
        };
    }
    if (daysLeft === 0) {
        return { daysLeft: 0, label: "D-day", status: "soon" };
    }
    const warn =
        typeof warnDays === "number" && Number.isFinite(warnDays) && warnDays >= 0
            ? Math.floor(warnDays)
            : INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS;
    return {
        daysLeft,
        label: `D-${daysLeft}`,
        status: daysLeft <= warn ? "soon" : "ok",
    };
}

/** fieldValues에 저장된 ISO 날짜(YYYY-MM-DD)를 한글 표시로 */
export function formatInventoryDateFieldDisplay(value: string): string {
    const trimmed = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return trimmed;
    return `${Number(match[1])}년 ${Number(match[2])}월 ${Number(match[3])}일`;
}

/** 값+단위 표시. unitFirst면 단위를 앞에 붙인다. 예: M + 5 → "M5", 5 + M → "5 M" */
export function formatInventoryFieldValueWithUnit(
    value: string,
    unit?: string | null,
    unitFirst?: boolean
): string {
    const raw = value.trim();
    const u = unit?.trim() ?? "";
    if (!raw) return "";
    if (!u) return raw;
    return unitFirst ? `${u}${raw}` : `${raw} ${u}`;
}

/** 문자열이 숫자로 시작하면 그 수치. 예: "1400 Nm" → 1400, "롱" → null */
export function parseInventoryLeadingNumber(raw: string): number | null {
    const trimmed = raw.trim();
    // 분수 우선: 3/8", 1/2 → 0.375, 0.5
    const frac = trimmed.match(/^(\d+)\s*\/\s*(\d+)/);
    if (frac) {
        const a = Number(frac[1]);
        const b = Number(frac[2]);
        if (b !== 0 && Number.isFinite(a) && Number.isFinite(b)) return a / b;
    }
    const match = trimmed.match(/^(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
}

/**
 * 목록 정렬용: 규격(주황 글씨) 맨 앞 구간 숫자 오름차순.
 * 예: "3/8\"" → 0.375, "1/2\"" → 0.5, "1400 Nm · 1\"" → 1400
 */
export function parseInventorySpecSortNumber(spec: string): number | null {
    const first = (spec || "").split(/\s*·\s*/)[0]?.trim() ?? "";
    if (!first) return null;
    const leading = parseInventoryLeadingNumber(first);
    if (leading != null) return leading;
    // 단위가 앞인 경우: "M5" → 5
    const afterPrefix = first.replace(/^[^\d]+/, "");
    return parseInventoryLeadingNumber(afterPrefix);
}

/** 목록 정렬용 (규격 선두 숫자) */
export function getInventoryItemInputSortNumber(
    item: Pick<InventoryItemListRow, "spec">
): number | null {
    return parseInventorySpecSortNumber(item.spec || "");
}

/** 카테고리 상세와 동일하게 기본 수량·EA 입력란을 최상단에 포함 */
export function withInventoryDefaultQuantityField(
    fields: InventoryCategoryFormField[]
): InventoryCategoryFormField[] {
    const quantity = fields.filter(isInventoryQuantityFormField).map((f) => ({ ...f }));
    const rest = fields
        .filter((f) => !isInventoryQuantityFormField(f))
        .map((f) => ({ ...f }));
    if (quantity.length === 0) {
        return [{ ...INVENTORY_DEFAULT_QUANTITY_FIELD }, ...rest];
    }
    return [...quantity, ...rest];
}

/** 루트→자신 순 조상 체인 */
export function getInventoryCategoryAncestorChain(
    categories: InventoryCategory[],
    categoryId: string
): InventoryCategory[] {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const chain: InventoryCategory[] = [];
    let current: string | null | undefined = categoryId;
    const seen = new Set<string>();
    while (current) {
        if (seen.has(current)) break;
        seen.add(current);
        const node = byId.get(current);
        if (!node) break;
        chain.unshift(node);
        current = node.parentId;
    }
    return chain;
}

/** 폼 설정 가능 깊이(또는 미분류 시스템) */
export function inventoryCategoryAllowsFormConfig(
    categories: InventoryCategory[],
    category: InventoryCategory
): boolean {
    if (isInventoryUncategorizedCategory(category)) return true;
    return getInventoryCategoryDepth(categories, category.id) >= INVENTORY_FORM_CONFIG_MIN_DEPTH;
}

/** 조상+자신 중 폼 설정 기여자 (얕은→깊은) */
function getFormConfigContributors(
    categories: InventoryCategory[],
    categoryId: string
): InventoryCategory[] {
    return getInventoryCategoryAncestorChain(categories, categoryId).filter((c) =>
        inventoryCategoryAllowsFormConfig(categories, c)
    );
}

export type InventoryInheritedFormField = InventoryCategoryFormField & {
    sourceDepth: number;
    sourceName: string;
};

export type InventoryInheritedFormButtonGroup = InventoryCategoryFormButtonGroup & {
    sourceCategoryId: string;
    sourceDepth: number;
    sourceName: string;
};

export type InventoryInheritedFormHashtag = InventoryCategoryFormHashtag & {
    sourceDepth: number;
    sourceName: string;
};

/** 상위 상속 칩 색 (3·4단계 / 5단계 / 그 외) */
export function inventoryInheritedDepthColor(depth: number): string {
    if (depth <= 4) return "orange-500";
    if (depth === 5) return "purple-500";
    return "green-700";
}

/** 자신 제외, 3단계+ 조상에서만 상속되는 입력란 (출처 깊이 포함) */
export function getInventoryInheritedFormFields(
    categories: InventoryCategory[],
    categoryId: string
): InventoryInheritedFormField[] {
    const ancestors = getFormConfigContributors(categories, categoryId).filter(
        (c) => c.id !== categoryId
    );
    const out: InventoryInheritedFormField[] = [];
    const indexByKey = new Map<string, number>();
    for (const ancestor of ancestors) {
        const sourceDepth = getInventoryCategoryDepth(categories, ancestor.id);
        for (const field of ancestor.formFields) {
            const labelKey = field.label.trim().toLowerCase();
            if (!labelKey) continue;
            const key = field.id || `label:${labelKey}`;
            const existing =
                indexByKey.get(key) ?? indexByKey.get(`label:${labelKey}`);
            const next: InventoryInheritedFormField = {
                ...field,
                sourceDepth,
                sourceName: ancestor.name,
            };
            if (existing != null) {
                out[existing] = next;
                indexByKey.set(key, existing);
                indexByKey.set(`label:${labelKey}`, existing);
                continue;
            }
            indexByKey.set(key, out.length);
            indexByKey.set(`label:${labelKey}`, out.length);
            out.push(next);
        }
    }
    return out;
}

/** 자신 제외, 3단계+ 조상에서만 상속되는 버튼 그룹 (출처 깊이 포함) */
export function getInventoryInheritedFormButtonGroups(
    categories: InventoryCategory[],
    categoryId: string
): InventoryInheritedFormButtonGroup[] {
    const ancestors = getFormConfigContributors(categories, categoryId).filter(
        (c) => c.id !== categoryId
    );
    const byId = new Map<string, InventoryInheritedFormButtonGroup>();
    const order: string[] = [];
    for (const ancestor of ancestors) {
        const sourceDepth = getInventoryCategoryDepth(categories, ancestor.id);
        for (const group of ancestor.formButtonGroups) {
            if (!byId.has(group.id)) order.push(group.id);
            byId.set(group.id, {
                ...group,
                buttons: group.buttons.map((b) => ({ ...b })),
                sourceCategoryId: ancestor.id,
                sourceDepth,
                sourceName: ancestor.name,
            });
        }
    }
    return order.map((id) => byId.get(id)!);
}

/** 자신 제외, 3단계+ 조상에서만 상속되는 해시태그 (출처 깊이 포함) */
export function getInventoryInheritedFormHashtags(
    categories: InventoryCategory[],
    categoryId: string
): InventoryInheritedFormHashtag[] {
    const ancestors = getFormConfigContributors(categories, categoryId).filter(
        (c) => c.id !== categoryId
    );
    const out: InventoryInheritedFormHashtag[] = [];
    const seen = new Set<string>();
    for (const ancestor of ancestors) {
        const sourceDepth = getInventoryCategoryDepth(categories, ancestor.id);
        for (const tag of ancestor.formHashtags) {
            const key = tag.label.trim().toLowerCase();
            if (!key) continue;
            if (seen.has(key)) {
                const idx = out.findIndex(
                    (t) => t.label.trim().toLowerCase() === key
                );
                if (idx >= 0) {
                    out[idx] = {
                        ...tag,
                        sourceDepth,
                        sourceName: ancestor.name,
                    };
                }
                continue;
            }
            seen.add(key);
            out.push({
                ...tag,
                sourceDepth,
                sourceName: ancestor.name,
            });
        }
    }
    return out;
}

function mergeInheritedFormFields(
    layers: InventoryCategoryFormField[][]
): InventoryCategoryFormField[] {
    const out: InventoryCategoryFormField[] = [];
    const indexByKey = new Map<string, number>();
    for (const fields of layers) {
        for (const field of fields) {
            const labelKey = field.label.trim().toLowerCase();
            const key = field.id || `label:${labelKey}`;
            const existing = indexByKey.get(key) ?? indexByKey.get(`label:${labelKey}`);
            if (existing != null) {
                out[existing] = { ...field };
                indexByKey.set(key, existing);
                indexByKey.set(`label:${labelKey}`, existing);
                continue;
            }
            indexByKey.set(key, out.length);
            indexByKey.set(`label:${labelKey}`, out.length);
            out.push({ ...field });
        }
    }
    return out;
}

function mergeInheritedButtonGroups(
    layers: InventoryCategoryFormButtonGroup[][]
): InventoryCategoryFormButtonGroup[] {
    const byId = new Map<string, InventoryCategoryFormButtonGroup>();
    const order: string[] = [];
    for (const groups of layers) {
        for (const group of groups) {
            if (!byId.has(group.id)) order.push(group.id);
            byId.set(group.id, {
                ...group,
                buttons: group.buttons.map((b) => ({ ...b })),
            });
        }
    }
    return order.map((id) => byId.get(id)!);
}

function mergeInheritedHashtags(
    layers: InventoryCategoryFormHashtag[][]
): InventoryCategoryFormHashtag[] {
    const out: InventoryCategoryFormHashtag[] = [];
    const seen = new Set<string>();
    for (const tags of layers) {
        for (const tag of tags) {
            const key = tag.label.trim().toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            out.push({ ...tag });
        }
    }
    return out;
}

/**
 * 등록/상세용 입력란.
 * allCategories를 주면 3단계 이상 조상 설정을 하위로 상속·병합한다.
 */
export function resolveInventoryCategoryFormFields(
    category: InventoryCategory | null | undefined,
    allCategories?: InventoryCategory[]
): InventoryCategoryFormField[] {
    if (!category) return withInventoryDefaultQuantityField([]);
    if (!allCategories?.length) {
        return withInventoryDefaultQuantityField(category.formFields);
    }
    const disabled = new Set(category.disabledInheritedFieldIds);
    const ancestors = getFormConfigContributors(allCategories, category.id).filter(
        (c) => c.id !== category.id
    );
    const inherited = mergeInheritedFormFields(ancestors.map((c) => c.formFields)).filter(
        (f) => !disabled.has(f.id)
    );
    const merged = mergeInheritedFormFields([inherited, category.formFields]);
    return withInventoryDefaultQuantityField(merged);
}

/**
 * 등록/상세용 버튼 그룹.
 * allCategories를 주면 3단계 이상 조상 설정을 하위로 상속·병합한다.
 */
export function resolveInventoryCategoryFormButtonGroups(
    category: InventoryCategory | null | undefined,
    allCategories?: InventoryCategory[]
): InventoryCategoryFormButtonGroup[] {
    if (!category) return [];
    if (!allCategories?.length) {
        return category.formButtonGroups.map((g) => ({
            ...g,
            buttons: g.buttons.map((b) => ({ ...b })),
        }));
    }
    const disabled = new Set(category.disabledInheritedButtonGroupIds);
    const ancestors = getFormConfigContributors(allCategories, category.id).filter(
        (c) => c.id !== category.id
    );
    const inherited = mergeInheritedButtonGroups(
        ancestors.map((c) => c.formButtonGroups)
    ).filter((g) => !disabled.has(g.id));
    return mergeInheritedButtonGroups([inherited, category.formButtonGroups]);
}

/** 등록/상세용 해시태그 (3단계+ 상속) */
export function resolveInventoryCategoryFormHashtags(
    category: InventoryCategory | null | undefined,
    allCategories?: InventoryCategory[]
): InventoryCategoryFormHashtag[] {
    if (!category) return [];
    if (!allCategories?.length) {
        return category.formHashtags.map((h) => ({ ...h }));
    }
    const disabled = new Set(category.disabledInheritedHashtagIds);
    const ancestors = getFormConfigContributors(allCategories, category.id).filter(
        (c) => c.id !== category.id
    );
    const inherited = mergeInheritedHashtags(ancestors.map((c) => c.formHashtags)).filter(
        (h) => !disabled.has(h.id)
    );
    return mergeInheritedHashtags([inherited, category.formHashtags]);
}

export interface InventoryStats {
    totalItems: number;
    lowStockItems: number;
    unlocatedItems: number;
    categoryCount: number;
    /** 미분류 자재 수 */
    uncategorizedItems: number;
}

export interface InventoryListFilters {
    site?: InventorySite;
    search?: string;
    categoryId?: string | null;
    locationId?: string | null;
    status?: InventoryItemStatus | "all" | null;
}

export interface CreateInventoryItemInput {
    site: InventorySite;
    name: string;
    spec?: string;
    categoryId?: string | null;
    unit?: string;
    minQuantity?: number;
    note?: string;
    formData?: InventoryItemFormData;
    /** 단일 재고(하위 호환). stocks가 있으면 무시 */
    quantity?: number;
    locationId?: string | null;
    slotCode?: string;
    stocks?: Array<{
        site?: InventorySite;
        locationId: string | null;
        slotCode: string;
        quantity: number;
    }>;
    photos?: File[];
}

function fileExtension(file: File) {
    const ext = file.name.includes(".") ? file.name.split(".").pop() || "" : "";
    const safe = ext.replace(/[^a-zA-Z0-9]/g, "");
    return safe || "bin";
}

function formatDateLabel(dateString: string) {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return "";
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}.${m}.${d}`;
}

function toNumber(value: unknown) {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
}

export function computeItemStatus(
    totalQuantity: number,
    minQuantity: number,
    hasUnlocated: boolean
): InventoryItemStatus {
    if (hasUnlocated) return "unlocated";
    if (totalQuantity <= minQuantity) return "low";
    return "normal";
}

export function inventorySiteLabel(site: InventorySite): string {
    return site === "workteam" ? "작업팀" : "공장";
}

export function inventoryStatusLabel(
    status: InventoryItemStatus,
    site?: InventorySite
) {
    if (status === "low") return { label: "부족", color: "red-500" };
    if (status === "unlocated") {
        return {
            label: site ? inventorySiteLabel(site) : "위치 미지정",
            color: "orange-500",
        };
    }
    return { label: "정상", color: "green-500" };
}

function locationLabel(locationName: string | null, slotCode: string) {
    const slot = slotCode.trim();
    if (locationName && slot) return `${locationName} ${slot}`;
    if (locationName) return locationName;
    if (slot) return slot;
    return "";
}

/** 리스트·배지용 현재 위치 문구 (1차 사이트 ~ 세부 위치) */
export function formatInventoryPrimaryLocationLabel(
    site: InventorySite,
    locationName: string | null | undefined,
    slotCode = ""
): string {
    const siteLabel = inventorySiteLabel(site);
    const loc = locationLabel(locationName ?? null, slotCode);
    if (!loc) return siteLabel;
    return `${siteLabel} · ${loc}`;
}

const SIGNED_URL_TTL_SEC = 60 * 60 * 12;
/** 만료 전 여유를 두고 재발급 */
const SIGNED_URL_REUSE_MS = (SIGNED_URL_TTL_SEC - 60 * 30) * 1000;
/** createSignedUrls 한 번에 너무 많이 넣으면 일부 path만 실패하는 경우가 있어 청크 처리 */
const SIGN_CHUNK_SIZE = 40;
/**
 * 서명 URL 캐시. 같은 path에 같은 URL을 돌려줘야 브라우저 이미지 캐시가 적중한다
 * (매번 새로 서명하면 쿼리스트링이 바뀌어 다시 다운로드됨).
 */
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

async function signPathsChunk(
    paths: string[],
    now: number
): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (paths.length === 0) return map;
    const urls = await createStorageSignedUrls(PHOTO_BUCKET, paths, SIGNED_URL_TTL_SEC);
    paths.forEach((path, i) => {
        const url = urls[i];
        if (!url) {
            console.warn("[inventory] sign path failed:", path);
            return;
        }
        map.set(path, url);
        signedUrlCache.set(path, {
            url,
            expiresAt: now + SIGNED_URL_REUSE_MS,
        });
    });
    return map;
}

async function signPaths(paths: string[]) {
    const map = new Map<string, string>();
    const now = Date.now();
    const missing: string[] = [];
    for (const path of new Set(paths.filter(Boolean))) {
        const cached = signedUrlCache.get(path);
        if (cached && cached.expiresAt > now) map.set(path, cached.url);
        else missing.push(path);
    }
    if (missing.length === 0) return map;

    // 묶음은 크기만 나누고 요청은 동시에 보낸다 (차례로 보내면 묶음 수만큼 기다림이 늘어난다)
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += SIGN_CHUNK_SIZE) {
        chunks.push(missing.slice(i, i + SIGN_CHUNK_SIZE));
    }
    const signedChunks = await Promise.all(
        chunks.map((chunk) => signPathsChunk(chunk, now))
    );
    const failed: string[] = [];
    chunks.forEach((chunk, index) => {
        const signed = signedChunks[index];
        for (const path of chunk) {
            const url = signed.get(path);
            if (url) map.set(path, url);
            else failed.push(path);
        }
    });

    // 일시 실패 path만 한 번 더 시도
    if (failed.length > 0) {
        await new Promise((r) => setTimeout(r, 250));
        const retryAt = Date.now();
        for (let i = 0; i < failed.length; i += SIGN_CHUNK_SIZE) {
            const chunk = failed.slice(i, i + SIGN_CHUNK_SIZE);
            const signed = await signPathsChunk(chunk, retryAt);
            for (const [path, url] of signed) map.set(path, url);
        }
    }

    return map;
}

/**
 * 보기 주소 하나를 요청한다. 짧은 시간 안에 들어온 요청은 모아서 한 번에 받는다
 * (화면에 보이는 사진마다 따로 보내지 않게). 이미 받은 주소는 바로 돌려준다.
 */
const SIGN_BATCH_WAIT_MS = 30;
const pendingSignRequests = new Map<string, Array<(url: string | null) => void>>();
let pendingSignTimer: ReturnType<typeof setTimeout> | null = null;

function flushPendingSignRequests() {
    pendingSignTimer = null;
    const batch = new Map(pendingSignRequests);
    pendingSignRequests.clear();
    void signPaths([...batch.keys()])
        .then((map) => {
            for (const [path, resolvers] of batch) {
                const url = map.get(path) ?? null;
                resolvers.forEach((resolve) => resolve(url));
            }
        })
        .catch(() => {
            for (const resolvers of batch.values()) resolvers.forEach((resolve) => resolve(null));
        });
}

export function requestSignedStorageUrl(path: string): Promise<string | null> {
    if (!path) return Promise.resolve(null);
    const cached = signedUrlCache.get(path);
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.url);
    return new Promise((resolve) => {
        const resolvers = pendingSignRequests.get(path);
        if (resolvers) resolvers.push(resolve);
        else pendingSignRequests.set(path, [resolve]);
        pendingSignTimer ??= setTimeout(flushPendingSignRequests, SIGN_BATCH_WAIT_MS);
    });
}

/** 로드 실패 시 캐시 비우고 서명 URL 재발급 */
export async function refreshSignedStorageUrl(
    path: string
): Promise<string | null> {
    if (!path) return null;
    signedUrlCache.delete(path);
    const map = await signPaths([path]);
    return map.get(path) ?? null;
}

/** 서명 URL에서 storage path 추출 (img onError 재시도용) */
export function storagePathFromSignedUrl(url: string): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url);
        const markers = [
            `/object/sign/${PHOTO_BUCKET}/`,
            `/object/authenticated/${PHOTO_BUCKET}/`,
            `/object/public/${PHOTO_BUCKET}/`,
        ];
        for (const marker of markers) {
            const idx = parsed.pathname.indexOf(marker);
            if (idx >= 0) {
                return decodeURIComponent(
                    parsed.pathname.slice(idx + marker.length)
                );
            }
        }
    } catch {
        return null;
    }
    return null;
}

const CATEGORY_CACHE_MS = 30_000;
let categoryCache: { data: InventoryCategory[]; at: number } | null = null;
let categoryInFlight: Promise<InventoryCategory[]> | null = null;

/** 카테고리 변경 후 호출 — 다음 조회는 서버에서 새로 받음 */
export function invalidateInventoryCategoriesCache() {
    categoryCache = null;
    categoryInFlight = null;
}

/**
 * 짧은 캐시 + 동시 요청 합치기 (목록·상세·패널이 동시에 불러도 1번만 조회).
 * 캐시에는 사진 주소 없이 담고, signImages(기본 true)면 돌려주기 전에 사진 주소를 붙인다.
 * signImages: false 는 사진을 화면에 보일 때 받는 화면(재고 현황)용이다 — imageUrl 이 null 이다.
 */
export async function fetchInventoryCategories(
    options: { force?: boolean; signImages?: boolean } = {}
): Promise<InventoryCategory[]> {
    const categories = await fetchUnsignedInventoryCategories(options.force === true);
    return options.signImages === false ? categories : signInventoryCategoryImages(categories);
}

async function signInventoryCategoryImages(
    categories: InventoryCategory[]
): Promise<InventoryCategory[]> {
    const signed = await signPaths(
        categories.map((row) => row.imagePath).filter((path): path is string => !!path)
    );
    return categories.map((row) => ({
        ...row,
        imageUrl: row.imagePath ? signed.get(row.imagePath) ?? null : null,
    }));
}

async function fetchUnsignedInventoryCategories(force: boolean): Promise<InventoryCategory[]> {
    if (!force) {
        if (categoryInFlight) return categoryInFlight;
        if (categoryCache && Date.now() - categoryCache.at < CATEGORY_CACHE_MS) {
            return categoryCache.data;
        }
    }
    const request = fetchInventoryCategoriesFromServer()
        .then((data) => {
            if (categoryInFlight === request) {
                categoryCache = { data, at: Date.now() };
                categoryInFlight = null;
            }
            return data;
        })
        .catch((error) => {
            if (categoryInFlight === request) categoryInFlight = null;
            throw error;
        });
    categoryInFlight = request;
    return request;
}

async function fetchInventoryCategoriesFromServer(): Promise<InventoryCategory[]> {
    const { data, error } = await supabase
        .from("inventory_categories")
        .select("id, parent_id, name, sort_order, is_active, metadata")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
    if (error) throw new Error(error.message || "카테고리를 불러오지 못했습니다.");

    const mapped = (data ?? []).map((row) => {
        const imagePath = parseCategoryImagePath(row.metadata);
        const systemKey = parseCategorySystemKey(row.metadata);
        return {
            id: row.id,
            parentId: row.parent_id ?? null,
            name: normalizeInventoryCategoryDisplayName(row.name, systemKey),
            sortOrder: row.sort_order ?? 0,
            isActive: row.is_active !== false,
            formFields: parseCategoryFormFields(row.metadata),
            formButtonGroups: parseCategoryFormButtonGroups(row.metadata),
            formHashtags: parseCategoryFormHashtags(row.metadata),
            disabledInheritedFieldIds: parseDisabledInheritedFieldIds(row.metadata),
            disabledInheritedButtonGroupIds: parseDisabledInheritedButtonGroupIds(row.metadata),
            disabledInheritedHashtagIds: parseDisabledInheritedHashtagIds(row.metadata),
            imagePath,
            imageUrl: null as string | null,
            systemKey,
        };
    });
    // 사진 주소는 여기서 받지 않는다 — fetchInventoryCategories 가 필요할 때만 붙인다
    return mapped;
}

export async function createInventoryCategory(
    name: string,
    parentId?: string | null
): Promise<InventoryCategory> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("카테고리명을 입력해 주세요.");

    const categories = await fetchInventoryCategories({ force: true });
    if (parentId) {
        const parent = categories.find((c) => c.id === parentId);
        if (!parent) throw new Error("상위 카테고리를 찾을 수 없습니다.");
        const parentDepth = getInventoryCategoryDepth(categories, parentId);
        if (parentDepth >= INVENTORY_CATEGORY_MAX_DEPTH) {
            throw new Error(`카테고리는 최대 ${INVENTORY_CATEGORY_MAX_DEPTH}단계까지 만들 수 있습니다.`);
        }
    }

    const { data, error } = await supabase
        .from("inventory_categories")
        .insert({
            name: trimmed,
            parent_id: parentId || null,
            sort_order: 999,
        })
        .select("id, parent_id, name, sort_order, is_active")
        .single();
    if (error || !data) {
        const msg = error?.message || "";
        if (
            msg.includes("inventory_categories_parent_name_unique") ||
            msg.includes("duplicate key")
        ) {
            throw new Error(
                `같은 상위 아래에 "${trimmed}" 카테고리가 이미 있습니다.`
            );
        }
        throw new Error(msg || "카테고리 추가에 실패했습니다.");
    }
    invalidateInventoryCategoriesCache();
    return {
        id: data.id,
        parentId: data.parent_id ?? null,
        name: data.name,
        sortOrder: data.sort_order ?? 0,
        isActive: data.is_active !== false,
        formFields: [],
        formButtonGroups: [],
        formHashtags: [],
        disabledInheritedFieldIds: [],
        disabledInheritedButtonGroupIds: [],
        disabledInheritedHashtagIds: [],
        imagePath: null,
        imageUrl: null,
        systemKey: null,
    };
}

/** 카테고리 생김새 사진 업로드/교체 */
export async function updateInventoryCategoryImage(
    categoryId: string,
    file: File
): Promise<{ imagePath: string; imageUrl: string }> {
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error("로그인 정보를 확인할 수 없습니다.");

    const { data: existing, error: fetchError } = await supabase
        .from("inventory_categories")
        .select("metadata")
        .eq("id", categoryId)
        .single();
    if (fetchError) throw new Error(fetchError.message || "카테고리를 불러오지 못했습니다.");

    const prevMeta =
        existing?.metadata && typeof existing.metadata === "object"
            ? { ...(existing.metadata as Record<string, unknown>) }
            : {};
    const prevPath = parseCategoryImagePath(prevMeta);

    const uploadFile = await compressReceiptImage(file);
    const path = `${user.id}/categories/${categoryId}/${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 10)}.${fileExtension(uploadFile)}`;
    try {
        await uploadStorageFile(PHOTO_BUCKET, path, uploadFile, {
            contentType: uploadFile.type || "image/jpeg",
        });
    } catch (uploadError) {
        throw new Error((uploadError as Error)?.message || "사진 업로드에 실패했습니다.");
    }

    const { error: updateError } = await supabase
        .from("inventory_categories")
        .update({
            metadata: { ...prevMeta, imagePath: path },
            updated_at: new Date().toISOString(),
        })
        .eq("id", categoryId);
    if (updateError) {
        await removeStorageFiles(PHOTO_BUCKET, [path]).catch((e) => console.warn("[inventory] 사진 정리 실패:", e));
        throw new Error(updateError.message || "사진 저장에 실패했습니다.");
    }
    invalidateInventoryCategoriesCache();

    if (prevPath && prevPath !== path) {
        signedUrlCache.delete(prevPath);
        void removeStorageFiles(PHOTO_BUCKET, [prevPath]).catch((e) => console.warn("[inventory] 사진 정리 실패:", e));
    }

    const signed = await signPaths([path]);
    return {
        imagePath: path,
        imageUrl: signed.get(path) || "",
    };
}

/** 카테고리 생김새 사진 삭제 */
export async function removeInventoryCategoryImage(categoryId: string): Promise<void> {
    const { data: existing, error: fetchError } = await supabase
        .from("inventory_categories")
        .select("metadata")
        .eq("id", categoryId)
        .single();
    if (fetchError) throw new Error(fetchError.message || "카테고리를 불러오지 못했습니다.");

    const prevMeta =
        existing?.metadata && typeof existing.metadata === "object"
            ? { ...(existing.metadata as Record<string, unknown>) }
            : {};
    const prevPath = parseCategoryImagePath(prevMeta);
    if (!prevPath) return;

    const { imagePath: _removed, ...restMeta } = prevMeta as Record<string, unknown> & {
        imagePath?: unknown;
    };
    void _removed;

    const { error: updateError } = await supabase
        .from("inventory_categories")
        .update({
            metadata: restMeta,
            updated_at: new Date().toISOString(),
        })
        .eq("id", categoryId);
    if (updateError) throw new Error(updateError.message || "사진 삭제에 실패했습니다.");
    invalidateInventoryCategoriesCache();
    signedUrlCache.delete(prevPath);

    void removeStorageFiles(PHOTO_BUCKET, [prevPath]).catch((e) => console.warn("[inventory] 사진 정리 실패:", e));
}

export async function updateInventoryCategoryFormConfig(
    categoryId: string,
    config: {
        formFields: InventoryCategoryFormField[];
        formButtonGroups: InventoryCategoryFormButtonGroup[];
        formHashtags: InventoryCategoryFormHashtag[];
        disabledInheritedFieldIds?: string[];
        disabledInheritedButtonGroupIds?: string[];
        disabledInheritedHashtagIds?: string[];
    }
): Promise<{
    formFields: InventoryCategoryFormField[];
    formButtonGroups: InventoryCategoryFormButtonGroup[];
    formHashtags: InventoryCategoryFormHashtag[];
    disabledInheritedFieldIds: string[];
    disabledInheritedButtonGroupIds: string[];
    disabledInheritedHashtagIds: string[];
}> {
    const formFields = config.formFields
        .map((field) => {
            const isDate = field.kind === "date";
            const dday = isDate && field.dday === true;
            const warnRaw = field.ddayWarnDays;
            const ddayWarnDays =
                dday &&
                typeof warnRaw === "number" &&
                Number.isFinite(warnRaw) &&
                warnRaw >= 0
                    ? Math.floor(warnRaw)
                    : dday
                      ? INVENTORY_DATE_DDAY_DEFAULT_WARN_DAYS
                      : undefined;
            return {
                id: field.id || crypto.randomUUID(),
                label: field.label.trim(),
                unit: isDate ? "" : field.unit.trim(),
                ...(isDate ? { kind: "date" as const } : {}),
                ...(!isDate && field.unitFirst ? { unitFirst: true as const } : {}),
                ...(dday ? { dday: true as const } : {}),
                ...(ddayWarnDays != null ? { ddayWarnDays } : {}),
            };
        })
        .filter((field) => field.label.length > 0);

    const formButtonGroups = config.formButtonGroups
        .map((group, index) => {
            const name = group.name.trim() || `그룹 ${index + 1}`;
            const buttons = group.buttons
                .map((button) => ({
                    id: button.id || crypto.randomUUID(),
                    label: button.label.trim(),
                }))
                .filter((button) => button.label.length > 0);
            return {
                id: group.id || crypto.randomUUID(),
                name,
                selection:
                    group.selection === "single"
                        ? ("single" as const)
                        : ("multiple" as const),
                buttons,
            };
        })
        .filter((group) => group.name.length > 0);

    const formHashtags = config.formHashtags
        .map((tag) => ({
            id: tag.id || crypto.randomUUID(),
            label: normalizeHashtagLabel(tag.label),
        }))
        .filter((tag) => tag.label.length > 1);

    const { data: existing, error: fetchError } = await supabase
        .from("inventory_categories")
        .select("metadata")
        .eq("id", categoryId)
        .single();
    if (fetchError) throw new Error(fetchError.message || "카테고리를 불러오지 못했습니다.");

    const prevMeta =
        existing?.metadata && typeof existing.metadata === "object"
            ? { ...(existing.metadata as Record<string, unknown>) }
            : {};
    // formButtons(구버전)는 제거해 이중 저장 방지
    const { formButtons: _legacyButtons, ...restMeta } = prevMeta as Record<
        string,
        unknown
    > & { formButtons?: unknown };
    void _legacyButtons;
    const disabledInheritedFieldIds = parseIdList(config.disabledInheritedFieldIds);
    const disabledInheritedButtonGroupIds = parseIdList(
        config.disabledInheritedButtonGroupIds
    );
    const disabledInheritedHashtagIds = parseIdList(config.disabledInheritedHashtagIds);
    const nextMeta = {
        ...restMeta,
        formFields,
        formButtonGroups,
        formHashtags,
        disabledInheritedFieldIds,
        disabledInheritedButtonGroupIds,
        disabledInheritedHashtagIds,
    };

    const { error } = await supabase
        .from("inventory_categories")
        .update({
            metadata: nextMeta,
            updated_at: new Date().toISOString(),
        })
        .eq("id", categoryId);
    if (error) throw new Error(error.message || "입력 항목 설정 저장에 실패했습니다.");
    invalidateInventoryCategoriesCache();
    return {
        formFields,
        formButtonGroups,
        formHashtags,
        disabledInheritedFieldIds,
        disabledInheritedButtonGroupIds,
        disabledInheritedHashtagIds,
    };
}

/** @deprecated updateInventoryCategoryFormConfig 사용 */
export async function updateInventoryCategoryFormFields(
    categoryId: string,
    formFields: InventoryCategoryFormField[]
): Promise<InventoryCategoryFormField[]> {
    const { data: existing, error: fetchError } = await supabase
        .from("inventory_categories")
        .select("metadata")
        .eq("id", categoryId)
        .single();
    if (fetchError) throw new Error(fetchError.message || "카테고리를 불러오지 못했습니다.");
    const formButtonGroups = parseCategoryFormButtonGroups(existing?.metadata);
    const formHashtags = parseCategoryFormHashtags(existing?.metadata);
    const result = await updateInventoryCategoryFormConfig(categoryId, {
        formFields,
        formButtonGroups,
        formHashtags,
    });
    return result.formFields;
}

export async function updateInventoryCategoryName(
    categoryId: string,
    name: string
): Promise<InventoryCategory> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("카테고리명을 입력해 주세요.");

    const { data, error } = await supabase
        .from("inventory_categories")
        .update({ name: trimmed, updated_at: new Date().toISOString() })
        .eq("id", categoryId)
        .select("id, parent_id, name, sort_order, is_active, metadata")
        .single();
    if (error || !data) throw new Error(error?.message || "카테고리명 변경에 실패했습니다.");
    invalidateInventoryCategoriesCache();
    const imagePath = parseCategoryImagePath(data.metadata);
    const systemKey = parseCategorySystemKey(data.metadata);
    const signed = imagePath ? await signPaths([imagePath]) : new Map<string, string>();
    return {
        id: data.id,
        parentId: data.parent_id ?? null,
        name: normalizeInventoryCategoryDisplayName(data.name, systemKey),
        sortOrder: data.sort_order ?? 0,
        isActive: data.is_active !== false,
        formFields: parseCategoryFormFields(data.metadata),
        formButtonGroups: parseCategoryFormButtonGroups(data.metadata),
        formHashtags: parseCategoryFormHashtags(data.metadata),
        disabledInheritedFieldIds: parseDisabledInheritedFieldIds(data.metadata),
        disabledInheritedButtonGroupIds: parseDisabledInheritedButtonGroupIds(
            data.metadata
        ),
        disabledInheritedHashtagIds: parseDisabledInheritedHashtagIds(data.metadata),
        imagePath,
        imageUrl: imagePath ? signed.get(imagePath) ?? null : null,
        systemKey,
    };
}

export async function deleteInventoryCategory(categoryId: string): Promise<void> {
    const categories = await fetchInventoryCategories({ force: true });
    const target = categories.find((c) => c.id === categoryId);
    if (target && isInventoryUncategorizedCategory(target)) {
        throw new Error("「미분류」는 삭제할 수 없습니다.");
    }
    const { error } = await supabase.from("inventory_categories").delete().eq("id", categoryId);
    if (error) throw new Error(error.message || "카테고리 삭제에 실패했습니다.");
    invalidateInventoryCategoriesCache();
}

/** 같은 부모(형제) 안에서 위/아래로 순서 교환 */
export async function moveInventoryCategory(
    categoryId: string,
    direction: "up" | "down"
): Promise<void> {
    const categories = await fetchInventoryCategories({ force: true });
    const current = categories.find((c) => c.id === categoryId);
    if (!current) throw new Error("카테고리를 찾을 수 없습니다.");

    const siblings = categories
        .filter((c) => c.parentId === current.parentId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko"));

    const index = siblings.findIndex((c) => c.id === categoryId);
    if (index < 0) throw new Error("카테고리를 찾을 수 없습니다.");

    const swapIndex = direction === "up" ? index - 1 : index + 1;
    if (swapIndex < 0 || swapIndex >= siblings.length) {
        throw new Error(
            direction === "up" ? "더 이상 위로 이동할 수 없습니다." : "더 이상 아래로 이동할 수 없습니다."
        );
    }

    const reordered = [...siblings];
    [reordered[index], reordered[swapIndex]] = [reordered[swapIndex], reordered[index]];

    const results = await Promise.all(
        reordered.map((cat, i) =>
            supabase
                .from("inventory_categories")
                .update({ sort_order: (i + 1) * 10 })
                .eq("id", cat.id)
        )
    );
    invalidateInventoryCategoriesCache();
    const failed = results.find((r) => r.error);
    if (failed?.error) {
        throw new Error(failed.error.message || "카테고리 순서 변경에 실패했습니다.");
    }
}

function normalizeInventorySite(value: unknown): InventorySite {
    // 구 site 키 ulsan → workteam(작업팀)
    if (value === "workteam" || value === "ulsan") return "workteam";
    return "factory";
}

export async function fetchInventoryLocations(site?: InventorySite): Promise<InventoryLocation[]> {
    let query = supabase
        .from("inventory_locations")
        .select("id, parent_id, name, kind, sort_order, site")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
    if (site) query = query.eq("site", site);
    const { data, error } = await query;
    if (error) throw new Error(error.message || "보관 위치를 불러오지 못했습니다.");
    return (data ?? []).map((row) => ({
        id: row.id,
        parentId: row.parent_id,
        name: row.name,
        kind: (row.kind as InventoryLocationKind) || "zone",
        sortOrder: row.sort_order ?? 0,
        site: normalizeInventorySite(row.site),
    }));
}

export async function createInventoryLocation(input: {
    site: InventorySite;
    name: string;
    kind?: InventoryLocationKind;
    parentId?: string | null;
}): Promise<InventoryLocation> {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error("위치명을 입력해 주세요.");
    const site = normalizeInventorySite(input.site);
    const parentId = input.parentId || null;
    let parentDepth = 0;
    if (parentId) {
        const locations = await fetchInventoryLocations();
        const parent = locations.find((l) => l.id === parentId);
        if (!parent) throw new Error("상위 위치를 찾을 수 없습니다.");
        if (parent.site !== site) {
            throw new Error("상위 위치와 사이트가 일치하지 않습니다.");
        }
        parentDepth = getInventoryLocationDepth(locations, parentId);
        if (parentDepth >= INVENTORY_LOCATION_MAX_DEPTH) {
            throw new Error("보관 위치는 더 이상 하위를 만들 수 없습니다.");
        }
    }
    const kind =
        input.kind ||
        (parentDepth >= 2
            ? ("other" as InventoryLocationKind)
            : parentId
              ? ("shelf" as InventoryLocationKind)
              : ("zone" as InventoryLocationKind));
    const { data, error } = await supabase
        .from("inventory_locations")
        .insert({
            site,
            name: trimmed,
            kind,
            parent_id: parentId,
            sort_order: 999,
        })
        .select("id, parent_id, name, kind, sort_order, site")
        .single();
    if (error || !data) throw new Error(error?.message || "위치 추가에 실패했습니다.");
    return {
        id: data.id,
        parentId: data.parent_id,
        name: data.name,
        kind: (data.kind as InventoryLocationKind) || "zone",
        sortOrder: data.sort_order ?? 0,
        site: normalizeInventorySite(data.site),
    };
}

export async function updateInventoryLocationName(
    locationId: string,
    name: string
): Promise<InventoryLocation> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("위치명을 입력해 주세요.");
    const { data, error } = await supabase
        .from("inventory_locations")
        .update({ name: trimmed })
        .eq("id", locationId)
        .select("id, parent_id, name, kind, sort_order, site")
        .single();
    if (error || !data) throw new Error(error?.message || "위치명 변경에 실패했습니다.");
    return {
        id: data.id,
        parentId: data.parent_id,
        name: data.name,
        kind: (data.kind as InventoryLocationKind) || "zone",
        sortOrder: data.sort_order ?? 0,
        site: normalizeInventorySite(data.site),
    };
}

function collectInventoryLocationDescendantIds(
    locations: InventoryLocation[],
    locationId: string
): string[] {
    const children = locations.filter((l) => l.parentId === locationId);
    return children.flatMap((child) => [
        ...collectInventoryLocationDescendantIds(locations, child.id),
        child.id,
    ]);
}

export async function deleteInventoryLocation(locationId: string): Promise<void> {
    const { data, error } = await supabase.rpc("inventory_delete_location_tree", {
        p_location_id: locationId,
    });
    if (error) throw writeError(error);
    if (data !== locationId) throw new Error("위치 삭제 결과를 확인할 수 없습니다.");
}

type RawItem = {
    id: string;
    revision?: number;
    name: string;
    spec: string | null;
    site?: string | null;
    category_id: string | null;
    unit: string | null;
    min_quantity: number | string | null;
    note: string | null;
    metadata?: unknown;
    created_by: string | null;
    updated_at: string;
    inventory_categories: { id: string; name: string } | { id: string; name: string }[] | null;
    inventory_stocks: Array<{
        id: string;
        revision?: number;
        location_id: string | null;
        slot_code: string | null;
        quantity: number | string | null;
        inventory_locations:
            | { id: string; name: string; site?: string | null }
            | { id: string; name: string; site?: string | null }[]
            | null;
    }> | null;
    inventory_item_photos: Array<{
        id: string;
        storage_path: string;
        file_name: string | null;
        content_type: string | null;
        sort_order: number | null;
    }> | null;
};

function categoryFromJoin(
    join: RawItem["inventory_categories"]
): { id: string; name: string } | null {
    if (!join) return null;
    return Array.isArray(join) ? join[0] ?? null : join;
}

function locationFromJoin(
    join:
        | { id: string; name: string; site?: string | null }
        | { id: string; name: string; site?: string | null }[]
        | null
        | undefined
): { id: string; name: string; site: InventorySite | null } | null {
    if (!join) return null;
    const row = Array.isArray(join) ? join[0] ?? null : join;
    if (!row) return null;
    return {
        id: row.id,
        name: row.name,
        site: row.site != null ? normalizeInventorySite(row.site) : null,
    };
}

function mapRawItem(row: RawItem, signedByPath: Map<string, string>): InventoryItemListRow {
    const category = categoryFromJoin(row.inventory_categories);
    const stocks: InventoryStock[] = (row.inventory_stocks ?? []).map((stock) => {
        const loc = locationFromJoin(stock.inventory_locations);
        return {
            id: stock.id,
            revision: stock.revision,
            locationId: stock.location_id,
            locationName: loc?.name ?? null,
            locationSite: loc?.site ?? null,
            slotCode: stock.slot_code?.trim() || "",
            quantity: toNumber(stock.quantity),
        };
    });
    const totalQuantity = stocks.reduce((sum, s) => sum + s.quantity, 0);
    const hasUnlocated = stocks.some((s) => s.quantity > 0 && !s.locationId);
    const minQuantity = toNumber(row.min_quantity);
    const finalStatus = computeItemStatus(totalQuantity, minQuantity, hasUnlocated);

    const site = normalizeInventorySite(row.site);
    const primaryStock =
        stocks.find((s) => s.quantity > 0 && s.locationId) ?? stocks.find((s) => s.quantity > 0);
    const primary = formatInventoryPrimaryLocationLabel(
        primaryStock?.locationSite ?? site,
        primaryStock?.locationId ? primaryStock.locationName : null,
        primaryStock?.locationId ? primaryStock.slotCode : ""
    );

    const photos = [...(row.inventory_item_photos ?? [])].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
    );
    const thumbPath = photos[0]?.storage_path ?? null;

    return {
        id: row.id,
        name: row.name,
        spec: row.spec?.trim() || "",
        site,
        categoryId: category?.id ?? row.category_id,
        categoryName: category?.name ?? null,
        unit: row.unit?.trim() || "EA",
        minQuantity,
        note: row.note?.trim() || "",
        createdBy: row.created_by,
        updatedAt: row.updated_at,
        updatedAtLabel: formatDateLabel(row.updated_at),
        totalQuantity,
        hasUnlocated,
        primaryLocationLabel: primary,
        status: finalStatus,
        thumbUrl: thumbPath ? signedByPath.get(thumbPath) ?? null : null,
        thumbPath,
        stocks,
        formData: parseInventoryItemFormData(row.metadata),
    };
}

const ITEM_SELECT = `
  id, name, spec, site, category_id, unit, min_quantity, note, created_by, updated_at,
  inventory_categories ( id, name ),
  inventory_stocks (
    id, location_id, slot_code, quantity,
    inventory_locations ( id, name, site )
  ),
  inventory_item_photos ( id, storage_path, file_name, content_type, sort_order )
`;

const ITEM_SELECT_WITH_META = `
  id, name, spec, site, category_id, unit, min_quantity, note, metadata, created_by, updated_at,
  inventory_categories ( id, name ),
  inventory_stocks (
    id, location_id, slot_code, quantity,
    inventory_locations ( id, name, site )
  ),
  inventory_item_photos ( id, storage_path, file_name, content_type, sort_order )
`;

const ITEM_DETAIL_SELECT = `
  id, revision, name, spec, site, category_id, unit, min_quantity, note, metadata, created_by, updated_at,
  inventory_categories ( id, name ),
  inventory_stocks (
    revision, id, location_id, slot_code, quantity,
    inventory_locations ( id, name, site )
  ),
  inventory_item_photos ( id, storage_path, file_name, content_type, sort_order )
`;

/** 품목 site로 먼저 자르지 않는다. 실제 재고 위치 site 필터는 fetch 단계에서 적용한다. */
async function queryInventoryItemRows(): Promise<RawItem[]> {
    const query = supabase
        .from("inventory_items")
        .select(ITEM_SELECT_WITH_META)
        .order("updated_at", { ascending: false });
    const { data, error } = await query;
    if (error && /metadata/i.test(error.message || "")) {
        const retry = await supabase
            .from("inventory_items")
            .select(ITEM_SELECT)
            .order("updated_at", { ascending: false });
        if (retry.error) throw new Error(retry.error.message || "자재 목록을 불러오지 못했습니다.");
        return (retry.data ?? []) as unknown as RawItem[];
    }
    if (error) throw new Error(error.message || "자재 목록을 불러오지 못했습니다.");
    return (data ?? []) as unknown as RawItem[];
}

/** 위치 있는 재고는 location.site, 미지정은 inventory_items.site */
export function inventoryStockBelongsToSite(
    stock: Pick<InventoryStock, "locationId" | "locationSite">,
    itemSite: InventorySite,
    site: InventorySite
): boolean {
    if (stock.locationId) return stock.locationSite === site;
    return itemSite === site;
}

/** 이미 받은 목록에 검색·카테고리·위치·상태 필터 적용 (서버 재조회 없음) */
export function filterInventoryItems(
    source: InventoryItemListRow[],
    categories: InventoryCategory[],
    filters: InventoryListFilters,
    locations: InventoryLocation[] = []
): InventoryItemListRow[] {
    const selected = filters.locationId
        ? new Set([filters.locationId, ...collectInventoryLocationDescendantIds(locations, filters.locationId)])
        : null;
    // Project onto the requested bins before search, status and counts. Retain
    // genuinely empty items only on their registration site (no location filter).
    let items = source.flatMap((item) => {
        const positive = item.stocks.filter((s) => s.quantity > 0);
        const stocks = positive.filter((s) =>
            (!filters.site || inventoryStockBelongsToSite(s, item.site, filters.site)) &&
            (!selected || (s.locationId && selected.has(s.locationId)))
        );
        if (!stocks.length && (positive.length || selected || (filters.site && item.site !== filters.site))) {
            return [];
        }
        const totalQuantity = stocks.reduce((sum, s) => sum + s.quantity, 0);
        const hasUnlocated = stocks.some((s) => !s.locationId);
        const primary = stocks.find((s) => s.locationId) ?? stocks[0];
        return [{
            ...item, stocks, totalQuantity, hasUnlocated,
            primaryLocationLabel: formatInventoryPrimaryLocationLabel(
                primary?.locationSite ?? item.site, primary?.locationName, primary?.slotCode
            ),
            status: computeItemStatus(totalQuantity, item.minQuantity, hasUnlocated),
        }];
    });
    const search = filters.search?.trim();
    if (search) {
        const flat = flattenInventoryCategories(categories);
        const flatById = new Map(flat.map((c) => [c.id, c]));

        // 카테고리명·경로·해시태그가 검색어와 맞으면 해당 카테고리(+하위) 자재 포함
        const categoryIdsMatchingSearch = new Set<string>();
        for (const cat of flat) {
            const hashtags = resolveInventoryCategoryFormHashtags(cat, categories);
            const hit =
                matchesKoreanSearch(cat.name, search) ||
                matchesKoreanSearch(cat.pathLabel, search) ||
                hashtags.some(
                    (tag) =>
                        matchesKoreanSearch(tag.label, search) ||
                        matchesKoreanSearch(tag.label.replace(/^#+/, ""), search)
                );
            if (!hit) continue;
            for (const id of getInventoryCategoryDescendantIds(categories, cat.id)) {
                categoryIdsMatchingSearch.add(id);
            }
        }

        items = items.filter((item) => {
            if (matchesKoreanSearch(item.name, search)) return true;
            if (matchesKoreanSearch(item.spec, search)) return true;
            if (matchesKoreanSearch(item.categoryName ?? "", search)) return true;
            if (
                item.categoryId &&
                categoryIdsMatchingSearch.has(item.categoryId)
            ) {
                return true;
            }
            if (matchesKoreanSearch(item.primaryLocationLabel, search)) return true;
            if (
                item.stocks.some((s) =>
                    matchesKoreanSearch(s.locationName ?? "", search)
                )
            ) {
                return true;
            }
            if (matchesKoreanSearch(item.formData.modelName ?? "", search)) {
                return true;
            }
            if (matchesKoreanSearch(item.formData.manufacturer ?? "", search)) {
                return true;
            }
            for (const value of Object.values(item.formData.fieldValues)) {
                if (matchesKoreanSearch(value, search)) return true;
            }

            const cat = item.categoryId
                ? flatById.get(item.categoryId) ?? null
                : null;
            if (cat) {
                const buttons = flattenInventoryCategoryFormButtons(
                    resolveInventoryCategoryFormButtonGroups(cat, categories)
                );
                const active = new Set(item.formData.activeButtonIds);
                if (
                    buttons.some(
                        (btn) =>
                            active.has(btn.id) &&
                            matchesKoreanSearch(btn.label, search)
                    )
                ) {
                    return true;
                }
                const hashtags = resolveInventoryCategoryFormHashtags(
                    cat,
                    categories
                );
                if (
                    hashtags.some(
                        (tag) =>
                            matchesKoreanSearch(tag.label, search) ||
                            matchesKoreanSearch(
                                tag.label.replace(/^#+/, ""),
                                search
                            )
                    )
                ) {
                    return true;
                }
            }
            return false;
        });
    }
    if (filters.categoryId) {
        // 상위 선택 시 하위 카테고리 품목도 포함
        const ids = new Set(getInventoryCategoryDescendantIds(categories, filters.categoryId));
        items = items.filter((item) => item.categoryId != null && ids.has(item.categoryId));
    }
    if (filters.status && filters.status !== "all") {
        items = items.filter((item) => item.status === filters.status);
    }
    return items;
}

/**
 * 목록 표시용: 자재 1건이라도 재고 위치가 여러 곳이면 행을 나눈다.
 * (공장 8EA / 작업팀 2EA → 2행)
 */
export function expandInventoryItemsByStock(
    items: InventoryItemListRow[],
    options: {
        locationId?: string | null;
        locations?: InventoryLocation[];
    } = {}
): InventoryItemStockListRow[] {
    const locationFilter = options.locationId || null;
    const locationMatchIds = (() => {
        if (!locationFilter) return null;
        const locs = options.locations ?? [];
        if (locs.length === 0) return new Set([locationFilter]);
        return new Set([
            locationFilter,
            ...collectInventoryLocationDescendantIds(locs, locationFilter),
        ]);
    })();

    const rows: InventoryItemStockListRow[] = [];
    for (const item of items) {
        const stocks =
            item.stocks.length > 0
                ? item.stocks
                : [
                      {
                          id: `${item.id}__empty`,
                          locationId: null,
                          locationName: null,
                          locationSite: item.site,
                          slotCode: "",
                          quantity: 0,
                      } satisfies InventoryStock,
                  ];

        for (const stock of stocks) {
            if (locationMatchIds) {
                if (!stock.locationId || !locationMatchIds.has(stock.locationId)) {
                    continue;
                }
            }

            const rowSite = stock.locationSite ?? item.site;
            const located = !!stock.locationId;
            const status: InventoryItemStatus = !located && stock.quantity > 0
                ? "unlocated"
                : item.totalQuantity <= item.minQuantity
                  ? "low"
                  : "normal";

            rows.push({
                rowKey: `${item.id}:${stock.id}`,
                itemId: item.id,
                stockId: stock.id.endsWith("__empty") ? null : stock.id,
                name: item.name,
                spec: item.spec,
                site: rowSite,
                categoryName: item.categoryName,
                unit: item.unit,
                quantity: stock.quantity,
                locationLabel: formatInventoryPrimaryLocationLabel(
                    rowSite,
                    located ? stock.locationName : null,
                    stock.slotCode
                ),
                status,
                thumbUrl: item.thumbUrl,
                updatedAtLabel: item.updatedAtLabel,
            });
        }
    }
    return mergeInventoryStockListRows(rows);
}

/**
 * 같은 자재(itemId)에서 이름·스펙·장소(라벨)가 같으면 수량 합산해 한 행으로.
 * 서로 다른 자재는 이름·스펙이 같아도 합치지 않음 (목록 2 / 상세 1 불일치 방지).
 */
export function mergeInventoryStockListRows(
    rows: InventoryItemStockListRow[]
): InventoryItemStockListRow[] {
    const map = new Map<string, InventoryItemStockListRow>();
    for (const row of rows) {
        const key = [
            row.itemId,
            row.name.trim(),
            (row.spec || "").trim(),
            row.locationLabel,
        ].join("\0");
        const existing = map.get(key);
        if (existing) {
            existing.quantity += row.quantity;
            continue;
        }
        map.set(key, { ...row, rowKey: key });
    }
    return [...map.values()];
}

export async function fetchInventoryItems(
    filters: InventoryListFilters = {},
    options: {
        categories?: InventoryCategory[];
        locations?: InventoryLocation[];
        /**
         * false 면 사진 주소를 받지 않는다(카테고리 사진 포함). thumbUrl 은 null 이고
         * thumbPath 로 화면에 보일 때 받는다 — 목록이 사진 주소를 기다리지 않게.
         */
        signImages?: boolean;
    } = {}
): Promise<InventoryItemListRow[]> {
    const signImages = options.signImages !== false;
    // 자재 조회와 카테고리 조회를 동시에. 사진 주소는 자재가 오는 즉시 받기 시작한다
    // (카테고리 조회는 카테고리 사진 주소까지 받느라 더 오래 걸린다)
    const rowsPromise = queryInventoryItemRows();
    // 목록 썸네일은 첫 사진만 필요 — 전체 사진을 서명하면 배치 실패·지연이 커짐
    const signedPromise = signImages
        ? rowsPromise.then((rows) =>
              signPaths(
                  rows
                      .map((row) => {
                          const photos = [...(row.inventory_item_photos ?? [])].sort(
                              (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
                          );
                          return photos[0]?.storage_path ?? null;
                      })
                      .filter((path): path is string => !!path)
              )
          )
        : Promise.resolve(new Map<string, string>());
    const [rows, categories, signed] = await Promise.all([
        rowsPromise,
        options.categories
            ? Promise.resolve(options.categories)
            : fetchInventoryCategories({ signImages }),
        signedPromise,
    ]);
    const flatCategories = flattenInventoryCategories(categories);
    const flatById = new Map(flatCategories.map((c) => [c.id, c]));
    const items = rows.map((row) => {
        const mapped = mapRawItem(row, signed);
        const category = mapped.categoryId ? flatById.get(mapped.categoryId) ?? null : null;
        return {
            ...mapped,
            spec: buildInventoryItemSpecLabel(
                mapped.formData,
                category,
                categories,
                mapped.spec
            ),
            // 자재 사진 없으면 카테고리 생김새로 대체
            thumbUrl:
                mapped.thumbUrl ||
                resolveInventoryCategoryImageUrl(categories, mapped.categoryId),
            thumbPath:
                mapped.thumbPath ||
                resolveInventoryCategoryImagePath(categories, mapped.categoryId),
            categoryName: mapped.categoryId
                ? category?.pathLabel ||
                  getInventoryCategoryPathLabel(categories, mapped.categoryId) ||
                  mapped.categoryName
                : null,
        };
    });

    const locations = options.locations ?? (filters.locationId ? await fetchInventoryLocations() : []);
    return filterInventoryItems(items, categories, filters, locations);
}

/** 목록·카테고리로 통계 계산 (추가 조회 없음) */
export function computeInventoryStats(
    items: InventoryItemListRow[],
    categories: InventoryCategory[]
): InventoryStats {
    return {
        totalItems: items.length,
        lowStockItems: items.filter((i) => i.status === "low").length,
        unlocatedItems: items.filter((i) => i.status === "unlocated").length,
        categoryCount: flattenInventoryCategories(categories).length,
        uncategorizedItems: (() => {
            const unc = findInventoryUncategorizedCategory(categories);
            if (!unc) return items.filter((i) => !i.categoryId).length;
            return items.filter((i) => i.categoryId === unc.id || !i.categoryId).length;
        })(),
    };
}

export async function fetchInventoryStats(items?: InventoryItemListRow[]): Promise<InventoryStats> {
    const categories = await fetchInventoryCategories();
    const list = items ?? (await fetchInventoryItems({}, { categories }));
    return computeInventoryStats(list, categories);
}

export async function fetchInventoryItemDetail(
    itemId: string,
    options: { categories?: InventoryCategory[] } = {}
): Promise<InventoryItemDetail> {
    // 상세 조회와 카테고리 조회를 동시에
    const [{ data, error }, categories] = await Promise.all([
        supabase.from("inventory_items").select(ITEM_DETAIL_SELECT).eq("id", itemId).single(),
        options.categories ? Promise.resolve(options.categories) : fetchInventoryCategories(),
    ]);
    if (error || !data) throw new Error(error?.message || "자재 상세를 불러오지 못했습니다.");

    const row = data as unknown as RawItem & { revision: number };
    if (!Number.isSafeInteger(row.revision)) throw new Error("품목 버전을 확인할 수 없습니다.");
    const photoRows = [...(row.inventory_item_photos ?? [])].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
    );
    const signed = await signPaths(photoRows.map((p) => p.storage_path));
    const base = mapRawItem(row, signed);
    const flatCategories = flattenInventoryCategories(categories);
    const category = base.categoryId
        ? flatCategories.find((c) => c.id === base.categoryId) ?? null
        : null;
    const categoryName = base.categoryId
        ? getInventoryCategoryPathLabel(categories, base.categoryId) || base.categoryName
        : null;

    return {
        ...base,
        revision: row.revision,
        spec: buildInventoryItemSpecLabel(
            base.formData,
            category,
            categories,
            base.spec
        ),
        thumbUrl:
            base.thumbUrl ||
            resolveInventoryCategoryImageUrl(categories, base.categoryId),
        categoryName,
        photos: photoRows.map((p) => ({
            id: p.id,
            storagePath: p.storage_path,
            fileName: p.file_name || "사진",
            contentType: p.content_type || "image/jpeg",
            sortOrder: p.sort_order ?? 0,
            url: signed.get(p.storage_path) || "",
        })),
    };
}

async function stageItemPhotos(itemId: string, files: File[]) {
    const rows: Array<{
        storage_path: string;
        file_name: string;
        content_type: string;
        sort_order: number;
    }> = [];
    if (!files.length) return rows;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("로그인 정보를 확인할 수 없습니다.");
    const uploaded: string[] = [];

    try {
        for (let i = 0; i < files.length; i += 1) {
            const file = files[i];
            const uploadFile = await compressReceiptImage(file);
            const path = `${user.id}/${itemId}/${crypto.randomUUID()}.${fileExtension(uploadFile)}`;
            try {
                await uploadStorageFile(PHOTO_BUCKET, path, uploadFile, {
                    contentType: uploadFile.type || "image/jpeg",
                });
            } catch (error) {
                throw new Error((error as Error)?.message || "사진 업로드에 실패했습니다.");
            }
            uploaded.push(path);
            rows.push({
                storage_path: path,
                file_name: file.name,
                content_type: uploadFile.type || "image/jpeg",
                sort_order: i,
            });
        }
        return rows;
    } catch (err) {
        if (uploaded.length > 0) {
            await removeStorageFiles(PHOTO_BUCKET, uploaded).catch((e) => console.warn("[inventory] 사진 정리 실패:", e));
        }
        throw err;
    }
}

function writeError(error: { code?: string; message: string }) {
    const msg = error.message || "";
    switch (error.code) {
        case "42501":
            return new Error(msg.includes("권한") ? msg : "이 작업을 수행할 권한이 없습니다.");
        case "IV001":
            return new Error("품목 정보가 변경되었습니다. 다시 열어 주세요.");
        case "IV002":
            return new Error(msg || "재고 상태를 확인해 주세요. 다시 열어 주세요.");
        case "P0001":
            if (/후속 전표|잔량|원반출|반납|취소/.test(msg)) return new Error(msg);
            if (/부족/.test(msg)) return new Error(msg || "재고가 부족합니다.");
            return new Error(msg || "이동을 처리할 수 없습니다.");
        case "P0002":
            return new Error(msg || "대상을 찾을 수 없습니다.");
        case "23505":
            return new Error("중복 요청이 충돌합니다. 새로고침 후 다시 시도해 주세요.");
        case "22023":
            return new Error(msg || "입력값을 확인해 주세요.");
        case "23514":
            return new Error(msg || "데이터 무결성 검사에 실패했습니다.");
        default:
            return new Error(msg || "저장 결과를 확인할 수 없습니다. 새로고침해 주세요.");
    }
}

type InfoPatch = {
    name?: string;
    spec?: string;
    category_id?: string | null;
    note?: string;
    min_quantity?: number;
    metadata?: Partial<InventoryItemFormData>;
    remove_photos?: string[];
};

type StockBin = { site: InventorySite; location_id: string | null; slot_code: string; quantity: number };
type StockRef = { id: string; revision: number };
export type InventoryStockChange =
    | ({ op: "add" } & StockBin)
    | ({ op: "set" | "move" } & StockRef & StockBin)
    | ({ op: "remove" } & StockRef);

export function inventoryStockRef(stock: InventoryStock): StockRef {
    if (stock.revision == null || !Number.isSafeInteger(stock.revision)) {
        throw new Error("재고를 다시 불러와 주세요.");
    }
    return { id: stock.id, revision: stock.revision };
}

/** 편집을 시작한 행만 비교한다. 서버 재조회 결과와의 차집합으로 삭제하지 않는다. */
export function buildInventoryStockChanges(
    detail: InventoryItemDetail,
    drafts: { id?: string; site: InventorySite; locationId: string; slotCode: string; quantity: string }[],
    removedStockIds: string[] = []
): InventoryStockChange[] {
    const originals = new Map(detail.stocks.map((s) => [s.id, s]));
    const changes: InventoryStockChange[] = [];
    for (const draft of drafts) {
        const bin = {
            site: draft.site,
            location_id: draft.locationId || null,
            slot_code: draft.slotCode.trim(),
            quantity: Number(draft.quantity.replace(/,/g, "")),
        };
        if (!draft.quantity.trim() || !Number.isFinite(bin.quantity) || bin.quantity < 0) {
            throw new Error("수량을 확인해 주세요.");
        }
        if (!draft.id) {
            // 재고 행이 없는 품목을 편집할 때 표시되는 빈 입력란
            if (!detail.stocks.length && drafts.length === 1 && bin.site === detail.site &&
                !bin.location_id && !bin.slot_code && !bin.quantity) continue;
            changes.push({ op: "add", ...bin });
            continue;
        }
        const before = originals.get(draft.id);
        if (!before) throw new Error("재고 행을 다시 확인해 주세요.");
        originals.delete(draft.id);
        const locationChanged =
            before.locationId !== bin.location_id ||
            before.slotCode !== bin.slot_code ||
            (!bin.location_id && detail.site !== bin.site);
        if (locationChanged) {
            throw new Error("위치 변경은 위치 바로 변경(이동전표)으로 처리해 주세요.");
        }
        if (before.quantity !== bin.quantity) {
            changes.push({ op: "set", ...inventoryStockRef(before), ...bin });
        }
    }
    for (const id of removedStockIds) {
        const stock = originals.get(id);
        if (!stock) throw new Error("삭제할 재고를 다시 확인해 주세요.");
        if (stock.quantity !== 0) throw new Error("수량 변경을 먼저 저장한 후 빈 재고 행을 삭제해 주세요.");
        changes.push({ op: "remove", ...inventoryStockRef(stock) });
        originals.delete(id);
    }
    if (originals.size) throw new Error("편집 중 재고 행이 누락되었습니다. 다시 열어 주세요.");
    return changes;
}

export function buildInventoryInfoPatch(
    before: InventoryItemDetail,
    next: Pick<InventoryItemDetail, "name" | "spec" | "note" | "minQuantity" | "categoryId" | "formData">
): InfoPatch {
    const patch: InfoPatch = {};
    if (before.name !== next.name.trim()) patch.name = next.name.trim();
    if (before.spec !== next.spec.trim()) patch.spec = next.spec.trim();
    if (before.note !== next.note.trim()) patch.note = next.note.trim();
    if (before.categoryId !== next.categoryId) patch.category_id = next.categoryId;
    if (before.minQuantity !== next.minQuantity) patch.min_quantity = next.minQuantity;
    const metadata: Partial<InventoryItemFormData> = {};
    const old = before.formData;
    const current = next.formData;
    for (const key of ["manufacturer", "modelName"] as const) {
        if (old[key] !== current[key]) metadata[key] = current[key].trim();
    }
    if (JSON.stringify(old.activeButtonIds) !== JSON.stringify(current.activeButtonIds)) {
        metadata.activeButtonIds = current.activeButtonIds;
    }
    const fields = Object.entries(current.fieldValues).filter(([key, value]) =>
        (old.fieldValues[key] ?? "") !== value
    );
    if (fields.length) metadata.fieldValues = Object.fromEntries(fields);
    if (Object.keys(metadata).length) patch.metadata = metadata;
    return patch;
}

type ItemWrite = {
    rpc: "inventory_create_item" | "inventory_update_item_info" | "inventory_edit_stocks" | "inventory_delete_item";
    id: string;
    args: Record<string, unknown>;
    patch?: InfoPatch;
    files?: File[];
};

/** DB 커밋 후의 스토리지 정리 실패는 저장 실패와 구별한다. */
async function writeItem({ rpc, id, args, patch, files = [] }: ItemWrite): Promise<string | null> {
    const staged = await stageItemPhotos(id, files);
    const params: Record<string, unknown> = { ...args, p_item_id: id };
    if (patch || staged.length) {
        params.p_patch = staged.length ? { ...patch, add_photos: staged } : patch;
    }
    const { data, error } = await supabase.rpc(rpc, params);
    if (error) {
        // 연결 단절 등 커밋 여부가 불확실한 경우에는 파일을 보존한다.
        if (staged.length && /^[A-Z0-9]{5}$/.test(error.code) && !error.code.startsWith("08")) {
            await removeStorageFiles(PHOTO_BUCKET, staged.map((p) => p.storage_path))
                .catch((e) => console.warn("[inventory] 신규 사진 정리 실패:", e));
        }
        throw writeError(error);
    }
    if (data?.id !== id) throw new Error("처리 결과를 확인할 수 없습니다. 새로고침해 주세요.");
    if (data.removed?.length) {
        try {
            await removeStorageFiles(PHOTO_BUCKET, data.removed);
        } catch {
            return "DB 반영은 완료됐지만 사진 파일 정리에 실패했습니다. 관리자에게 알려 주세요.";
        }
    }
    return null;
}

export async function createInventoryItem(input: CreateInventoryItemInput): Promise<string> {
    const id = crypto.randomUUID();
    const initial = input.stocks?.length ? input.stocks : [{
        site: input.site, locationId: input.locationId, slotCode: input.slotCode ?? "", quantity: input.quantity ?? 0,
    }];
    await writeItem({
        rpc: "inventory_create_item", id, files: input.photos,
        args: {
            p_site: input.site, p_unit: input.unit?.trim() || "EA",
            p_initial: initial.map((s) => ({
                op: "add", location_id: s.locationId || null, slot_code: s.slotCode.trim(),
                quantity: s.quantity, site: s.site ?? input.site,
            })),
        },
        patch: {
            name: input.name.trim(), spec: input.spec?.trim() || "", note: input.note?.trim() || "",
            category_id: input.categoryId || null, min_quantity: input.minQuantity ?? 0,
            metadata: input.formData ?? {},
        },
    });
    return id;
}

export function updateInventoryItemInfo(id: string, revision: number, patch: InfoPatch, files?: File[]) {
    return writeItem({ rpc: "inventory_update_item_info", id, args: { p_revision: revision }, patch, files });
}

export function assignInventoryItemCategory(id: string, revision: number, categoryId: string | null) {
    return updateInventoryItemInfo(id, revision, { category_id: categoryId });
}

export function editInventoryStocks(id: string, changes: InventoryStockChange[],
    info?: { revision: number; patch: InfoPatch; files?: File[] }) {
    return writeItem({
        rpc: "inventory_edit_stocks", id,
        args: { p_changes: changes, p_revision: info?.revision ?? null },
        patch: info?.patch, files: info?.files,
    });
}

export function saveInventoryItemEdits(
    { id, revision }: InventoryItemDetail, patch: InfoPatch, changes: InventoryStockChange[], files: File[]
) {
    if (!changes.length) return updateInventoryItemInfo(id, revision, patch, files);
    const hasInfo = Object.keys(patch).length > 0 || files.length > 0;
    return editInventoryStocks(id, changes, hasInfo ? { revision, patch, files } : undefined);
}

export function deleteInventoryItem(id: string, revision: number) {
    return writeItem({ rpc: "inventory_delete_item", id, args: { p_revision: revision } });
}

export type InventoryTransferType =
    | "dispatch"
    | "inbound"
    | "team_transfer"
    | "team_relocation"
    | "relocation";

export type InventoryTransferScope = "site" | "location" | "unlocated";

export type InventoryTransferLineInput = {
    fromStockId: string;
    itemId: string;
    expectedRevision: number;
    fromLocationId: string | null;
    fromSlotCode: string;
    toLocationId: string | null;
    toSlotCode: string;
    quantity: number;
    originalLineId?: string | null;
};

export type InventoryTransferResult = {
    transferId: string;
    transferNo: string;
    confirmedAt: string;
    lineCount: number;
    affectedItemIds: string[];
    replayed: boolean;
};

export function inventoryLocationTeamRoot(
    locations: InventoryLocation[],
    locationId: string | null | undefined
): string | null {
    if (!locationId) return null;
    const byId = new Map(locations.map((l) => [l.id, l]));
    let cur = byId.get(locationId);
    if (!cur || cur.site !== "workteam") return null;
    while (cur.parentId) {
        const parent = byId.get(cur.parentId);
        if (!parent || parent.site !== "workteam") break;
        cur = parent;
    }
    return cur.id;
}

export function inferInventoryTransferType(
    fromSite: InventorySite,
    toSite: InventorySite,
    fromTeamRoot: string | null,
    toTeamRoot: string | null
): InventoryTransferType {
    if (fromSite === "factory" && toSite === "workteam") return "dispatch";
    if (fromSite === "workteam" && toSite === "factory") return "inbound";
    if (fromSite === "factory" && toSite === "factory") return "relocation";
    if (fromSite === "workteam" && toSite === "workteam") {
        if (fromTeamRoot && toTeamRoot && fromTeamRoot === toTeamRoot) return "team_relocation";
        return "team_transfer";
    }
    throw new Error("지원하지 않는 이동 경로입니다.");
}

function mapTransferResult(data: Record<string, unknown>): InventoryTransferResult {
    const ids = data.affected_item_ids;
    if (typeof data.transfer_id !== "string" || !data.transfer_id ||
        typeof data.transfer_no !== "string" || !data.transfer_no.trim() ||
        typeof data.confirmed_at !== "string" || !Number.isFinite(Date.parse(data.confirmed_at)) ||
        !Number.isSafeInteger(data.line_count) || Number(data.line_count) < 1 ||
        typeof data.replayed !== "boolean" || !Array.isArray(ids)) {
        throw new Error("전표 응답이 불완전해 결과를 확인할 수 없습니다.");
    }
    return {
        transferId: data.transfer_id,
        transferNo: data.transfer_no,
        confirmedAt: data.confirmed_at,
        lineCount: Number(data.line_count),
        affectedItemIds: ids.map(String),
        replayed: data.replayed,
    };
}

/** 3·4차 바구니 확정용. 담기 단계에서는 호출하지 않는다. */
export async function confirmInventoryTransfer(input: {
    requestId: string;
    transferType: InventoryTransferType;
    fromScope: InventoryTransferScope;
    fromLocationId?: string | null;
    toScope: InventoryTransferScope;
    toLocationId?: string | null;
    lines: InventoryTransferLineInput[];
    memo?: string;
}): Promise<InventoryTransferResult> {
    const { data, error } = await supabase.rpc("confirm_inventory_transfer", {
        p_request_id: input.requestId,
        p_transfer_type: input.transferType,
        p_from_scope: input.fromScope,
        p_from_location_id: input.fromLocationId ?? null,
        p_to_scope: input.toScope,
        p_to_location_id: input.toLocationId ?? null,
        p_lines: input.lines.map((line) => ({
            from_stock_id: line.fromStockId,
            item_id: line.itemId,
            expected_revision: line.expectedRevision,
            from_location_id: line.fromLocationId,
            from_slot_code: line.fromSlotCode,
            to_location_id: line.toLocationId,
            to_slot_code: line.toSlotCode,
            quantity: line.quantity,
            original_line_id: line.originalLineId ?? null,
        })),
        p_memo: input.memo ?? "",
    });
    if (error) throw Object.assign(writeError(error), { code: error.code });
    if (!data?.transfer_id) throw new Error("이동 처리 결과를 확인할 수 없습니다.");
    return mapTransferResult(data as Record<string, unknown>);
}

export async function returnInventoryTransfer(input: {
    requestId: string;
    toLocationId: string | null;
    lines: Array<{
        /** 생략하면 서버에서 해당 칸의 원반출을 FIFO로 배분한다. */
        originalLineId?: string;
        itemId?: string;
        fromLocationId?: string | null;
        fromSlotCode?: string;
        fromStockId: string;
        expectedRevision: number;
        quantity: number;
        toSlotCode?: string;
    }>;
    memo?: string;
}): Promise<InventoryTransferResult> {
    const { data, error } = await supabase.rpc("return_inventory_transfer", {
        p_request_id: input.requestId,
        p_to_location_id: input.toLocationId,
        p_lines: input.lines.map((line) => ({
            original_line_id: line.originalLineId ?? null,
            item_id: line.itemId,
            from_location_id: line.fromLocationId,
            from_slot_code: line.fromSlotCode,
            from_stock_id: line.fromStockId,
            expected_revision: line.expectedRevision,
            quantity: line.quantity,
            to_slot_code: line.toSlotCode ?? "",
        })),
        p_memo: input.memo ?? "",
    });
    if (error) throw Object.assign(writeError(error), { code: error.code });
    if (!data?.transfer_id) throw new Error("반납 처리 결과를 확인할 수 없습니다.");
    return mapTransferResult(data as Record<string, unknown>);
}

/** 확정 전표 전체 취소(역전표). 서버에서 admin 역할만 허용. */
export async function reverseInventoryTransfer(input: {
    requestId: string;
    transferId: string;
    reason: string;
}): Promise<InventoryTransferResult> {
    const { data, error } = await supabase.rpc("reverse_inventory_transfer", {
        p_request_id: input.requestId,
        p_transfer_id: input.transferId,
        p_reason: input.reason,
    });
    if (error) throw writeError(error);
    if (!data?.transfer_id) throw new Error("전표 취소 결과를 확인할 수 없습니다.");
    return mapTransferResult(data as Record<string, unknown>);
}

/** 간편 위치이동 1건 → 이동전표 1건 */
export async function confirmInventoryStockLocationMove(input: {
    itemId: string;
    itemSite?: InventorySite;
    requestId?: string;
    source: InventoryStock;
    targetLocationId: string | null;
    targetSite: InventorySite;
    quantity: number;
    locations: InventoryLocation[];
    memo?: string;
}): Promise<InventoryTransferResult> {
    const fromSite = input.source.locationId
        ? input.source.locationSite ?? input.locations.find((l) => l.id === input.source.locationId)?.site
        : input.itemSite ?? input.source.locationSite;
    if (!fromSite) throw new Error("출발 사이트를 확인할 수 없습니다.");
    const toSite = input.targetLocationId
        ? input.locations.find((l) => l.id === input.targetLocationId)?.site
        : input.targetSite;
    if (!toSite) throw new Error("도착 사이트를 확인할 수 없습니다.");
    const transferType = inferInventoryTransferType(
        fromSite,
        toSite,
        inventoryLocationTeamRoot(input.locations, input.source.locationId),
        inventoryLocationTeamRoot(input.locations, input.targetLocationId)
    );
    const fromScope: InventoryTransferScope = input.source.locationId ? "location" : "unlocated";
    const toScope: InventoryTransferScope = input.targetLocationId ? "location" : "unlocated";
    if (toScope === "unlocated" && toSite !== "factory") {
        throw new Error("작업팀은 위치 미지정을 사용할 수 없습니다.");
    }
    const requestId = input.requestId ?? crypto.randomUUID();
    const line = {
        fromStockId: input.source.id,
        itemId: input.itemId,
        expectedRevision: inventoryStockRef(input.source).revision,
        fromLocationId: input.source.locationId,
        fromSlotCode: input.source.slotCode,
        toLocationId: input.targetLocationId,
        toSlotCode: "",
        quantity: input.quantity,
    };
    if (transferType === "inbound") {
        return returnInventoryTransfer({
            requestId, toLocationId: input.targetLocationId, memo: input.memo, lines: [line],
        });
    }
    return confirmInventoryTransfer({
        requestId,
        transferType,
        fromScope,
        fromLocationId: input.source.locationId,
        toScope,
        toLocationId: input.targetLocationId,
        memo: input.memo,
        lines: [line],
    });
}
