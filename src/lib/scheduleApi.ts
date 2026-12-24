import {
    fromStoredScheduleCellMerges,
    toStoredScheduleCellMerges,
    type ScheduleFieldMerge,
    type ScheduleStoredCellMerge,
} from "../components/schedule/scheduleTableShared";
import { supabase } from "./supabase";

/** Local calendar date as YYYY-MM-DD (not UTC). */
export function getLocalScheduleDate(date: Date = new Date()): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

/** Next unused label among A–Z for the day (A if none, B if A exists, …). */
export function nextScheduleVersionLabel(existingLabels: string[]): string {
    const used = new Set(
        existingLabels.map((label) => label.trim().toUpperCase()).filter(Boolean)
    );
    for (let i = 0; i < 26; i += 1) {
        const label = String.fromCharCode(65 + i);
        if (!used.has(label)) return label;
    }
    throw new Error("그날의 일정 버전 라벨(A–Z)이 모두 사용되었습니다.");
}

export type NextScheduleVersion = {
    scheduleDate: string;
    versionLabel: string;
    /** e.g. 2026-09-22A */
    versionKey: string;
};

export async function fetchNextScheduleVersion(
    scheduleDate: string = getLocalScheduleDate()
): Promise<NextScheduleVersion> {
    const { data, error } = await supabase
        .from("schedule_versions")
        .select("version_label")
        .eq("schedule_date", scheduleDate);

    if (error) throw error;

    const versionLabel = nextScheduleVersionLabel(
        (data ?? []).map((row) => row.version_label as string)
    );

    return {
        scheduleDate,
        versionLabel,
        versionKey: `${scheduleDate}${versionLabel}`,
    };
}

export type ScheduleRowInput = {
    customerCompany: string;
    customerContact: string;
    shipName: string;
    engineType: string;
    workLocation: string;
    period: string;
    workItem: string;
    manpower: string;
    teamMember: string;
    car: string;
    yardPic: string;
    remark: string;
    entryApplication: string;
    materialPrep: string;
};

export type SaveScheduleVersionResult = {
    versionId: string;
    scheduleDate: string;
    versionLabel: string;
    versionKey: string;
    rowCount: number;
    /**
     * 저장에 들어간 줄의 「화면 id → 새 판의 줄 id」.
     * 화면이 저장 뒤에도 같은 줄을 들고 있으므로, 다음 저장 · 변경 기록이 방금 저장한 판을 기준으로 하도록 바꿔 끼운다.
     * 서버가 센 줄 수가 보낸 줄 수와 다르면 비어 있다 (어긋난 줄 번호를 붙이지 않기 위해).
     */
    savedRowIds: Map<string, string>;
};

function isBlankScheduleRow(row: ScheduleRowInput): boolean {
    return (
        !row.customerCompany.trim() &&
        !row.customerContact.trim() &&
        !row.shipName.trim() &&
        !row.engineType.trim() &&
        !row.workLocation.trim() &&
        !row.period.trim() &&
        !row.workItem.trim() &&
        !row.manpower.trim() &&
        !row.teamMember.trim() &&
        !row.car.trim() &&
        !row.yardPic.trim() &&
        !row.remark.trim() &&
        !row.entryApplication.trim() &&
        !row.materialPrep.trim()
    );
}

const SHEET_ROW_ID_PATTERN =
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d+):[^:]+$/i;

/** 저장된 판의 몇 번째 줄인지 담은 화면용 줄 id. 형식: `판 id:position:꼬리` */
export function scheduleSheetRowId(versionId: string, position: number, tail: string) {
    return `${versionId}:${position}:${tail}`;
}

/**
 * 저장된 판의 줄이면 그 판 id 와 줄 번호를 돌려준다.
 * (불러온 줄 = mapVersionSheet, 방금 저장한 줄 = saveScheduleVersion 의 savedRowIds)
 * 새 줄 · 엑셀 줄 · 달력에서 추가한 줄은 null.
 */
