// src/pages/Schedule/ScheduleCreatePage.tsx
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import useIsMobile from "../../hooks/useIsMobile";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import ActionMenu from "../../components/common/ActionMenu";
import { useAuth } from "../../store/auth";
import { PATHS } from "../../utils/paths";
import {
    IconArrowBack,
    IconArrowDown,
    IconArrowUp,
    IconCheck,
    IconCopy,
    IconEdit,
    IconExportDocuments,
    IconPaste,
    IconPlus,
    IconSave,
    IconTrash,
} from "../../components/icons/Icons";
import Button from "../../components/common/Button";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { useToast } from "../../components/ui/ToastProvider";
import {
    SCHEDULE_BASE_MIN_WIDTH,
    SCHEDULE_CELL_BORDER,
    SCHEDULE_EDITABLE_FIELDS,
    SCHEDULE_EXTRA_COLUMNS_TOTAL_WIDTH,
    SCHEDULE_LABEL_BG,
    SCHEDULE_TABLE_MIN_WIDTH,
    SCHEDULE_TITLE_BG,
    areScheduleIndicesContiguous,
    buildScheduleMergeLookup,
    getScheduleColumns,
    pruneScheduleFieldMerges,
    type ScheduleFieldKey,
    type ScheduleFieldMerge,
    type ScheduleSheetRow,
    type ScheduleInsertValues,
} from "../../components/schedule/scheduleTableShared";
import ScheduleExtraColumnsToggle from "../../components/schedule/ScheduleExtraColumnsToggle";
import ScheduleFormLinks from "../../components/schedule/ScheduleFormLinks";
import ScheduleSheetSkeleton from "../../components/schedule/ScheduleSheetSkeleton";
import ScheduleStatusCell from "../../components/schedule/ScheduleStatusCell";
import { formatStatusChangedAt } from "../../components/schedule/ScheduleStatusHistory";
import ScheduleStatusDetailModal from "../../components/schedule/ScheduleStatusDetailModal";
import ScheduleTableZoom from "../../components/schedule/ScheduleTableZoom";
import {
    isScheduleStatusField,
    SCHEDULE_STATUS_FIELD_LABEL,
    SCHEDULE_STATUS_FIELDS,
    SCHEDULE_STATUS_HEADER_BG,
    type ScheduleStatusField,
} from "../../components/schedule/scheduleStatusOptions";
import ScheduleDashboardCalendar, {
    type ScheduleCalendarEditTarget,
} from "../../components/schedule/ScheduleDashboardCalendar";
import { setNavigationGuard } from "../../lib/navigationGuard";
import {
    fetchLatestScheduleSavedAt,
    fetchLatestScheduleSheet,
    fetchNextScheduleVersion,
    fetchScheduleRowStatuses,
    fetchScheduleSavedAt,
    fetchScheduleVersionsSavedAfter,
    getLocalScheduleDate,
    parseScheduleSheetRowSource,
    saveScheduleVersion,
    updateScheduleRowStatuses,
    type SavedScheduleVersion,
    type ScheduleStatusChange,
} from "../../lib/scheduleApi";
import { parseScheduleExcelFile } from "../../utils/parseScheduleExcel";

const COPY = {
    pageTitle: "\uC77C\uC815 \uB4F1\uB85D",
    save: "\uC800\uC7A5",
    excelImport: "\uC5D1\uC140 \uBD88\uB7EC\uC624\uAE30",
    importLatest: "\uAC00\uC838\uC624\uAE30",
    importLatestEmpty: "\uAC00\uC838\uC62C \uC77C\uC815\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.",
    importLatestSuccess: (key: string, n: number) =>
        `${key} \uC77C\uC815 ${n}\uAC74\uC744 \uAC00\uC838\uC654\uC2B5\uB2C8\uB2E4.`,
    importLatestFailed: "\uC77C\uC815\uC744 \uAC00\uC838\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
    addRow: "\uD589 \uCD94\uAC00",
    deleteRow: "\uC0AD\uC81C",
    moveUp: "\uD55C\uCE78\uC704\uB85C",
    moveDown: "\uD55C\uCE78\uC544\uB798\uB85C",
    copyRow: "\uBCF5\uC0AC",
    pasteRow: "\uBD99\uC5EC\uB123\uAE30",
    selectRows: "\uC120\uD0DD",
    mergeCells: "\uD569\uCE58\uAE30",
    unmergeCells: "\uD569\uCE58\uAE30 \uD574\uC81C",
    mergeNeedContiguous: "\uC5F0\uC18D\uB41C \uD589\uB9CC \uD569\uCE60 \uC218 \uC788\uC2B5\uB2C8\uB2E4.",
    mergeNone: "\uAC19\uC740 \uB0B4\uC6A9\uC758 \uCEEC\uB7FC\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.",
    editRow: "\uC218\uC815",
    excelLoaded: (n: number) =>
        `\uC5D1\uC140\uC5D0\uC11C ${n}\uAC74\uC744 \uBD88\uB7EC\uC654\uC2B5\uB2C8\uB2E4.`,
    excelLoadFailed: "\uC5D1\uC140 \uBD88\uB7EC\uC624\uAE30\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4.",
    saveSuccess: (key: string, n: number) =>
        `${key}\uC5D0 ${n}\uAC74\uC744 \uC800\uC7A5\uD588\uC2B5\uB2C8\uB2E4.`,
    saveFailed: "\uC77C\uC815 \uC800\uC7A5\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4.",
} as const;


export type ScheduleRow = ScheduleSheetRow & {
    /** YYYY-MM-DD start used to order rows added from the calendar. */
    periodFrom?: string;
};

