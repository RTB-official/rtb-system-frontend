import { useEffect, useState } from "react";
import {
    fetchScheduleStatusHistory,
    type ScheduleStatusHistoryEntry,
    type ScheduleStatusLogField,
} from "../../lib/scheduleApi";
import {
    parseScheduleStatusCellValue,
    resolveScheduleStatusOption,
    type ScheduleStatusField,
} from "./scheduleStatusOptions";

const LOG_FIELD: Record<ScheduleStatusField, ScheduleStatusLogField> = {
    entryApplication: "entry_application",
    materialPrep: "material_prep",
};

const HISTORY_LIMIT = 5;

function statusLabel(field: ScheduleStatusField, value: string) {
    return resolveScheduleStatusOption(field, value)?.label ?? "미선택";
}

/** 「승인대기중 → 승인완료」 · 처음 입력은 「없음 → …」 · 상태가 같으면 상세 내용만 바뀐 것 */
function describeChange(field: ScheduleStatusField, entry: ScheduleStatusHistoryEntry) {
    const next = statusLabel(field, entry.newValue);
    if (entry.oldValue == null) return `없음 → ${next}`;
    const prev = statusLabel(field, entry.oldValue);
    if (prev !== next) return `${prev} → ${next}`;
    const prevDetail = parseScheduleStatusCellValue(field, entry.oldValue).detail.trim();
    const nextDetail = parseScheduleStatusCellValue(field, entry.newValue).detail.trim();
    return prevDetail !== nextDetail ? `${next} · 상세 내용 수정` : next;
}

function formatChangedAt(iso: string) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(
        date.getMinutes()
    )}`;
}

type HistoryState =
    | { kind: "loading" }
    | { kind: "error" }
    | { kind: "ready"; entries: ScheduleStatusHistoryEntry[] };

/**
 * 상태 고르기 메뉴 아래의 변경 기록.
 * 저장된 판 기준이다 — 저장 전에 화면에서 바꾼 값은 아직 기록에 없다.
 */
export default function ScheduleStatusHistory({
    field,
    source,
}: {
    field: ScheduleStatusField;
    /** 저장된 판의 줄 (새 줄 · 엑셀 줄은 null → 기록 없음) */
    source: { versionId: string; position: number } | null;
}) {
    const [state, setState] = useState<HistoryState>(() =>
        source ? { kind: "loading" } : { kind: "ready", entries: [] }
    );
    const versionId = source?.versionId ?? null;
    const position = source?.position ?? null;

    useEffect(() => {
        if (!versionId || position == null) {
            setState({ kind: "ready", entries: [] });
            return;
        }
        let cancelled = false;
        setState({ kind: "loading" });
        fetchScheduleStatusHistory({
            versionId,
            position,
            field: LOG_FIELD[field],
            limit: HISTORY_LIMIT,
        })
            .then((entries) => {
                if (!cancelled) setState({ kind: "ready", entries });
            })
            .catch((err) => {
                console.error(err);
                if (!cancelled) setState({ kind: "error" });
            });
        return () => {
            cancelled = true;
        };
    }, [field, versionId, position]);

    return (
        <div className="mt-1 border-t border-gray-100 px-1.5 pb-0.5 pt-2 text-left">
            <p className="text-[11px] font-medium text-gray-500">변경 기록</p>
            {state.kind === "loading" ? (
                <p className="mt-1 text-[12px] text-gray-400">불러오는 중…</p>
            ) : state.kind === "error" ? (
                <p className="mt-1 text-[12px] text-rose-500">
                    기록을 불러오지 못했습니다.
                </p>
            ) : state.entries.length === 0 ? (
                <p className="mt-1 text-[12px] text-gray-400">기록 없음</p>
            ) : (
                <ul className="mt-1 flex max-h-44 flex-col gap-1.5 overflow-y-auto">
                    {state.entries.map((entry, index) => (
                        <li key={entry.id} className="min-w-0">
                            <p
                                className={`truncate text-[12px] ${
                                    index === 0
                                        ? "font-semibold text-gray-900"
                                        : "text-gray-700"
                                }`}
                            >
                                {describeChange(field, entry)}
                            </p>
                            <p className="truncate text-[11px] text-gray-500">
                                {formatChangedAt(entry.changedAt)} ·{" "}
                                {entry.changedByName?.trim() || "알 수 없음"}
                            </p>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