export function parseScheduleSheetRowSource(
    id: string | undefined
): { versionId: string; position: number } | null {
    const match = id ? SHEET_ROW_ID_PATTERN.exec(id) : null;
    if (!match) return null;
    const position = Number(match[2]);
    if (!Number.isInteger(position) || position < 1) return null;
    return { versionId: match[1].toLowerCase(), position };
}

function sourcePayload(id: string | undefined) {
    const source = parseScheduleSheetRowSource(id);
    return {
        source_version_id: source?.versionId ?? null,
        source_position: source?.position ?? null,
    };
}

/**
 * Saves the sheet. Version label is resolved on the server at save time
 * (not the stale UI label), so concurrent deletes/repacks still land on the next slot.
 */
export async function saveScheduleVersion(params: {
    scheduleDate?: string;
    rows: Array<ScheduleRowInput & { id?: string }>;
    cellMerges?: ScheduleFieldMerge[];
    sourceFilename?: string | null;
}): Promise<SaveScheduleVersionResult> {
    const scheduleDate = params.scheduleDate ?? getLocalScheduleDate();
    const rowsWithIds = params.rows.map((row, index) => ({
        ...row,
        id: row.id ?? `save-row-${index}`,
    }));
    const savedRows = rowsWithIds.filter((row) => !isBlankScheduleRow(row));
    const payload = savedRows
        .map((row) => ({
            customer_company: row.customerCompany,
            customer_contact: row.customerContact,
            ship_name: row.shipName,
            engine_type: row.engineType,
            work_location: row.workLocation,
            period: row.period,
            work_item: row.workItem,
            manpower: row.manpower,
            team_member: row.teamMember,
            car: row.car,
            yard_pic: row.yardPic,
            remark: row.remark,
            entry_application: row.entryApplication,
            material_prep: row.materialPrep,
            // 출입신청 · 자재준비 변경 로그용 「원래 줄」. 새 줄 · 엑셀 줄은 null.
            // 키가 있다는 것 자체가 서버에 「로그를 남겨도 된다」는 표시다 (예전 화면은 키를 보내지 않음).
            ...sourcePayload(row.id),
        }));

    if (payload.length === 0) {
        throw new Error("저장할 일정 행이 없습니다.");
    }

    const cellMerges = toStoredScheduleCellMerges(
        params.cellMerges ?? [],
        rowsWithIds
    );

    const { data, error } = await supabase.rpc("save_schedule_version", {
        p_schedule_date: scheduleDate,
        p_rows: payload,
        p_source_filename: params.sourceFilename ?? null,
        p_cell_merges: cellMerges,
    });

    if (error) throw error;

    const raw = data as {
        version_id: string;
        schedule_date: string;
        version_label: string;
        version_key: string;
        row_count: number;
    };

    const savedRowIds = new Map<string, string>();
    if (Number(raw.row_count) === savedRows.length) {
        savedRows.forEach((row, index) => {
            savedRowIds.set(
                row.id,
                scheduleSheetRowId(raw.version_id, index + 1, "saved")
            );
        });
    } else {
        console.warn(
            "저장된 줄 수가 보낸 줄 수와 다릅니다. 줄 id 를 바꾸지 않습니다.",
            raw.row_count,
            savedRows.length
        );
    }

    return {
        versionId: raw.version_id,
        scheduleDate: String(raw.schedule_date),
        versionLabel: raw.version_label,
        versionKey: raw.version_key,
        rowCount: raw.row_count,
        savedRowIds,
    };
}

/** 가장 나중에 저장된 일정표의 저장 시각. 일정표가 하나도 없으면 아주 옛 시각. */
export async function fetchLatestScheduleSavedAt(): Promise<string> {
    const { data, error } = await supabase
        .from("schedule_versions")
        .select("created_at")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? String(data.created_at) : "1970-01-01T00:00:00Z";
}