function periodSortKey(row: ScheduleRow): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(row.periodFrom ?? "")) return row.periodFrom as string;
    const from = row.period.split("~")[0]?.trim() ?? "";
    const match = from.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!match) return "9999-99-99";
    const year = new Date().getFullYear();
    return `${year}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
}

type FieldKey = ScheduleFieldKey;

/** Editable column order (left → right), excluding No. */
const EDITABLE_FIELDS: FieldKey[] = SCHEDULE_EDITABLE_FIELDS;

const UPPERCASE_FIELDS = new Set<FieldKey>(["shipName", "engineType"]);

function createEmptyRow(): ScheduleRow {
    return {
        id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        customerCompany: "",
        customerContact: "",
        shipName: "",
        engineType: "",
        workLocation: "",
        period: "",
        workItem: "",
        manpower: "",
        teamMember: "",
        car: "",
        yardPic: "",
        remark: "",
        entryApplication: "",
        materialPrep: "",
    };
}

function rowHasInput(row: ScheduleRow): boolean {
    return EDITABLE_FIELDS.some((key) => row[key].trim() !== "");
}

/** 화면의 줄이 나온 저장된 일정표. 무엇이 바뀌었는지 가리는 기준이다. */
type LoadedSheet = {
    scheduleDate: string;
    rows: ScheduleRow[];
    cellMerges: ScheduleFieldMerge[];
};

const NON_STATUS_FIELDS = SCHEDULE_EDITABLE_FIELDS.filter(
    (field) => !isScheduleStatusField(field)
);

function mergesKey(merges: ScheduleFieldMerge[], rows: ScheduleRow[]): string {
    return pruneScheduleFieldMerges(merges, rows)
        .map((merge) => `${merge.field}|${merge.rowIds.join(",")}`)
        .sort()
        .join("\n");
}

/**
 * 불러온 일정표와 비교해 출입신청 · 자재준비만 바뀌었으면 그 목록을, 다른 것도 바뀌었으면 null 을 돌려준다.
 * 빈 배열이면 바뀐 것이 없다.
 */
function getStatusOnlyChanges(
    loaded: LoadedSheet,
    rows: ScheduleRow[],
    merges: ScheduleFieldMerge[]
): Array<{ rowId: string; field: ScheduleStatusField; value: string }> | null {
    const current = rows.filter(rowHasInput);
    if (current.length !== loaded.rows.length) return null;
    const changes: Array<{ rowId: string; field: ScheduleStatusField; value: string }> = [];
    for (let i = 0; i < current.length; i += 1) {
        const row = current[i]!;
        const base = loaded.rows[i]!;
        if (row.id !== base.id) return null;
        if (NON_STATUS_FIELDS.some((field) => row[field].trim() !== base[field].trim())) {
            return null;
        }
        for (const field of SCHEDULE_STATUS_FIELDS) {
            if (row[field].trim() !== base[field].trim()) {
                changes.push({ rowId: row.id, field, value: row[field] });
            }
        }
    }
    if (mergesKey(merges, current) !== mergesKey(loaded.cellMerges, loaded.rows)) return null;
    return changes;
}

function hasAnyTableInput(rows: ScheduleRow[]): boolean {
    return rows.some(rowHasInput);
}

const TITLE_BG = SCHEDULE_TITLE_BG;
const LABEL_BG = SCHEDULE_LABEL_BG;
const CELL_BORDER = SCHEDULE_CELL_BORDER;

/** Latin lowercase → uppercase; numbers and special characters are kept as entered. */
function normalizeUppercaseField(value: string): string {
    return value.toUpperCase();
}

function shouldMoveFromCell(
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    multiline: boolean
): boolean {
    const el = e.currentTarget;
    const pos = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (pos !== end) return false;
    const value = el.value;

    if (multiline && el instanceof HTMLTextAreaElement) {
        if (e.key === "ArrowUp") return !value.slice(0, pos).includes("\n");
        if (e.key === "ArrowDown") return !value.slice(pos).includes("\n");
        if (e.key === "ArrowLeft") return pos === 0 || value.charAt(pos - 1) === "\n";
        if (e.key === "ArrowRight") {
            return pos === value.length || value.charAt(pos) === "\n";
        }
        return false;
    }

    if (e.key === "ArrowUp" || e.key === "ArrowDown") return true;
    if (e.key === "ArrowLeft") return pos === 0;
    if (e.key === "ArrowRight") return pos === value.length;
    return false;
}

function CellInput({
    value,
    onChange,
    multiline,
    uppercaseLettersOnly,
    focusKey,
    onArrowNavigate,
    locked = false,
}: {
    value: string;
    onChange: (v: string) => void;
    multiline?: boolean;
    uppercaseLettersOnly?: boolean;
    focusKey: string;
    onArrowNavigate: (
        e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
        direction: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"
    ) => void;
    /** When true (row multi-select mode), clicks pass through to the row. */
    locked?: boolean;
}) {
    const applyChange = (raw: string) => {
        onChange(uppercaseLettersOnly ? normalizeUppercaseField(raw) : raw);
    };
    const inputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fieldClass =
        "w-full bg-transparent text-[11px] md:text-[12px] text-gray-900 text-center outline-none resize-none leading-snug";

    useLayoutEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }, [value]);

    useEffect(() => {
        if (!locked) return;
        const active = document.activeElement;
        if (
            active === inputRef.current ||
            active === textareaRef.current
        ) {
            (active as HTMLElement).blur();
        }
    }, [locked]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (
            e.key !== "ArrowUp" &&
            e.key !== "ArrowDown" &&
            e.key !== "ArrowLeft" &&
            e.key !== "ArrowRight"
        ) {
            return;
        }
        if (!shouldMoveFromCell(e, multiline === true)) return;
        e.preventDefault();
        onArrowNavigate(e, e.key);
    };

    const focusField = () => {
        if (locked) return;
        (multiline ? textareaRef.current : inputRef.current)?.focus();
    };

    return (
        <div
            className={`flex min-h-[72px] h-full w-full items-center justify-center px-1 py-1 ${
                locked ? "pointer-events-none" : "cursor-text"
            }`}
            onMouseDown={(e) => {
                if (locked) return;
                // Clicking empty top/bottom of the cell still focuses the field
                if (e.target === e.currentTarget) {
                    e.preventDefault();
                    focusField();
                }
            }}
        >
            {multiline ? (
                <textarea
                    ref={textareaRef}
                    data-schedule-focus={focusKey}
                    value={value}
                    onChange={(e) => applyChange(e.target.value)}
                    onKeyDown={handleKeyDown}
                    rows={1}
                    spellCheck={false}
                    readOnly={locked}
                    tabIndex={locked ? -1 : undefined}
                    className={`${fieldClass} overflow-hidden whitespace-pre-wrap break-words`}
                />
            ) : (
                <input
                    ref={inputRef}
                    type="text"
                    data-schedule-focus={focusKey}
                    value={value}
                    onChange={(e) => applyChange(e.target.value)}
                    onKeyDown={handleKeyDown}
                    spellCheck={false}
                    readOnly={locked}
                    tabIndex={locked ? -1 : undefined}
                    className={fieldClass}
                />
            )}
        </div>
    );
}

function RowMenuButton({
    icon,
    label,
    disabled = false,
    onClick,
}: {
    icon: ReactNode;
    label: string;
    disabled?: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[15px] font-medium transition-colors ${
                disabled
                    ? "cursor-not-allowed text-gray-300"
                    : "cursor-pointer text-gray-800 hover:bg-gray-50 active:bg-gray-100"
            }`}
            onClick={onClick}
        >
            <span className={disabled ? "text-gray-300" : "text-gray-700"}>{icon}</span>
            {label}
        </button>
    );
}

