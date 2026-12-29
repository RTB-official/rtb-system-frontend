// 비일상작업 위험성평가 본문의 저장 · 불러오기 (admin 만)
// DB: supabase/migrations/20261224090000_risk_assessment_library.sql
import { fromStoredRiskBody, type RiskBody, type StoredRiskBody } from "./riskBody";
import { getRiskSearchTexts, type RiskSearchText } from "./riskLibrarySearch";
import { supabase } from "./supabase";

/** work: 골라서 더하는 작업, snapshot: 저장한 본문 전체 */
export type RiskLibraryKind = "work" | "snapshot";
export type RiskLibraryEntry = {
    id: string;
    name: string;
    updatedAt: string;
    /** 검색에 쓰는 본문의 글 */
    texts: RiskSearchText[];
};

const TABLE: Record<RiskLibraryKind, string> = {
    work: "risk_assessment_works",
    snapshot: "risk_assessment_snapshots",
};

function toError(error: { code?: string; message?: string }, fallback: string): Error {
    if (error.code === "42P01" || error.code === "PGRST205") {
        return new Error("저장 기능이 아직 DB에 적용되지 않았습니다.");
    }
    if (error.code === "42501") return new Error("위험성평가를 저장할 권한이 없습니다.");
    console.error(fallback, error);
    return new Error(fallback);
}

/** 검색할 수 있게 본문의 글까지 받는다. 그림은 커서 빼고, 고를 때 fetchRiskBodies 로 받는다 */
export async function fetchRiskLibrary(kind: RiskLibraryKind): Promise<RiskLibraryEntry[]> {
    const query = supabase
        .from(TABLE[kind])
        .select(
            "id, name, updated_at, info:content->info, steps:content->steps, caution:content->caution"
        );
    const { data, error } = await (kind === "work"
        ? query.order("name")
        : query.order("updated_at", { ascending: false }).order("name"));
    if (error) throw toError(error, "목록을 불러오지 못했습니다.");
    return (data ?? []).map((row) => ({
        id: row.id as string,
        name: row.name as string,
        updatedAt: row.updated_at as string,
        texts: getRiskSearchTexts(fromStoredRiskBody(row)),
    }));
}

export type SavedRiskWork = { name: string; body: RiskBody };

/** 작업 전체의 내용. 엑셀에서 읽은 수순이 이미 있는지 견준다 (작업에는 그림이 없어 가볍다) */
export async function fetchRiskWorks(): Promise<SavedRiskWork[]> {
    const { data, error } = await supabase.from(TABLE.work).select("name, content").order("name");
    if (error) throw toError(error, "저장된 작업을 불러오지 못했습니다.");
    return (data ?? []).map((row) => ({
        name: row.name as string,
        body: fromStoredRiskBody(row.content),
    }));
}

/** 새 작업을 한 번에 넣는다. 하나라도 이름이 겹치면 아무것도 넣지 않는다 */
export async function insertRiskWorks(
    works: { name: string; content: StoredRiskBody }[]
): Promise<void> {
    const { error } = await supabase
        .from(TABLE.work)
        .insert(works.map(({ name, content }) => ({ name: name.trim(), content })));
    if (error?.code === "23505") {
        throw new Error("같은 이름의 작업이 이미 있습니다. 작업 이름을 바꿔 주세요.");
    }
    if (error) throw toError(error, "작업을 저장하지 못했습니다.");
}

/** ids 순서대로 돌려준다 */
export async function fetchRiskBodies(kind: RiskLibraryKind, ids: string[]): Promise<RiskBody[]> {
    const { data, error } = await supabase.from(TABLE[kind]).select("id, content").in("id", ids);
    if (error) throw toError(error, "내용을 불러오지 못했습니다.");
    const contents = new Map((data ?? []).map((row) => [row.id as string, row.content as unknown]));
    if (ids.some((id) => !contents.has(id))) {
        throw new Error("이미 삭제된 항목입니다. 목록을 다시 열어 주세요.");
    }
    return ids.map((id) => fromStoredRiskBody(contents.get(id)));
}

/**
 * 새 이름이면 저장하고 true. 같은 이름이 있으면 아무것도 바꾸지 않고 false.
 * 화면이 덮어쓸지 물어본 뒤 overwriteRiskBody 를 부른다.
 */
export async function saveNewRiskBody(
    kind: RiskLibraryKind,
    name: string,
    content: StoredRiskBody
): Promise<boolean> {
    const { error } = await supabase.from(TABLE[kind]).insert({ name: name.trim(), content });
    if (error?.code === "23505") return false;
    if (error) throw toError(error, "저장하지 못했습니다.");
    return true;
}

/** 같은 이름의 내용을 바꾼다. 그 사이 지워졌으면 새로 넣는다 */
export async function overwriteRiskBody(
    kind: RiskLibraryKind,
    name: string,
    content: StoredRiskBody
): Promise<void> {
    const { error } = await supabase
        .from(TABLE[kind])
        .upsert({ name: name.trim(), content }, { onConflict: "name" });
    if (error) throw toError(error, "저장하지 못했습니다.");
}

export async function deleteRiskBody(kind: RiskLibraryKind, id: string): Promise<void> {
    const { error } = await supabase.from(TABLE[kind]).delete().eq("id", id);
    if (error) throw toError(error, "삭제하지 못했습니다.");
}