/** 일정표 하나의 저장 시각. 지워졌으면 null. */
export async function fetchScheduleSavedAt(versionId: string): Promise<string | null> {
    const { data, error } = await supabase
        .from("schedule_versions")
        .select("created_at")
        .eq("id", versionId)
        .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? String(data.created_at) : null;
}

export type SavedScheduleVersion = {
    versionKey: string;
    savedAt: string;
    savedByName: string | null;
};

/** 그 시각 뒤에 새로 저장된 일정표. 최근 것부터. */
export async function fetchScheduleVersionsSavedAfter(
    savedAt: string
): Promise<SavedScheduleVersion[]> {
    const { data, error } = await supabase
        .from("schedule_versions")
        .select("schedule_date, version_label, created_at, created_by")
        .gt("created_at", savedAt)
        .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    const versions = data ?? [];
    if (versions.length === 0) return [];

    // 이름을 못 읽어도 경고는 띄운다
    const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("id, name")
        .in("id", [...new Set(versions.map((item) => String(item.created_by)))]);
    if (profileError) console.error(profileError);
    const names = new Map(
        (profiles ?? []).map((item) => [String(item.id), item.name as string | null])
    );

    return versions.map((item) => ({
        versionKey: `${item.schedule_date}${item.version_label}`,
        savedAt: String(item.created_at),
        savedByName: names.get(String(item.created_by)) ?? null,
    }));
}

export type ScheduleStatusLogField = "entry_application" | "material_prep";

export const SCHEDULE_STATUS_LOG_FIELD = {
    entryApplication: "entry_application",
    materialPrep: "material_prep",
} as const satisfies Record<string, ScheduleStatusLogField>;

export type ScheduleStatusChange = {
    position: number;
    field: keyof typeof SCHEDULE_STATUS_LOG_FIELD;
    /** 화면이 불러온 값. 그 사이 DB 값이 달라졌으면 서버가 거절한다. */
    oldValue: string;
    newValue: string;
};

/** 저장된 판의 출입신청 · 자재준비를 새 판 없이 바로 고친다. 하나라도 거절되면 전부 저장되지 않는다. */
export async function updateScheduleRowStatuses(
    versionId: string,
    changes: ScheduleStatusChange[]
): Promise<{ versionKey: string }> {
    const { data, error } = await supabase.rpc("update_schedule_row_status", {
        p_version_id: versionId,
        p_changes: changes.map((change) => ({
            position: change.position,
            field: SCHEDULE_STATUS_LOG_FIELD[change.field],
            old_value: change.oldValue,
            new_value: change.newValue,
        })),
    });
    // supabase 오류는 Error 가 아닌 객체로 올 수 있어 안내 문구를 옮겨 담는다
    if (error) throw new Error(error.message);
    return { versionKey: String((data as { version_key: string }).version_key) };
}

export type ScheduleRowStatuses = { entryApplication: string; materialPrep: string };

/** 저장된 판의 지금 출입신청 · 자재준비 값 (줄 번호 → 값). 판이 지워졌으면 비어 있다. */
export async function fetchScheduleRowStatuses(
    versionId: string
): Promise<Map<number, ScheduleRowStatuses>> {
    const { data, error } = await supabase
        .from("schedule_version_rows")
        .select("position, schedule_rows (entry_application, material_prep)")
        .eq("version_id", versionId);
    if (error) throw new Error(error.message);

    type StatusRow = { entry_application: string | null; material_prep: string | null };
    const result = new Map<number, ScheduleRowStatuses>();
    for (const item of (data ?? []) as Array<{
        position: number;
        schedule_rows: StatusRow | StatusRow[] | null;
    }>) {
        const row = Array.isArray(item.schedule_rows)
            ? item.schedule_rows[0]
            : item.schedule_rows;
        if (!row) continue;
        result.set(item.position, {
            entryApplication: row.entry_application ?? "",
            materialPrep: row.material_prep ?? "",
        });
    }
    return result;
}