export default function ScheduleCreatePage() {
    const navigate = useNavigate();
    const { showSuccess, showError } = useToast();
    const isMobile = useIsMobile();
    const { profile, loadingProfile } = useAuth();
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();

    // 일정 등록은 admin만 접근 가능 (RequireAuth가 로드한 프로필 기준)
    useEffect(() => {
        if (loadingProfile || !profile) return;
        if (profile.role !== "admin") {
            navigate(PATHS.scheduleList, { replace: true });
        }
    }, [loadingProfile, profile, navigate]);
    const [rows, setRows] = useState<ScheduleRow[]>(() =>
        [createEmptyRow()]
    );
    const [excelImporting, setExcelImporting] = useState(false);
    const [importingLatest, setImportingLatest] = useState(false);
    const [importConfirmOpen, setImportConfirmOpen] = useState(false);
    const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
    const [rowMenuAnchor, setRowMenuAnchor] = useState<HTMLElement | null>(null);
    const [multiSelectMode, setMultiSelectMode] = useState(false);
    const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
    const [cellMerges, setCellMerges] = useState<ScheduleFieldMerge[]>([]);
    const cellMergesRef = useRef(cellMerges);
    cellMergesRef.current = cellMerges;
    const loadedSheetRef = useRef<LoadedSheet | null>(null);
    /**
     * 이 화면이 알고 있는 마지막 저장 시각. 이 뒤에 저장된 일정표가 있으면 저장 전에 묻는다.
     * 불러왔으면 그 일정표, 새로 작성이면 화면을 연 때의 최신 일정표 기준. 읽지 못했으면 null (묻지 않는다).
     */
    const knownSavedAtRef = useRef<string | null>(null);
    const [newerVersions, setNewerVersions] = useState<SavedScheduleVersion[]>([]);
    const [detailEditor, setDetailEditor] = useState<{
        rowId: string;
        field: ScheduleStatusField;
    } | null>(null);
    const detailEditorRow = detailEditor
        ? rows.find((row) => row.id === detailEditor.rowId)
        : undefined;
    const [copiedRow, setCopiedRow] = useState<Omit<ScheduleRow, "id"> | null>(null);
    const [calendarEditTarget, setCalendarEditTarget] =
        useState<ScheduleCalendarEditTarget | null>(null);
    const [versionKey, setVersionKey] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
    const [pendingPath, setPendingPath] = useState<string | null>(null);
    const excelFileInputRef = useRef<HTMLInputElement>(null);
    const tableAreaRef = useRef<HTMLDivElement>(null);
    const tableMeasureRef = useRef<HTMLDivElement>(null);
    const [revealExtraColumns, setRevealExtraColumns] = useState(false);
    const [sheetBaseWidth, setSheetBaseWidth] = useState(SCHEDULE_BASE_MIN_WIDTH);
    const backConfirmFromPopStateRef = useRef(false);
    const isDirty = hasAnyTableInput(rows);
    const isDirtyRef = useRef(isDirty);
    const scheduleColumns = getScheduleColumns(sheetBaseWidth);
    const scheduleTableWidth = Math.max(
        SCHEDULE_TABLE_MIN_WIDTH,
        sheetBaseWidth + SCHEDULE_EXTRA_COLUMNS_TOTAL_WIDTH
    );

    useLayoutEffect(() => {
        const el = tableMeasureRef.current;
        if (!el) return;
        const update = () => {
            setSheetBaseWidth(Math.max(SCHEDULE_BASE_MIN_WIDTH, el.clientWidth));
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        isDirtyRef.current = isDirty;
    }, [isDirty]);

    // dirty일 때만: 브라우저 뒤로가기 / 새로고침 이탈 확인
    useEffect(() => {
        if (!isDirty) return;

        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = "";
        };

        function handlePopState() {
            backConfirmFromPopStateRef.current = true;
            setLeaveConfirmOpen(true);
        }

        window.history.pushState({ __block_back: true }, "", window.location.href);
        window.addEventListener("beforeunload", handleBeforeUnload);
        window.addEventListener("popstate", handlePopState);

        return () => {
            window.removeEventListener("beforeunload", handleBeforeUnload);
            window.removeEventListener("popstate", handlePopState);
        };
    }, [isDirty]);

    useEffect(() => {
        setNavigationGuard((to) => {
            if (!isDirtyRef.current) return false;
            if (to === window.location.pathname) return false;
            backConfirmFromPopStateRef.current = false;
            setPendingPath(to);
            setLeaveConfirmOpen(true);
            return true;
        });
        return () => setNavigationGuard(null);
    }, []);

    const leaveToList = () => {
        const next = pendingPath ?? PATHS.scheduleList;
        backConfirmFromPopStateRef.current = false;
        setLeaveConfirmOpen(false);
        setPendingPath(null);
        navigate(next);
    };

    const handleBackClick = () => {
        if (!isDirtyRef.current) {
            navigate(PATHS.scheduleList);
            return;
        }
        backConfirmFromPopStateRef.current = false;
        setPendingPath(PATHS.scheduleList);
        setLeaveConfirmOpen(true);
    };

    const handleLeaveConfirmClose = () => {
        if (backConfirmFromPopStateRef.current) {
            window.history.pushState(
                { __block_back: true },
                "",
                window.location.href
            );
        }
        backConfirmFromPopStateRef.current = false;
        setPendingPath(null);
        setLeaveConfirmOpen(false);
    };

    const refreshVersionKey = async () => {
        const next = await fetchNextScheduleVersion();
        setVersionKey(next.versionKey);
        return next;
    };

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const [next, savedAt] = await Promise.all([
                    fetchNextScheduleVersion(),
                    fetchLatestScheduleSavedAt(),
                ]);
                if (cancelled) return;
                setVersionKey(next.versionKey);
                // 그 사이 일정표를 불러왔으면 불러온 것이 기준이다
                knownSavedAtRef.current ??= savedAt;
            } catch (err) {
                console.error(err);
                if (!cancelled) {
                    setVersionKey(null);
                    showError("일정 버전 정보를 불러오지 못했습니다.");
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [showError]);

    useEffect(() => {
        setImportConfirmOpen(true);
    }, []);

    /** 저장된 줄의 출입신청 · 자재준비를 새 일정표 없이 그 자리에서 저장하고 화면에 반영한다. */
    const saveStatuses = async (
        changes: Array<{ rowId: string; field: ScheduleStatusField; value: string }>
    ) => {
        const loaded = loadedSheetRef.current;
        let versionId: string | null = null;
        const payload: ScheduleStatusChange[] = changes.map(({ rowId, field, value }) => {
            const source = parseScheduleSheetRowSource(rowId);
            const base = loaded?.rows.find((row) => row.id === rowId);
            if (!source || !base || (versionId && versionId !== source.versionId)) {
                throw new Error(COPY.saveFailed);
            }
            versionId = source.versionId;
            return {
                position: source.position,
                field,
                oldValue: base[field],
                newValue: value,
            };
        });
        if (!versionId) throw new Error(COPY.saveFailed);
        const saved = await updateScheduleRowStatuses(versionId, payload);

        const apply = (row: ScheduleRow): ScheduleRow => {
            const mine = changes.filter((change) => change.rowId === row.id);
            if (mine.length === 0) return row;
            const next = { ...row };
            for (const change of mine) next[change.field] = change.value;
            return next;
        };
        if (loaded && loadedSheetRef.current === loaded) {
            loadedSheetRef.current = { ...loaded, rows: loaded.rows.map(apply) };
        }
        setRows((prev) => prev.map(apply));
        return saved;
    };

    /** 상태 고르기 · 상세 내용 모달의 저장. 합친 칸이면 합친 줄 모두에 적용한다. */
    const submitStatus = async (rowId: string, field: ScheduleStatusField, value: string) => {
        const merge = cellMergesRef.current.find(
            (item) => item.field === field && item.rowIds.includes(rowId)
        );
        const rowIds = merge?.rowIds ?? [rowId];
        const isSaved = (id: string) =>
            parseScheduleSheetRowSource(id) !== null &&
            !!loadedSheetRef.current?.rows.some((row) => row.id === id);
        const savedIds = rowIds.filter(isSaved);
        if (savedIds.length > 0) {
            if (saving) {
                showError("저장 중입니다. 잠시 후 다시 시도하세요.");
                throw new Error(COPY.saveFailed);
            }
            setSaving(true);
            try {
                await saveStatuses(savedIds.map((id) => ({ rowId: id, field, value })));
                showSuccess(`${SCHEDULE_STATUS_FIELD_LABEL[field]} 저장 완료`);
            } catch (err) {
                console.error(err);
                showError(err instanceof Error ? err.message : COPY.saveFailed);
                throw err;
            } finally {
                setSaving(false);
            }
        }
        // 아직 저장하지 않은 줄은 화면에만 적용하고, 일정표를 저장할 때 같이 저장한다
        if (savedIds.length < rowIds.length) updateCell(rowId, field, value);
    };

    /**
     * 이 화면을 열어 둔 사이 다른 사람이 출입신청 · 자재준비를 그 자리에서 고쳤으면 그 값을 가져온다.
     * 화면에서 직접 바꾼 칸은 화면 값을 그대로 둔다. (옛 값으로 새 일정표를 만들어 되돌려 놓지 않도록)
     */
    const withLatestStatuses = async (current: ScheduleRow[]): Promise<ScheduleRow[]> => {
        const loaded = loadedSheetRef.current;
        const versionId = loaded?.rows
            .map((row) => parseScheduleSheetRowSource(row.id)?.versionId)
            .find(Boolean);
        if (!loaded || !versionId) return current;
        const latest = await fetchScheduleRowStatuses(versionId);
        return current.map((row) => {
            const base = loaded.rows.find((item) => item.id === row.id);
            const position = parseScheduleSheetRowSource(row.id)?.position;
            const now = position == null ? undefined : latest.get(position);
            if (!base || !now) return row;
            const next = { ...row };
            for (const field of SCHEDULE_STATUS_FIELDS) {
                if (row[field].trim() === base[field].trim()) next[field] = now[field];
            }
            return next;
        });
    };

    /** acknowledgedAt = 경고 창에서 보고도 그대로 저장하기로 한 일정표의 저장 시각 */
    const handleSave = async (acknowledgedAt?: string) => {
        if (saving) return;
        setSaving(true);
        try {
            const loaded = loadedSheetRef.current;
            const statusChanges = loaded
                ? getStatusOnlyChanges(loaded, rows, cellMerges)
                : null;
            if (statusChanges && statusChanges.length > 0) {
                const { versionKey: savedKey } = await saveStatuses(statusChanges);
                showSuccess(`${savedKey} 상태 저장 완료`);
                return;
            }
            // 바뀐 것이 없으면 똑같은 일정표를 또 만들지 않는다 (지난 날짜 것을 오늘 일정표로 저장하는 건 그대로 둔다)
            if (statusChanges && loaded?.scheduleDate === getLocalScheduleDate()) {
                showError("변경된 내용이 없습니다.");
                return;
            }

            const knownSavedAt = acknowledgedAt ?? knownSavedAtRef.current;
            if (knownSavedAt) {
                const newer = await fetchScheduleVersionsSavedAfter(knownSavedAt);
                if (newer.length > 0) {
                    setNewerVersions(newer);
                    return;
                }
            }

            const rowsToSave = await withLatestStatuses(rows);
            const saved = await saveScheduleVersion({
                rows: rowsToSave,
                cellMerges,
            });
            showSuccess(COPY.saveSuccess(saved.versionKey, saved.rowCount));
            // 화면의 줄이 방금 저장한 판의 줄을 가리키게 한다.
            // (다음 저장의 출입신청 · 자재준비 비교와 변경 기록이 이 판을 기준으로 하도록)
            const remap = saved.savedRowIds;
            if (remap.size > 0) {
                const swap = (id: string) => remap.get(id) ?? id;
                const swapMerge = (merge: ScheduleFieldMerge) => ({
                    ...merge,
                    rowIds: merge.rowIds.map(swap),
                });
                const savedRows = rowsToSave
                    .filter((row) => remap.has(row.id))
                    .map((row) => ({ ...row, id: swap(row.id) }));
                loadedSheetRef.current = {
                    scheduleDate: saved.scheduleDate,
                    rows: savedRows,
                    cellMerges: cellMerges.map(swapMerge),
                };
                // 저장하는 사이 화면에서 더 고친 칸은 그대로 두고, 가져온 상태 값만 반영한다
                setRows((prev) =>
                    prev.map((row) => {
                        const before = rows.find((item) => item.id === row.id);
                        const after = rowsToSave.find((item) => item.id === row.id);
                        const next = { ...row, id: swap(row.id) };
                        if (before && after) {
                            for (const field of SCHEDULE_STATUS_FIELDS) {
                                if (row[field] === before[field]) next[field] = after[field];
                            }
                        }
                        return next;
                    })
                );
                setCellMerges((prev) => prev.map(swapMerge));
                setSelectedRowId((prev) => (prev ? swap(prev) : prev));
                setSelectedRowIds((prev) => prev.map(swap));
                setCalendarEditTarget((prev) =>
                    prev ? { ...prev, id: swap(prev.id) } : prev
                );
            }
            // 저장은 끝났으므로 여기서 실패해도 저장 실패로 알리지 않는다
            try {
                const [savedAt] = await Promise.all([
                    // 방금 내가 저장한 것이 다음 저장 때 경고로 뜨지 않게 한다
                    fetchScheduleSavedAt(saved.versionId),
                    refreshVersionKey(),
                ]);
                if (savedAt) knownSavedAtRef.current = savedAt;
            } catch (err) {
                console.error(err);
            }
        } catch (err) {
            console.error(err);
            showError(err instanceof Error ? err.message : COPY.saveFailed);
            try {
                await refreshVersionKey();
            } catch {
                /* ignore refresh error after save failure */
            }
        } finally {
            setSaving(false);
        }
    };

    const updateCell = (id: string, key: FieldKey, value: string) => {
        const merge = cellMergesRef.current.find(
            (item) => item.field === key && item.rowIds.includes(id)
        );
        const targetIds = new Set(merge?.rowIds ?? [id]);
        setRows((prev) =>
            prev.map((row) => {
                if (!targetIds.has(row.id)) return row;
                const next = { ...row, [key]: value };
                if (key === "period") delete next.periodFrom;
                return next;
            })
        );
    };

    const addScheduleFromCalendar = (values: ScheduleInsertValues) => {
        setRows((prev) => {
            const blank = prev.filter((row) => !rowHasInput(row));
            const filled = prev.filter(rowHasInput);
            const next: ScheduleRow = {
                ...createEmptyRow(),
                ...values,
            };
            const sorted = [...filled, next].sort((a, b) =>
                periodSortKey(a).localeCompare(periodSortKey(b))
            );
            return [...sorted, ...blank];
        });
        tableAreaRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const updateScheduleFromCalendar = (id: string, values: ScheduleInsertValues) => {
        setRows((prev) => {
            const updated = prev.map((row) =>
                row.id === id ? { ...row, ...values } : row
            );
            // 기간이 그대로면 줄 순서도 그대로 둔다 (상태만 바꿨는데 순서가 바뀌어 새 일정표가 되지 않도록)
            const before = prev.find((row) => row.id === id);
            if (before && before.period.trim() === (values.period ?? before.period).trim()) {
                return updated;
            }
            const blank = updated.filter((row) => !rowHasInput(row));
            const filled = updated.filter(rowHasInput);
            const sorted = [...filled].sort((a, b) =>
                periodSortKey(a).localeCompare(periodSortKey(b))
            );
            return [...sorted, ...blank];
        });
        setCalendarEditTarget(null);
        tableAreaRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const editRowInCalendar = (id: string) => {
        const row = rows.find((item) => item.id === id);
        if (!row) return;
        const { id: rowId, periodFrom, ...fields } = row;
        setCalendarEditTarget({
            id: rowId,
            ...fields,
            periodFrom: periodFrom ?? "",
        });
        closeRowMenu();
    };

    const focusScheduleCell = (rowIndex: number, fieldKey: FieldKey) => {
        const row = rows[rowIndex];
        if (!row || !tableAreaRef.current) return;
        const focusKey = `${row.id}__${fieldKey}`;
        const el = tableAreaRef.current.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            `[data-schedule-focus="${CSS.escape(focusKey)}"]`
        );
        if (!el) return;
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
    };

    const handleArrowNavigate = (
        rowIndex: number,
        fieldKey: FieldKey,
        direction: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"
    ) => {
        const fieldIndex = EDITABLE_FIELDS.indexOf(fieldKey);
        if (fieldIndex < 0) return;

        let nextRow = rowIndex;
        let nextFieldIndex = fieldIndex;

        if (direction === "ArrowUp") nextRow -= 1;
        else if (direction === "ArrowDown") nextRow += 1;
        else if (direction === "ArrowLeft") nextFieldIndex -= 1;
        else if (direction === "ArrowRight") nextFieldIndex += 1;

        if (nextFieldIndex < 0 || nextFieldIndex >= EDITABLE_FIELDS.length) return;
        if (nextRow < 0 || nextRow >= rows.length) return;

        focusScheduleCell(nextRow, EDITABLE_FIELDS[nextFieldIndex]!);
    };

    const addRow = () => {
        setRows((prev) => [...prev, createEmptyRow()]);
    };

    const closeRowMenu = () => {
        setSelectedRowId(null);
        setRowMenuAnchor(null);
    };

    const exitMultiSelectMode = () => {
        setMultiSelectMode(false);
        setSelectedRowIds([]);
    };

    const startMultiSelect = () => {
        closeRowMenu();
        setMultiSelectMode(true);
        setSelectedRowIds([]);
    };

    const toggleMultiSelectRow = (id: string) => {
        setSelectedRowIds((prev) =>
            prev.includes(id) ? prev.filter((rowId) => rowId !== id) : [...prev, id]
        );
    };

    const mergeSelectedRows = () => {
        if (selectedRowIds.length < 2) return;

        const indices = selectedRowIds
            .map((id) => rows.findIndex((row) => row.id === id))
            .filter((index) => index >= 0)
            .sort((a, b) => a - b);

        if (indices.length < 2) return;
        if (!areScheduleIndicesContiguous(indices)) {
            showError(COPY.mergeNeedContiguous);
            return;
        }

        const ids = indices.map((index) => rows[index]!.id);
        const selectedRows = indices.map((index) => rows[index]!);
        const added: ScheduleFieldMerge[] = [];

        for (const field of EDITABLE_FIELDS) {
            const firstValue = selectedRows[0]![field];
            if (selectedRows.every((row) => row[field] === firstValue)) {
                added.push({ field, rowIds: ids });
            }
        }

        if (added.length === 0) {
            showError(COPY.mergeNone);
            return;
        }

        const idSet = new Set(ids);
        setCellMerges((prev) => {
            const kept = pruneScheduleFieldMerges(prev, rows).filter(
                (merge) =>
                    !added.some(
                        (item) =>
                            item.field === merge.field &&
                            merge.rowIds.some((rowId) => idSet.has(rowId))
                    )
            );
            return [...kept, ...added];
        });
    };

    const unmergeSelectedRows = () => {
        if (selectedRowIds.length === 0) return;
        const idSet = new Set(selectedRowIds);
        setCellMerges((prev) =>
            pruneScheduleFieldMerges(prev, rows).filter(
                (merge) => !merge.rowIds.some((rowId) => idSet.has(rowId))
            )
        );
    };

    const deleteRow = (id: string) => {
        setRows((prev) => prev.filter((row) => row.id !== id));
        setSelectedRowId((prev) => (prev === id ? null : prev));
        setSelectedRowIds((prev) => prev.filter((rowId) => rowId !== id));
        setCellMerges((prev) =>
            prev
                .map((merge) => ({
                    ...merge,
                    rowIds: merge.rowIds.filter((rowId) => rowId !== id),
                }))
                .filter((merge) => merge.rowIds.length >= 2)
        );
        setRowMenuAnchor(null);
    };

    const moveRow = (id: string, direction: -1 | 1) => {
        setRows((prev) => {
            const index = prev.findIndex((row) => row.id === id);
            const nextIndex = index + direction;
            if (index < 0 || nextIndex < 0 || nextIndex >= prev.length) return prev;
            const next = [...prev];
            const [item] = next.splice(index, 1);
            next.splice(nextIndex, 0, item!);
            return next;
        });
        closeRowMenu();
    };

    const copyRow = (id: string) => {
        const row = rows.find((item) => item.id === id);
        if (!row) return;
        const { id: _id, ...fields } = row;
        setCopiedRow(fields);
        closeRowMenu();
    };

    const pasteRow = (id: string) => {
        if (!copiedRow) return;
        setRows((prev) =>
            prev.map((row) => (row.id === id ? { ...row, ...copiedRow } : row))
        );
        closeRowMenu();
    };

    useEffect(() => {
        if (!selectedRowId) return;

        const handlePointerDown = (e: PointerEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target) return;
            const inSelectedRow = target.closest(
                `[data-schedule-row-id="${CSS.escape(selectedRowId)}"]`
            );
            const inMenu = target.closest("[data-schedule-row-menu]");
            if (!inSelectedRow && !inMenu) {
                closeRowMenu();
            }
        };

        document.addEventListener("pointerdown", handlePointerDown);
        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, [selectedRowId]);

    useEffect(() => {
        if (!multiSelectMode) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                exitMultiSelectMode();
            }
        };

        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [multiSelectMode]);

    const handleImportLatest = async () => {
        if (importingLatest || saving || excelImporting) return;
        setImportingLatest(true);
        setSelectedRowId(null);
        setCellMerges([]);
        exitMultiSelectMode();
        try {
            const sheet = await fetchLatestScheduleSheet();
            if (!sheet || sheet.rows.length === 0) {
                showError(COPY.importLatestEmpty);
                return;
            }
            setRows(sheet.rows.map((row) => ({ ...row })));
            setCellMerges(sheet.cellMerges);
            knownSavedAtRef.current = sheet.createdAt;
            loadedSheetRef.current = {
                scheduleDate: sheet.scheduleDate,
                rows: sheet.rows,
                cellMerges: sheet.cellMerges,
            };
            showSuccess(COPY.importLatestSuccess(sheet.versionKey, sheet.rows.length));
        } catch (err) {
            showError(err instanceof Error ? err.message : COPY.importLatestFailed);
        } finally {
            setImportingLatest(false);
            setImportConfirmOpen(false);
        }
    };

    const handleExcelImportClick = () => {
        if (excelImporting) return;
        excelFileInputRef.current?.click();
    };

    const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;

        const startedAt = performance.now();
        // Force paint of skeleton before heavy Excel parse starts
        flushSync(() => {
            setExcelImporting(true);
            setSelectedRowId(null);
            setMultiSelectMode(false);
            setSelectedRowIds([]);
            setCellMerges([]);
        });
        await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });

        try {
            const parsed = await parseScheduleExcelFile(file);
            setRows(parsed);
            showSuccess(COPY.excelLoaded(parsed.length));
        } catch (err) {
            console.error(err);
            showError(err instanceof Error ? err.message : COPY.excelLoadFailed);
        } finally {
            const elapsed = performance.now() - startedAt;
            const minVisibleMs = 450;
            if (elapsed < minVisibleMs) {
                await new Promise((resolve) =>
                    setTimeout(resolve, minVisibleMs - elapsed)
                );
            }
            setExcelImporting(false);
        }
    };

    const selectedIndex = rows.findIndex((row) => row.id === selectedRowId);

    return (
        <div className="flex h-screen bg-gray-50 overflow-hidden">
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
                    title={COPY.pageTitle}
                    onMenuClick={() => setSidebarOpen(!sidebarOpen)}
                    showMenuOnDesktop
                    leftContent={
                        <button
                            type="button"
                            onClick={handleBackClick}
                            className="p-2 hover:bg-gray-100 rounded-lg text-gray-500 transition-colors"
                            title="목록으로 돌아가기"
                            aria-label="목록으로 돌아가기"
                        >
                            <IconArrowBack />
                        </button>
                    }
                    rightContent={
                        <div className="flex items-center gap-1.5 md:gap-2">
                            <button
                                type="button"
                                onClick={() => void handleSave()}
                                disabled={saving}
                                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50"
                                title={COPY.save}
                                aria-label={COPY.save}
                                aria-busy={saving}
                            >
                                {saving ? (
                                    <span className="text-sm font-bold">…</span>
                                ) : (
                                    <IconSave />
                                )}
                            </button>
                            <button
                                type="button"
                                onClick={() => setImportConfirmOpen(true)}
                                disabled={importingLatest || saving || excelImporting}
                                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50"
                                aria-busy={importingLatest}
                                aria-label={COPY.importLatest}
                                title={COPY.importLatest}
                            >
                                {importingLatest ? (
                                    <span className="text-sm font-bold">…</span>
                                ) : (
                                    <IconExportDocuments />
                                )}
                            </button>
                            <input
                                ref={excelFileInputRef}
                                type="file"
                                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                                className="hidden"
                                onChange={handleExcelFileChange}
                            />
                            <button
                                type="button"
                                onClick={handleExcelImportClick}
                                disabled={excelImporting}
                                className="h-12 min-w-[3rem] shrink-0 rounded-full border border-gray-200 bg-white px-2.5 text-xs font-bold tracking-tight text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50"
                                aria-busy={excelImporting}
                                aria-label={COPY.excelImport}
                                title={COPY.excelImport}
                            >
                                {excelImporting ? "..." : "EXL"}
                            </button>
                        </div>
                    }
                />

                <div className="flex-1 overflow-auto pt-4 pb-24">
                    <PageContainer className="pt-2 flex flex-col gap-4">
                        <div className="flex items-center justify-between gap-3">
                            <div className="text-sm md:text-base font-semibold tracking-tight text-gray-900">
                                {versionKey ?? "…"}
                            </div>
                            <div className="flex items-center gap-2">
                                {selectedRowIds.some((id) =>
                                    cellMerges.some((merge) => merge.rowIds.includes(id))
                                ) ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={unmergeSelectedRows}
                                        disabled={excelImporting}
                                    >
                                        {COPY.unmergeCells}
                                    </Button>
                                ) : null}
                                {selectedRowIds.length >= 2 ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={mergeSelectedRows}
                                        disabled={excelImporting}
                                    >
                                        {COPY.mergeCells}
                                    </Button>
                                ) : null}
                                {isMobile ? (
                                    <ScheduleExtraColumnsToggle
                                        open={revealExtraColumns}
                                        onToggle={() =>
                                            setRevealExtraColumns((prev) => !prev)
                                        }
                                    />
                                ) : null}
                                <Button
                                    type="button"
                                    variant={multiSelectMode ? "primary" : "outline"}
                                    size="sm"
                                    icon={<IconCheck className="h-4 w-4" />}
                                    aria-pressed={multiSelectMode}
                                    onClick={
                                        multiSelectMode ? exitMultiSelectMode : startMultiSelect
                                    }
                                    disabled={excelImporting}
                                >
                                    {COPY.selectRows}
                                </Button>
                            </div>
                        </div>
                        <div ref={tableAreaRef} className="relative w-full">
                            {excelImporting ? (
                                <ScheduleSheetSkeleton
                                    rowCount={Math.max(rows.length, 5)}
                                />
                            ) : (
                                <>
                            <ActionMenu
                                isOpen={
                                    !multiSelectMode &&
                                    selectedRowId != null &&
                                    rowMenuAnchor != null
                                }
                                anchorEl={rowMenuAnchor}
                                onClose={closeRowMenu}
                                placement="right"
                                width="w-48"
                                estimatedHeight={330}
                                showDelete={false}
                                showLogout={false}
                            >
                                <div data-schedule-row-menu="">
                                    <RowMenuButton
                                        icon={<IconArrowUp className="h-6 w-6" />}
                                        label={COPY.moveUp}
                                        disabled={selectedIndex <= 0}
                                        onClick={() => selectedRowId && moveRow(selectedRowId, -1)}
                                    />
                                    <RowMenuButton
                                        icon={<IconArrowDown className="h-6 w-6" />}
                                        label={COPY.moveDown}
                                        disabled={
                                            selectedIndex < 0 || selectedIndex >= rows.length - 1
                                        }
                                        onClick={() => selectedRowId && moveRow(selectedRowId, 1)}
                                    />
                                    <RowMenuButton
                                        icon={<IconCopy className="h-6 w-6" />}
                                        label={COPY.copyRow}
                                        onClick={() => selectedRowId && copyRow(selectedRowId)}
                                    />
                                    <RowMenuButton
                                        icon={<IconPaste className="h-6 w-6" />}
                                        label={COPY.pasteRow}
                                        disabled={!copiedRow}
                                        onClick={() => selectedRowId && pasteRow(selectedRowId)}
                                    />
                                    <RowMenuButton
                                        icon={<IconEdit className="h-6 w-6" />}
                                        label={COPY.editRow}
                                        onClick={() =>
                                            selectedRowId && editRowInCalendar(selectedRowId)
                                        }
                                    />
                                    <RowMenuButton
                                        icon={<IconTrash className="h-6 w-6" />}
                                        label={COPY.deleteRow}
                                        onClick={() => selectedRowId && deleteRow(selectedRowId)}
                                    />
                                </div>
                            </ActionMenu>
                            <div ref={tableMeasureRef} className="relative w-full">
                            <ScheduleTableZoom
                                revealExtraColumns={revealExtraColumns}
                                hasExtraColumns
                            >
                            <table
                                className="border-collapse table-fixed"
                                style={{
                                    width: scheduleTableWidth,
                                    minWidth: scheduleTableWidth,
                                }}
                            >
                                <colgroup>
                                    {scheduleColumns.map((col) => (
                                        <col key={col.key} style={{ width: col.width }} />
                                    ))}
                                </colgroup>
                                <thead>
                                    <tr>
                                        <th
                                            colSpan={scheduleColumns.length}
                                            className={`${CELL_BORDER} py-2.5 px-2 text-center text-[14px] md:text-[15px] font-bold text-gray-900`}
                                            style={{ backgroundColor: TITLE_BG }}
                                        >
                                            Confirmed service work
                                        </th>
                                    </tr>
                                    <tr>
                                        <th
                                            className={`${CELL_BORDER} py-2 px-1 text-center text-[11px] md:text-[12px] font-bold text-gray-900`}
                                            style={{ backgroundColor: LABEL_BG }}
                                        >
                                            No.
                                        </th>
                                        <th
                                            colSpan={2}
                                            className={`${CELL_BORDER} py-2 px-1 text-center text-[11px] md:text-[12px] font-bold text-gray-900`}
                                            style={{ backgroundColor: LABEL_BG }}
                                        >
                                            Customer
                                        </th>
                                        {scheduleColumns
                                            .filter(
                                                (col) =>
                                                    col.key !== "no" &&
                                                    col.key !== "customerCompany" &&
                                                    col.key !== "customerContact"
                                            )
                                            .map((col) => (
                                            <th
                                                key={col.key}
                                                className={`${CELL_BORDER} py-2 px-1 text-center text-[11px] md:text-[12px] font-bold whitespace-pre-line leading-tight ${
                                                    col.extra ? "text-white" : "text-gray-900"
                                                }`}
                                                style={{
                                                    backgroundColor: col.extra
                                                        ? SCHEDULE_STATUS_HEADER_BG
                                                        : LABEL_BG,
                                                }}
                                            >
                                                {col.label}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {(() => {
                                        const mergeLookup = buildScheduleMergeLookup(
                                            cellMerges,
                                            rows
                                        );
                                        return rows.map((row, index) => {
                                        const isMenuSelected =
                                            !multiSelectMode && selectedRowId === row.id;
                                        const isMultiSelected =
                                            multiSelectMode && selectedRowIds.includes(row.id);
                                        const selectedBg = isMultiSelected
                                            ? "bg-blue-50"
                                            : isMenuSelected
                                              ? "bg-gray-100"
                                              : multiSelectMode
                                                ? "bg-white group-hover:bg-blue-50"
                                                : "bg-white";
                                        const cellNav = (fieldKey: FieldKey) => ({
                                            focusKey: `${row.id}__${fieldKey}`,
                                            onArrowNavigate: (
                                                _e: React.KeyboardEvent<
                                                    HTMLInputElement | HTMLTextAreaElement
                                                >,
                                                direction:
                                                    | "ArrowUp"
                                                    | "ArrowDown"
                                                    | "ArrowLeft"
                                                    | "ArrowRight"
                                            ) => handleArrowNavigate(index, fieldKey, direction),
                                        });
                                        return (
                                        <tr
                                            key={row.id}
                                            data-schedule-row-id={row.id}
                                            className={`transition-colors ${
                                                multiSelectMode ? "group cursor-pointer" : ""
                                            }`}
                                            onClick={
                                                multiSelectMode
                                                    ? () => toggleMultiSelectRow(row.id)
                                                    : undefined
                                            }
                                        >
                                            <td
                                                className={`${CELL_BORDER} min-h-[72px] p-0 text-center align-middle text-[11px] md:text-[12px] text-gray-900 font-medium transition-colors cursor-pointer ${
                                                    isMultiSelected
                                                        ? "bg-blue-100 text-blue-800 group-hover:bg-blue-100"
                                                        : isMenuSelected
                                                          ? "bg-gray-100"
                                                          : multiSelectMode
                                                            ? "bg-white group-hover:bg-blue-50"
                                                            : "hover:bg-blue-50"
                                                }`}
                                                onClick={(event) => {
                                                    if (multiSelectMode) return;
                                                    if (isMenuSelected) {
                                                        closeRowMenu();
                                                        return;
                                                    }
                                                    setSelectedRowId(row.id);
                                                    setRowMenuAnchor(event.currentTarget);
                                                }}
                                            >
                                                <div className="flex min-h-[72px] w-full items-center justify-center gap-0.5 px-1">
                                                    {isMultiSelected ? (
                                                        <IconCheck className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                                                    ) : null}
                                                    <span>{index + 1}</span>
                                                </div>
                                            </td>
                                            {EDITABLE_FIELDS.map((field) => {
                                                const mergeInfo = mergeLookup.get(
                                                    `${row.id}__${field}`
                                                );
                                                if (mergeInfo === "skip") return null;
                                                const rowspan =
                                                    typeof mergeInfo === "object"
                                                        ? mergeInfo.rowspan
                                                        : undefined;
                                                return (
                                                    <td
                                                        key={field}
                                                        rowSpan={rowspan}
                                                        className={`${CELL_BORDER} min-h-[72px] p-0 transition-colors ${selectedBg} ${
                                                            isScheduleStatusField(field)
                                                                ? "align-top"
                                                                : "align-middle"
                                                        }`}
                                                    >
                                                        {isScheduleStatusField(field) ? (
                                                            <ScheduleStatusCell
                                                                field={field}
                                                                value={row[field]}
                                                                onStatusChange={(v) =>
                                                                    void submitStatus(
                                                                        row.id,
                                                                        field,
                                                                        v
                                                                    ).catch(() => {
                                                                        /* 안내는 submitStatus 가 띄운다 */
                                                                    })
                                                                }
                                                                historySource={parseScheduleSheetRowSource(
                                                                    row.id
                                                                )}
                                                                onEditDetail={() =>
                                                                    setDetailEditor({
                                                                        rowId: row.id,
                                                                        field,
                                                                    })
                                                                }
                                                                detailOpen={
                                                                    detailEditor?.rowId === row.id &&
                                                                    detailEditor.field === field
                                                                }
                                                                locked={multiSelectMode}
                                                            />
                                                        ) : (
                                                            <CellInput
                                                                value={row[field]}
                                                                onChange={(v) =>
                                                                    updateCell(row.id, field, v)
                                                                }
                                                                multiline
                                                                uppercaseLettersOnly={UPPERCASE_FIELDS.has(
                                                                    field
                                                                )}
                                                                locked={multiSelectMode}
                                                                {...cellNav(field)}
                                                            />
                                                        )}
                                                    </td>
                                                );
                                            })}
                                            <td
                                                className={`${CELL_BORDER} min-h-[72px] p-0 align-middle transition-colors ${selectedBg}`}
                                            >
                                                <ScheduleFormLinks
                                                    row={row}
                                                    locked={multiSelectMode}
                                                />
                                            </td>
                                        </tr>
                                        );
                                        });
                                    })()}
                                </tbody>
                            </table>
                            </ScheduleTableZoom>
                            {!isMobile ? (
                                <div className="pointer-events-none absolute right-2 top-[6px] z-10 md:right-3 md:top-[7px]">
                                    <div className="pointer-events-auto">
                                        <ScheduleExtraColumnsToggle
                                            open={revealExtraColumns}
                                            onToggle={() =>
                                                setRevealExtraColumns((prev) => !prev)
                                            }
                                        />
                                    </div>
                                </div>
                            ) : null}
                            </div>
                                </>
                            )}
                        </div>

                        <div className="flex justify-center pt-1">
                            <button
                                type="button"
                                onClick={addRow}
                                disabled={excelImporting}
                                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50"
                                aria-label={COPY.addRow}
                                title={COPY.addRow}
                            >
                                <IconPlus className="h-6 w-6" />
                            </button>
                        </div>
                        <ScheduleDashboardCalendar
                            onScheduleSave={addScheduleFromCalendar}
                            onScheduleUpdate={updateScheduleFromCalendar}
                            editTarget={calendarEditTarget}
                            onEditTargetClear={() => setCalendarEditTarget(null)}
                            schedules={rows.map((row) => ({
                                id: row.id,
                                period: row.period,
                                periodFrom: row.periodFrom,
                                teamMember: row.teamMember,
                                shipName: row.shipName,
                                entryApplication: row.entryApplication,
                            }))}
                        />
                    </PageContainer>
                </div>
            </div>

            {detailEditor && detailEditorRow ? (
                <ScheduleStatusDetailModal
                    key={`${detailEditor.rowId}-${detailEditor.field}`}
                    field={detailEditor.field}
                    value={detailEditorRow[detailEditor.field]}
                    rowLabel={detailEditorRow.shipName.trim()}
                    source={parseScheduleSheetRowSource(detailEditor.rowId)}
                    onSubmit={(value) =>
                        submitStatus(detailEditor.rowId, detailEditor.field, value)
                    }
                    onClose={() => setDetailEditor(null)}
                />
            ) : null}
            <ConfirmDialog
                isOpen={importConfirmOpen}
                onClose={() => {
                    if (importingLatest) return;
                    setImportConfirmOpen(false);
                }}
                onConfirm={() => void handleImportLatest()}
                title="일정표 불러오기"
                message="가장 최근 일정표를 불러오시겠습니까?"
                confirmText="불러오기"
                cancelText="새로 작성"
                isLoading={importingLatest}
            />
            <ConfirmDialog
                isOpen={newerVersions.length > 0}
                onClose={() => setNewerVersions([])}
                onConfirm={() => {
                    const acknowledgedAt = newerVersions[0]?.savedAt;
                    setNewerVersions([]);
                    void handleSave(acknowledgedAt);
                }}
                title="새로 저장된 일정표가 있습니다"
                message={[
                    "작성하는 동안 저장된 일정표입니다.",
                    "",
                    ...newerVersions.map(
                        (item) =>
                            `${item.versionKey} · ${item.savedByName?.trim() || "알 수 없음"} · ${formatStatusChangedAt(item.savedAt)}`
                    ),
                    "",
                    "그대로 저장하면 위 일정표에서 바뀐 내용은 최신 일정표에 들어가지 않습니다.",
                    "저장하시겠습니까?",
                ].join("\n")}
                confirmText="그대로 저장"
                cancelText="취소"
                confirmVariant="danger"
            />
            <ConfirmDialog
                isOpen={leaveConfirmOpen}
                onClose={handleLeaveConfirmClose}
                onConfirm={leaveToList}
                title="나가기"
                message="정말 뒤로가시겠습니까?"
                confirmText="나가기"
                cancelText="취소"
                confirmVariant="danger"
            />
        </div>
    );
}
