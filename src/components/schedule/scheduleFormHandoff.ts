import type { ScheduleSheetRow } from "./scheduleTableShared";

/**
 * 일정 등록 표의 줄 → 양식 페이지(새 탭)로 내용을 넘긴다.
 * 저장하지 않은 줄도 있으므로 DB 가 아니라 이 브라우저에 잠깐 적어 둔다.
 * 주소에는 짧은 키만 붙인다 (이름 · 선명 같은 내용은 주소에 넣지 않는다).
 */
const STORAGE_KEY = "schedule-form-rows";
const MAX_ENTRIES = 20;

export type ScheduleFormRow = Omit<ScheduleSheetRow, "id">;

type StoredEntry = { key: string; row: ScheduleFormRow };

function readEntries(): StoredEntry[] {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
        return Array.isArray(parsed) ? (parsed as StoredEntry[]) : [];
    } catch {
        return [];
    }
}

/** 줄 내용을 적어 두고 키를 돌려준다. 저장할 수 없으면 null. */
export function storeScheduleFormRow(row: ScheduleSheetRow): string | null {
    const { id: _id, ...fields } = row;
    const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    try {
        const entries = [{ key, row: fields }, ...readEntries()].slice(0, MAX_ENTRIES);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
        return key;
    } catch {
        return null;
    }
}

export function readScheduleFormRow(key: string | null): ScheduleFormRow | null {
    if (!key) return null;
    return readEntries().find((entry) => entry.key === key)?.row ?? null;
}

/** 일정의 책임자 = Team member 의 첫 번째 사람 (이름은 공백으로 나뉜다). */
export function getScheduleLeaderName(teamMember: string): string {
    return teamMember.trim().split(/\s+/)[0] ?? "";
}

/** Team member 를 이름과, 「외주2명」 「프리2명」처럼 이름 없이 적은 사람 수로 나눈다. */
export function getScheduleTeam(teamMember: string): { names: string[]; unnamed: number } {
    let unnamed = 0;
    const names = teamMember.replace(/(?:^|\s)[^\s\d]*\s*(\d+)\s*명(?=\s|$)/g, (_all, n) => {
        unnamed += Number(n);
        return " ";
    });
    return { names: names.trim().split(/\s+/).filter(Boolean), unnamed };
}

/** Team member 를 적힌 순서대로 나눈다. 「외주2명」처럼 이름 없이 적은 것도 그대로 둔다 (named: false) */
export function getScheduleTeamMembers(teamMember: string): { text: string; named: boolean }[] {
    return (teamMember.match(/[^\s\d]*\s*\d+\s*명(?=\s|$)|\S+/g) ?? []).map((part) => {
        const text = part.replace(/\s+/g, " ").trim();
        return { text, named: !/\d+\s*명$/.test(text) };
    });
}

/** 인원 = Team member 의 사람 수. 「외주2명」처럼 적은 것은 그 숫자만큼 센다. */
export function countScheduleTeam(teamMember: string): number {
    const { names, unnamed } = getScheduleTeam(teamMember);
    return names.length + unnamed;
}

/** Team member 의 이름들 */
export function getScheduleTeamNames(teamMember: string): string[] {
    return getScheduleTeam(teamMember).names;
}

/** 「Ship name_Work Item」 */
export function getScheduleWorkName(row: ScheduleFormRow | null): string {
    return [row?.shipName, row?.workItem]
        .map((text) => text?.trim())
        .filter(Boolean)
        .join("_");
}

/**
 * Work location 의 EMD 공장 번호 → 「EMD 대형엔진 1-1공장」. 읽을 수 없으면 null.
 * 일정에는 「HD중공업 EMD 1-1」처럼 회사 이름이 앞에 붙기도 한다.
 */
export function parseEmdFactory(workLocation: string): string | null {
    const pattern = /EMD\s*#?\s*(\d+(?:\s*-\s*\d+)?)(?:\s*공장)?/gi;
    const matches = [...workLocation.matchAll(pattern)];
    // 공장이 둘 이상이거나 다른 숫자가 섞여 있으면 어느 공장인지 알 수 없다
    if (matches.length !== 1 || /\d/.test(workLocation.replace(pattern, ""))) return null;
    return `EMD 대형엔진 ${matches[0][1].replace(/\s+/g, "")}공장`;
}

function toDateKey(year: number, monthDay: string): string | null {
    const match = monthDay.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!match) return null;
    const [month, day] = [Number(match[1]), Number(match[2])];
    const date = new Date(year, month - 1, day);
    // 2/30 처럼 없는 날짜는 받지 않는다
    if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Period(「12/28」 · 「12/21~12/24」) → 시작일 · 종료일(YYYY-MM-DD). 읽을 수 없으면 null.
 * Period 에는 연도가 없어서 오늘과 가장 가까운 해로 본다 (12월에 만드는 1월 일정은 다음 해).
 */
export function parseSchedulePeriod(
    period: string,
    today: Date = new Date()
): { start: string; end: string } | null {
    const parts = period.split("~").map((part) => part.trim());
    if (parts.length > 2) return null;
    const distance = (key: string) => Math.abs(new Date(`${key}T00:00:00`).getTime() - today.getTime());
    const start = [-1, 0, 1]
        .map((offset) => toDateKey(today.getFullYear() + offset, parts[0]))
        .filter((key): key is string => key !== null)
        .sort((a, b) => distance(a) - distance(b))[0];
    if (!start) return null;
    if (parts.length === 1) return { start, end: start };
    const startYear = Number(start.slice(0, 4));
    let end = toDateKey(startYear, parts[1]);
    // 12/30~1/2 처럼 해를 넘기는 일정
    if (end && end < start) end = toDateKey(startYear + 1, parts[1]);
    return end ? { start, end } : null;
}