export type ScheduleStatusHistoryEntry = {
    id: number;
    changedAt: string;
    changedByName: string | null;
    oldValue: string | null;
    newValue: string;
};

/** 저장된 판의 한 칸(출입신청 · 자재준비)의 변경 기록. 최근 것부터. */
export async function fetchScheduleStatusHistory(params: {
    versionId: string;
    position: number;
    field: ScheduleStatusLogField;
    limit?: number;
}): Promise<ScheduleStatusHistoryEntry[]> {
    const { data, error } = await supabase.rpc("get_schedule_status_history", {
        p_version_id: params.versionId,
        p_position: params.position,
        p_field: params.field,
        p_limit: params.limit ?? 10,
    });
    if (error) throw error;
    return ((data ?? []) as Array<{
        id: number;
        changed_at: string;
        changed_by_name: string | null;
        old_value: string | null;
        new_value: string;
    }>).map((item) => ({
        id: Number(item.id),
        changedAt: String(item.changed_at),
        changedByName: item.changed_by_name,
        oldValue: item.old_value,
        newValue: item.new_value ?? "",
    }));
}

export type DeleteScheduleVersionResult = {
    scheduleDate: string;
    deletedVersionId: string;
    remainingLabels: string[];
};

/** Deletes a version and renumbers remaining labels for that date to A, B, C… */
export async function deleteScheduleVersionAndRepack(
    versionId: string
): Promise<DeleteScheduleVersionResult> {
    const { data, error } = await supabase.rpc("delete_schedule_version_and_repack", {
        p_version_id: versionId,
    });

    if (error) throw error;

    const raw = data as {
        schedule_date: string;
        deleted_version_id: string;
        remaining_labels: string[];
    };

    return {
        scheduleDate: String(raw.schedule_date),
        deletedVersionId: raw.deleted_version_id,
        remainingLabels: raw.remaining_labels ?? [],
    };
}

export type ScheduleVersionSheet = {
    id: string;
    scheduleDate: string;
    versionLabel: string;
    versionKey: string;
    createdAt: string;
    rows: Array<ScheduleRowInput & { id: string }>;
    cellMerges: ScheduleFieldMerge[];
};

type DbScheduleRow = {
    id: string;
    customer_company: string;
    customer_contact: string;
    ship_name: string;
    engine_type: string;
    work_location: string;
    period: string;
    work_item: string;
    manpower: string;
    team_member: string;
    car: string;
    yard_pic: string;
    remark: string;
    entry_application?: string | null;
    material_prep?: string | null;
};

function mapDbRow(row: DbScheduleRow): ScheduleRowInput & { id: string } {
    return {
        id: row.id,
        customerCompany: row.customer_company ?? "",
        customerContact: row.customer_contact ?? "",
        shipName: row.ship_name ?? "",
        engineType: row.engine_type ?? "",
        workLocation: row.work_location ?? "",
        period: row.period ?? "",
        workItem: row.work_item ?? "",
        manpower: row.manpower ?? "",
        teamMember: row.team_member ?? "",
        car: row.car ?? "",
        yardPic: row.yard_pic ?? "",
        remark: row.remark ?? "",
        entryApplication: row.entry_application ?? "",
        materialPrep: row.material_prep ?? "",
    };
}

type DbScheduleVersion = {
    id: string;
    schedule_date: string;
    version_label: string;
    created_at: string;
    cell_merges?: ScheduleStoredCellMerge[] | null;
    schedule_version_rows?: Array<{
        position: number;
        schedule_rows: DbScheduleRow | DbScheduleRow[] | null;
    }> | null;
};

