import { useEffect, useRef, useState } from "react";
import {
    fetchScheduleStatusHistory,
    SCHEDULE_STATUS_LOG_FIELD,
    type ScheduleStatusHistoryEntry,
} from "../../lib/scheduleApi";
import Button from "../common/Button";
import BaseModal from "../ui/BaseModal";
import ConfirmDialog from "../ui/ConfirmDialog";
import { formatStatusChangedAt } from "./ScheduleStatusHistory";
import {
    formatScheduleStatusCellValue,
    parseScheduleStatusCellValue,
    SCHEDULE_STATUS_FIELD_LABEL,
    type ScheduleStatusField,
} from "./scheduleStatusOptions";

/** 서버 함수가 한 번에 주는 최대 건수 */
const HISTORY_LIMIT = 50;

type RowSource = { versionId: string; position: number };

function DetailBlock({ label, text }: { label: string; text: string }) {
    return (
        <div className="min-w-0 rounded-lg bg-gray-50 px-3 py-2">
            <p className="text-[12px] font-medium text-gray-500">{label}</p>
            <p
                className={`mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed ${
                    text ? "text-gray-800" : "text-gray-400"
                }`}
            >
                {text || "없음"}
            </p>
        </div>
    );
}

type HistoryState =
    | { kind: "loading" }
    | { kind: "error" }
    | { kind: "ready"; entries: ScheduleStatusHistoryEntry[]; capped: boolean };

const NO_HISTORY: HistoryState = { kind: "ready", entries: [], capped: false };

/** 상세 내용이 바뀐 기록만. 상태만 바뀐 기록은 상태 메뉴에서 보여 준다. */
function DetailHistory({
    field,
    source,
}: {
    field: ScheduleStatusField;
    source: RowSource | null;
}) {
    const [state, setState] = useState<HistoryState>(() =>
        source ? { kind: "loading" } : NO_HISTORY
    );
    const versionId = source?.versionId ?? null;
    const position = source?.position ?? null;
    const detailOf = (value: string | null) =>
        parseScheduleStatusCellValue(field, value ?? "").detail.trim();

    useEffect(() => {
        if (!versionId || position == null) {
            setState(NO_HISTORY);
            return;
        }
        let cancelled = false;
        setState({ kind: "loading" });
        fetchScheduleStatusHistory({
            versionId,
            position,
            field: SCHEDULE_STATUS_LOG_FIELD[field],
            limit: HISTORY_LIMIT,
        })
            .then((entries) => {
                if (cancelled) return;
                setState({
                    kind: "ready",
                    entries: entries.filter(
                        (entry) => detailOf(entry.oldValue) !== detailOf(entry.newValue)
                    ),
                    capped: entries.length >= HISTORY_LIMIT,
                });
            })
            .catch((err) => {
                console.error(err);
                if (!cancelled) setState({ kind: "error" });
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- detailOf 는 field 로만 정해진다
    }, [field, versionId, position]);

    return (
        <section>
            <h3 className="text-sm font-semibold text-gray-900">변경 기록</h3>
            {state.kind === "loading" ? (
                <p className="mt-2 text-[13px] text-gray-400">불러오는 중…</p>
            ) : state.kind === "error" ? (
                <p className="mt-2 text-[13px] text-rose-500">기록을 불러오지 못했습니다.</p>
            ) : state.entries.length === 0 ? (
                <p className="mt-2 text-[13px] text-gray-400">기록 없음</p>
            ) : (
                <ul className="mt-3 divide-y divide-gray-100">
                    {state.entries.map((entry) => (
                        <li key={entry.id} className="py-3 first:pt-0 last:pb-0">
                            <p className="text-[13px] text-gray-500">
                                {formatStatusChangedAt(entry.changedAt)} ·{" "}
                                {entry.changedByName?.trim() || "알 수 없음"}
                            </p>
                            <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                                <DetailBlock label="이전" text={detailOf(entry.oldValue)} />
                                <DetailBlock label="변경" text={detailOf(entry.newValue)} />
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {state.kind === "ready" && state.capped ? (
                <p className="mt-3 text-[12px] text-gray-400">
                    최근 변경 {HISTORY_LIMIT}건 기준
                </p>
            ) : null}
        </section>
    );
}

type ScheduleStatusDetailModalProps = {
    field: ScheduleStatusField;
    value: string;
    /** 어느 일정인지 (배 이름) */
    rowLabel: string;
    /** 저장된 판의 줄 위치. 새 줄 · 엑셀 줄은 null — 바로 저장할 곳이 없어 화면에만 적용한다. */
    source: RowSource | null;
    /** 끝나면 모달을 닫는다. 실패하면 throw — 적은 내용을 남긴 채 모달을 그대로 둔다. */
    onSubmit: (value: string) => Promise<void>;
    onClose: () => void;
};

/** 출입신청 · 자재준비의 상세 내용과 그 변경 기록 */
export default function ScheduleStatusDetailModal({
    field,
    value,
    rowLabel,
    source,
    onSubmit,
    onClose,
}: ScheduleStatusDetailModalProps) {
    const saved = parseScheduleStatusCellValue(field, value);
    const [detail, setDetail] = useState(saved.detail);
    const [submitting, setSubmitting] = useState(false);
    const [discardOpen, setDiscardOpen] = useState(false);
    const mountedRef = useRef(true);
    const label = `${SCHEDULE_STATUS_FIELD_LABEL[field]} 상세 내용`;
    const nextValue = formatScheduleStatusCellValue(saved.status, detail);
    const changed = nextValue !== formatScheduleStatusCellValue(saved.status, saved.detail);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const requestClose = () => {
        if (submitting || discardOpen) return;
        if (changed) {
            setDiscardOpen(true);
            return;
        }
        onClose();
    };

    const submit = async () => {
        if (submitting || !changed) return;
        setSubmitting(true);
        try {
            await onSubmit(nextValue);
            onClose();
        } catch {
            // 안내는 onSubmit 쪽에서 띄운다
        } finally {
            if (mountedRef.current) setSubmitting(false);
        }
    };

    return (
        <>
            <BaseModal
                isOpen
                onClose={requestClose}
                title={rowLabel ? `${label} · ${rowLabel}` : label}
                maxWidth="max-w-[640px]"
                footer={
                    <div className="flex w-full gap-2">
                        <Button
                            variant="outline"
                            size="lg"
                            fullWidth
                            onClick={requestClose}
                            disabled={submitting}
                        >
                            취소
                        </Button>
                        <Button
                            size="lg"
                            fullWidth
                            onClick={() => void submit()}
                            disabled={!changed || submitting}
                        >
                            {submitting ? "저장 중..." : source ? "저장" : "적용"}
                        </Button>
                    </div>
                }
            >
                <div className="flex flex-col gap-5 pl-1 pr-3 pt-1 text-left">
                    <textarea
                        value={detail}
                        onChange={(event) => setDetail(event.target.value)}
                        disabled={submitting}
                        rows={8}
                        autoFocus
                        aria-label={label}
                        className="w-full resize-y rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-[16px] leading-relaxed text-gray-900 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                    />
                    <DetailHistory field={field} source={source} />
                </div>
            </BaseModal>
            <ConfirmDialog
                isOpen={discardOpen}
                onClose={() => setDiscardOpen(false)}
                onConfirm={onClose}
                title="닫기"
                message="변경한 내용을 저장하지 않고 닫으시겠습니까?"
                confirmText="닫기"
                cancelText="계속 작성"
                confirmVariant="danger"
            />
        </>
    );
}