function mapVersionSheet(version: DbScheduleVersion): ScheduleVersionSheet {
    const scheduleDate = String(version.schedule_date);
    const versionLabel = String(version.version_label);
    const memberships = (version.schedule_version_rows ?? [])
        .slice()
        .sort((a, b) => a.position - b.position);

    const rows = memberships
        .map((m) => {
            const raw = m.schedule_rows;
            const row = Array.isArray(raw) ? raw[0] : raw;
            if (!row) return null;
            return { row: mapDbRow(row), position: m.position };
        })
        .filter(
            (item): item is { row: ScheduleRowInput & { id: string }; position: number } =>
                item != null
        );

    // Content-addressed rows can share UUIDs; give each sheet position a stable id for merges.
    // 형식 `판 id:position:행 id` 는 저장 때 상태 변경 로그의 「원래 줄」로도 쓴다 (parseScheduleSheetRowSource).
    const rowsForSheet = rows.map(({ row, position }) => ({
        ...row,
        id: scheduleSheetRowId(version.id, position, row.id),
    }));

    return {
        id: version.id,
        scheduleDate,
        versionLabel,
        versionKey: `${scheduleDate}${versionLabel}`,
        createdAt: String(version.created_at),
        rows: rowsForSheet,
        cellMerges: fromStoredScheduleCellMerges(version.cell_merges, rowsForSheet),
    };
}

const VERSION_SELECT = `
    id,
    schedule_date,
    version_label,
    created_at,
    cell_merges,
    schedule_version_rows (
        position,
        schedule_rows (
            id,
            customer_company,
            customer_contact,
            ship_name,
            engine_type,
            work_location,
            period,
            work_item,
            manpower,
            team_member,
            car,
            yard_pic,
            remark,
            entry_application,
            material_prep
        )
    )
`;

/** Distinct schedule_date values, newest first. Optional inclusive date range filter. */
export async function fetchScheduleDistinctDates(options?: {
    dateFrom?: string;
    dateTo?: string;
}): Promise<string[]> {
    let query = supabase
        .from("schedule_versions")
        .select("schedule_date")
        .order("schedule_date", { ascending: false });

    if (options?.dateFrom) {
        query = query.gte("schedule_date", options.dateFrom);
    }
    if (options?.dateTo) {
        query = query.lte("schedule_date", options.dateTo);
    }

    const { data, error } = await query;
    if (error) throw error;

    const seen = new Set<string>();
    const dates: string[] = [];
    for (const row of data ?? []) {
        const d = String(row.schedule_date);
        if (seen.has(d)) continue;
        seen.add(d);
        dates.push(d);
    }
    return dates;
}

/** Sheets for the given schedule_date list (newest → oldest within those dates). */
export async function fetchScheduleVersionSheetsByDates(
    dates: string[]
): Promise<ScheduleVersionSheet[]> {
    if (dates.length === 0) return [];

    const { data, error } = await supabase
        .from("schedule_versions")
        .select(VERSION_SELECT)
        .in("schedule_date", dates)
        .order("schedule_date", { ascending: false })
        .order("version_label", { ascending: false })
        .order("created_at", { ascending: false })
        .order("position", {
            referencedTable: "schedule_version_rows",
            ascending: true,
        });

    if (error) throw error;

    return ((data ?? []) as DbScheduleVersion[]).map(mapVersionSheet);
}

/**
 * All saved sheets, newest → oldest (latest on top).
 * Prefer date-paginated helpers for the list page.
 */
export async function fetchScheduleVersionSheets(): Promise<ScheduleVersionSheet[]> {
    const dates = await fetchScheduleDistinctDates();
    return fetchScheduleVersionSheetsByDates(dates);
}

/** Newest schedule date, and within that date the latest version label. */
export async function fetchLatestScheduleSheet(): Promise<ScheduleVersionSheet | null> {
    const dates = await fetchScheduleDistinctDates();
    if (dates.length === 0) return null;
    const sheets = await fetchScheduleVersionSheetsByDates([dates[0]]);
    return sheets[0] ?? null;
}

/**
 * Paginated schedule version sheets, newest → oldest.
 * `offset` skips that many newest versions.
 */
export async function fetchScheduleVersionSheetsPage(
    offset: number,
    limit: number
): Promise<{ sheets: ScheduleVersionSheet[]; hasMore: boolean }> {
    if (limit <= 0) return { sheets: [], hasMore: false };
    const from = Math.max(0, offset);
    const to = from + limit - 1;

    const { data, error } = await supabase
        .from("schedule_versions")
        .select(VERSION_SELECT)
        .order("schedule_date", { ascending: false })
        .order("version_label", { ascending: false })
        .order("created_at", { ascending: false })
        .order("position", {
            referencedTable: "schedule_version_rows",
            ascending: true,
        })
        .range(from, to);

    if (error) throw error;

    const sheets = ((data ?? []) as DbScheduleVersion[]).map(mapVersionSheet);
    return {
        sheets,
        hasMore: sheets.length === limit,
    };
}

/** 달력 개인 일정 (일정표와 독립) */
export type SchedulePersonalEntry = {
    id: string;
    start: string;
    end: string;
    names: string[];
    reason: string;
};

type DbPersonalEntry = {
    id: string;
    start_date: string;
    end_date: string;
    names: string[] | null;
    reason: string | null;
};

function mapPersonalEntry(row: DbPersonalEntry): SchedulePersonalEntry {
    return {
        id: String(row.id),
        start: String(row.start_date).slice(0, 10),
        end: String(row.end_date).slice(0, 10),
        names: Array.isArray(row.names)
            ? row.names.map((name) => String(name).trim()).filter(Boolean)
            : [],
        reason: String(row.reason ?? "").trim(),
    };
}

/** 표시 월과 겹치는 개인 일정 조회 */
export async function fetchSchedulePersonalEntriesInMonth(
    year: number,
    month: number
): Promise<SchedulePersonalEntry[]> {
    const monthStart = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const lastDay = new Date(year, month + 1, 0).getDate();
    const monthEnd = `${year}-${String(month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

    const { data, error } = await supabase
        .from("schedule_personal_entries")
        .select("id, start_date, end_date, names, reason")
        .lte("start_date", monthEnd)
        .gte("end_date", monthStart)
        .order("start_date", { ascending: true })
        .order("created_at", { ascending: true });

    if (error) throw error;
    return ((data ?? []) as DbPersonalEntry[]).map(mapPersonalEntry);
}

export async function createSchedulePersonalEntry(input: {
    start: string;
    end: string;
    names: string[];
    reason: string;
}): Promise<SchedulePersonalEntry> {
    const {
        data: { user },
        error: userError,
    } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) throw new Error("로그인이 필요합니다.");

    const { data, error } = await supabase
        .from("schedule_personal_entries")
        .insert({
            start_date: input.start,
            end_date: input.end,
            names: input.names,
            reason: input.reason,
            created_by: user.id,
        })
        .select("id, start_date, end_date, names, reason")
        .single();

    if (error) throw error;
    return mapPersonalEntry(data as DbPersonalEntry);
}

export async function updateSchedulePersonalEntry(
    id: string,
    input: {
        start: string;
        end: string;
        names: string[];
        reason: string;
    }
): Promise<SchedulePersonalEntry> {
    const { data, error } = await supabase
        .from("schedule_personal_entries")
        .update({
            start_date: input.start,
            end_date: input.end,
            names: input.names,
            reason: input.reason,
        })
        .eq("id", id)
        .select("id, start_date, end_date, names, reason")
        .single();

    if (error) throw error;
    return mapPersonalEntry(data as DbPersonalEntry);
}

export async function deleteSchedulePersonalEntry(id: string): Promise<void> {
    const { error } = await supabase
        .from("schedule_personal_entries")
        .delete()
        .eq("id", id);

    if (error) throw error;
}

