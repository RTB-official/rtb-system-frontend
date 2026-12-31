import {
    Fragment,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSidePanelHistory } from "../../hooks/useSidePanelHistory";

import {
    TRAVEL_OVERRIDE_EDITOR_ANIM_MS,
    TravelOverrideEditorAnimatedShell,
} from "./TravelOverrideEditorAnimatedShell";
import {
    TimesheetEntryEditorForm,
    type ManualBillableSplitHours,
} from "./TimesheetEntryEditorForm";
import BaseModal from "../ui/BaseModal";
import EntryDescriptionWithOtherLineBadges from "../common/EntryDescriptionWithOtherLineBadges";
import {
    getDatesMissingSkilledFitterRemark,
    SKILLED_FITTER_NAME_SET,
} from "../../constants/skilledFitter";
import { useStaffSortMeta } from "../../hooks/useStaffSortMeta";
import { sortPeopleByRoleAndJoinDate } from "../../utils/sortPeopleByRoleAndJoinDate";
import type { PersonSortMeta } from "../../utils/sortPeopleByRoleAndJoinDate";
import {
    buildConsecutiveWorkClusterIndices,
    distributeWorkManualToFourBuckets,
    getConsecutiveWorkClusterEntryIds,
    getRoundedBillableApplyYmd,
    getWorkEntryAutoBillableFourBuckets,
    getWorkEntryAutoBillableTotalHours,
    isManualRoundedBillableFourOrEight,
    roundHours as roundBillableHours,
    sumClusterWorkBillableHours,
    sumConsecutiveWorkClusterAutoBillableHours,
    type WorkEntryClusterable,
} from "../../utils/workEntryBillableHours";
import {
    buildAfterRoundedBillableFourBuckets,
    buildManpowerMoneyDetailRows,
    formatInvoiceManpowerKrw,
    getManpowerTierCountsForEntry,
    sumManpowerSkilledFitterFromRows,
} from "../../utils/invoiceManpowerEntryMoney";
import {
    getGangdongHomeLegHours,
    getGangdongViaHomeDirection,
    isGangdongHomeLeg,
    parseTravelRoutePlaces,
    personUsesSiteFixedHoursWithHomeBadge,
    resolveMoveEndpointBadge,
} from "../../utils/travelRouteParse";

interface TimesheetSourceEntryData {
    id: number;
    workLogId: number;
    dateFrom: string;
    timeFrom: string;
    dateTo: string;
    timeTo: string;
    descType: string;
    details: string;
    persons: string[];
    note?: string;
    moveFrom?: string;
    moveTo?: string;
    moveVia?: string;
    location?: string | null;
    lunchWorked?: boolean;
    clientDuplicated?: boolean;
    /** 자택 고정시간이 자정을 넘길 때 생긴 다음날 조각의 원본 엔트리 id */
    clientHomeTravelSpilloverOf?: number | null;
}

interface TimesheetDateGroupDetailSidePanelProps {
    isOpen: boolean;
    onClose: () => void;
    sectionTitle: string;
    /** When true, outside clicks do not close the panel (e.g. nested pickers). */
    disableOutsideClose?: boolean;
    fullGroupEntries: TimesheetSourceEntryData[];
    workLocationsByDate?: Record<string, Record<string, string[]>>;
    /** Dates (YYYY-MM-DD) treated as holidays for highlighting/rules. */
    holidayDateKeys?: ReadonlySet<string>;
    travelChargeOverrides: Record<
        string,
        {
            target: "home" | "lodging";
            updatedAt: number;
        }
    >;
    onTravelChargeOverrideChange: (
        entryId: number,
        person: string,
        target: "home" | "lodging"
    ) => void;
    onTravelChargeOverrideResetEntry: (entryId: number) => void;
    /** Move every person in one column to the opposite (single undo step). */
    onTravelChargeOverrideMoveAll?: (
        entryId: number,
        people: string[],
        target: "home" | "lodging"
    ) => void;
    /** Skilled fitter display names that must appear in remarks when required. */
    requiredSkilledFittersInRemarks: string[];
    personVesselHistoryByPerson: Record<
        string,
        Array<{
            date: string;
            vessels: string[];
        }>
    >;
    /** Invoice timesheet people list for editors/pickers. */
    invoiceTimesheetPeople?: string[];
    /** Original persons for an entry before local edits (if tracked). */
    getOriginalTimesheetEntryPersons?: (entryId: number) => string[];
    getTimesheetEntryEditBaseline?: (entryId: number) =>
        | {
              descType: string;
              dateFrom: string;
              dateTo: string;
              timeFrom: string;
              timeTo: string;
              manualBillableHours?: number;
          }
        | undefined;
    /** Replace one assigned person on an entry (work-log sync). */
    onReplaceTimesheetEntryPerson?: (args: {
        entryId: number;
        fromPerson: string;
        toPerson: string;
    }) => void;
    /**
     * Replace one name with another on entries whose `dateFrom === dateYmd` only.
     */
    onSwapPersonsForInvoiceDate?: (args: {
        dateYmd: string;
        fromPerson: string;
        toPerson: string;
    }) => void;
    onDuplicateTimesheetEntry?: (entryId: number) => void;
    onDeleteTimesheetEntry?: (entryId: number) => void;
    onUndo?: () => void;
    onRedo?: () => void;
    /** Reset the full date group to the saved/default snapshot (confirm in parent). */
    onFullGroupResetToDefault?: () => void;
    /** When true, disable full-group reset (parent-controlled). */
    resetToInitialDisabled?: boolean;
    undoDisabled?: boolean;
    redoDisabled?: boolean;
    /** Per-entry manual billable hours (e.g. 4h/8h rounded work claims). */
    manualBillableHoursByEntryId?: Record<number, number>;
    manualBillableSplitHoursByEntryId?: Record<number, ManualBillableSplitHours>;
    onUpdateTimesheetEntry?: (payload: {
        entryId: number;
        descType: string;
        dateFrom: string;
        dateTo: string;
        timeFrom: string;
        timeTo: string;
        details: string;
        persons: string[];
        manualBillableHours: number | null;
        manualBillableSplitHours?: ManualBillableSplitHours | null;
        additionalManualBillableHoursByEntryId?: Record<number, number | null>;
    }) => void;
    /** Revert a single entry to its initial snapshot. */
    onResetSingleTimesheetEntryToInitial?: (entryId: number) => void;
    /** Bump value to force-remount the inline entry editor for an entry id. */
    timesheetEntryEditorRemountTickById?: Record<number, number>;
    /** Soft-deleted entries to list under the table (restore actions). */
    deletedEntries?: TimesheetSourceEntryData[];
    onRestoreDeletedTimesheetEntry?: (entryId: number) => void;
    onRestoreAllDeletedTimesheetEntriesInScope?: (entryIds: number[]) => void;
    /** Panel calendar dates (YYYY-MM-DD) used to scope deleted/visible rows. */
    panelCalendarDates?: string[];
    /** Scroll "Actual DB Entries - Full Group" to the first row whose work day matches (YYYY-MM-DD). */
    scrollToFullGroupDate?: string;
    /** Bump so the same date can scroll again on repeated row clicks. */
    scrollToFullGroupNonce?: number;
    /**
     * 엔트리 단위: 해당 엔트리 비고에서 Skilled Fitter로 표시할 참여자(엔트리별 지정이 있으면 그 기준만 볼드).
     */
    isInvoiceEffectiveSkilledFitter?: (
        entryId: number,
        calendarDateYmd: string,
        personName: string
    ) => boolean;
    getEntryInvoiceSkilledFitterDesignation?: (entryId: number) => string | undefined;
    onSetEntryInvoiceSkilledFitter?: (
        entryId: number,
        person: string,
        enabled: boolean
    ) => void;
}

type TravelChargeOverrideTarget = "home" | "lodging";
type TravelBadgeDirection = "arrival" | "departure";
type TravelDescriptionBadgeData = {
    label: string;
    people: string[];
    target: TravelChargeOverrideTarget;
    direction: TravelBadgeDirection;
    isChanged: boolean;
};

type PersonVesselHistoryItem = {
    date: string;
    vessels: string[];
};

const GANGDONG_FACTORY = "\uAC15\uB3D9\uB3D9 \uACF5\uC7A5";

function scopeDeletedEntriesForInvoiceDateGroupPanel(
    deleted: NonNullable<TimesheetDateGroupDetailSidePanelProps["deletedEntries"]>,
    fullGroupEntries: TimesheetSourceEntryData[],
    panelCalendarDates: string[] | undefined
) {
    const datesFromRemaining = new Set(
        fullGroupEntries.flatMap((e) => [e.dateFrom, e.dateTo].filter(Boolean))
    );
    const cal = (panelCalendarDates ?? []).map((d) => d.trim()).filter(Boolean);
    return deleted.filter((e) => {
        if (e.clientDuplicated === true) {
            return false;
        }
        if (datesFromRemaining.has(e.dateFrom)) {
            return true;
        }
        if (cal.some((d) => e.dateFrom === d || e.dateTo === d)) {
            return true;
        }
        if (cal.length === 0 && datesFromRemaining.size === 0) {
            return true;
        }
        return false;
    });
}

/** Format YYYY-MM-DD to M/D for labels (e.g. 2/24). */
function formatYmdAsMdLabel(ymd: string): string | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
    if (!m) {
        return null;
    }
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!Number.isFinite(month) || !Number.isFinite(day)) {
        return null;
    }
    return `${month}/${day}`;
}

/** Diagonal stripe for rows flagged as client-duplicated. */
const DUPLICATED_ENTRY_ROW_STRIPE_IMAGE =
    "repeating-linear-gradient(135deg, transparent 0px, transparent 6px, rgba(15, 23, 42, 0.08) 6px, rgba(15, 23, 42, 0.08) 7px)";

const entryTouchesCalendarDay = (
    entry: TimesheetSourceEntryData,
    calendarYmd: string
) => {
    if (!calendarYmd) {
        return false;
    }
    if (!entry.dateFrom || !entry.dateTo) {
        return entry.dateFrom === calendarYmd;
    }
    return calendarYmd >= entry.dateFrom && calendarYmd <= entry.dateTo;
};

const toDateSafe = (date: string, time: string): Date => {
    const [hhStr, mmStr] = time.split(":");
    const hh = Number(hhStr);
    const mm = Number(mmStr ?? "0");

    if (hh === 24) {
        const nextDay = new Date(`${date}T00:00:00`);
        nextDay.setDate(nextDay.getDate() + 1);
        nextDay.setHours(0, mm, 0, 0);
        return nextDay;
    }

    return new Date(
        `${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`
    );
};

const getEntryStartTime = (
    entry: Pick<TimesheetSourceEntryData, "dateFrom" | "timeFrom">
): number | null => {
    if (!entry.dateFrom || !entry.timeFrom) {
        return null;
    }

    const time = toDateSafe(entry.dateFrom, entry.timeFrom).getTime();
    return Number.isNaN(time) ? null : time;
};

const getEntryEndTime = (
    entry: Pick<TimesheetSourceEntryData, "dateTo" | "timeTo">
): number | null => {
    if (!entry.dateTo || !entry.timeTo) {
        return null;
    }

    const time = toDateSafe(entry.dateTo, entry.timeTo).getTime();
    return Number.isNaN(time) ? null : time;
};

const getEntryTimeRange = (entry: TimesheetSourceEntryData) => {
    if (!entry.dateFrom || !entry.dateTo || !entry.timeFrom || !entry.timeTo) {
        return null;
    }

    const start = toDateSafe(entry.dateFrom, entry.timeFrom);
    const end = toDateSafe(entry.dateTo, entry.timeTo);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        return null;
    }

    return { start, end };
};

const getConcurrentEntryPersons = (
    entries: TimesheetSourceEntryData[],
    currentEntry: TimesheetSourceEntryData
) => {
    const blocked = new Set<string>();
    const currentRange = getEntryTimeRange(currentEntry);
    if (!currentRange) {
        return blocked;
    }

    entries.forEach((entry) => {
        if (entry.id === currentEntry.id) {
            return;
        }

        const range = getEntryTimeRange(entry);
        if (!range) {
            return;
        }

        const overlaps =
            currentRange.start < range.end && range.start < currentRange.end;
        if (!overlaps) {
            return;
        }

        (entry.persons ?? []).forEach((person) => {
            if (person) {
                blocked.add(person);
            }
        });
    });

    return blocked;
};

const getRemarkReplaceCandidates = ({
    invoiceTimesheetPeople,
    entryPersons,
    selectedRemarkPerson,
    originalEntryPersons,
    blockedPersons,
    staffSortMeta,
}: {
    invoiceTimesheetPeople: string[];
    entryPersons: string[];
    selectedRemarkPerson: string;
    originalEntryPersons: string[];
    blockedPersons?: ReadonlySet<string>;
    staffSortMeta: Map<string, PersonSortMeta>;
}) => {
    const selectedIndex = entryPersons.findIndex(
        (person) => person === selectedRemarkPerson
    );
    const originalPersonForSlot =
        selectedIndex >= 0 ? originalEntryPersons[selectedIndex] : null;
    const occupied = new Set(
        entryPersons.filter((person) => person !== selectedRemarkPerson)
    );
    const candidates = sortPeopleByRoleAndJoinDate(
        invoiceTimesheetPeople.filter(
            (person) =>
                person !== selectedRemarkPerson &&
                !occupied.has(person) &&
                !blockedPersons?.has(person)
        ),
        staffSortMeta
    );

    if (
        originalPersonForSlot &&
        originalPersonForSlot !== selectedRemarkPerson &&
        !occupied.has(originalPersonForSlot) &&
        !blockedPersons?.has(originalPersonForSlot)
    ) {
        return [
            originalPersonForSlot,
            ...candidates.filter((person) => person !== originalPersonForSlot),
        ];
    }

    return candidates;
};

const normalizeLocationName = (value: string | null | undefined): string => {
    if (!value) return "";

    const normalized = value.trim();
    if (!normalized) return "";

    if (normalized === "HHI") return "HD\uC911\uACF5\uC5C5(\uD574\uC591)";
    if (normalized === "HMD") return "HD\uBBF8\uD3EC";
    if (normalized === "HSHI") return "HD\uC0BC\uD638";

    return normalized;
};

const getFinalDestination = (entry: TimesheetSourceEntryData): string => {
    const moveTo = entry.moveTo?.trim();
    if (moveTo) {
        return moveTo;
    }

    const parsed = parseTravelRoutePlaces(entry.details ?? "");
    if (parsed) {
        return parsed.destination;
    }

    return (entry.details ?? "")
        .replace(/\s*\uC774\uB3D9\.?\s*$/, "")
        .trim();
};

const getTravelEntryOrigin = (entry: TimesheetSourceEntryData): string => {
    const moveFrom = entry.moveFrom?.trim();
    if (moveFrom) {
        return moveFrom;
    }

    const parsed = parseTravelRoutePlaces(entry.details ?? "");
    if (parsed) {
        return parsed.origin;
    }

    return (entry.details ?? "")
        .replace(/\s*\uC774\uB3D9\.?\s*$/, "")
        .trim();
};

const sortEntriesByStart = (entries: TimesheetSourceEntryData[]) =>
    [...entries].sort((a, b) => {
        const aStart = getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
        const bStart = getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
        return aStart - bStart;
    });

const shiftDateByDays = (dateString: string, days: number): string => {
    const date = new Date(`${dateString}T00:00:00`);
    date.setDate(date.getDate() + days);

    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");

    return `${yyyy}-${mm}-${dd}`;
};

function CloseIcon() {
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path
                d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41Z"
                fill="currentColor"
            />
        </svg>
    );
}

function UndoIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
                d="M9 7L4 12L9 17"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M20 12H5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function RedoIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
                d="M15 7L20 12L15 17"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M4 12H19"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function ResetIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
                d="M18.6 11.5A6.6 6.6 0 1 1 8.9 5.2"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M5.4 3.2H11V8.8"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function DescTypeBadge({
    value,
    emphasizeChangedText,
}: {
    value: string;
    /** When true, emphasize changed text (border) while keeping badge colors. */
    emphasizeChangedText?: boolean;
}) {
    const bgRing =
        value === "\uC774\uB3D9"
            ? "bg-lime-100 ring-lime-200"
            : value === "\uC791\uC5C5"
              ? "bg-sky-100 ring-sky-200"
              : value === "\uB300\uAE30"
                ? "bg-orange-100 ring-orange-200"
                : "bg-gray-100 ring-gray-200";
    const textColor = emphasizeChangedText
        ? "border-2 border-blue-500 text-blue-800"
        : value === "\uC774\uB3D9"
          ? "text-lime-800"
          : value === "\uC791\uC5C5"
            ? "text-sky-800"
            : value === "\uB300\uAE30"
              ? "text-orange-800"
              : "text-gray-800";

    return (
        <span
            className={`inline-flex items-center justify-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ring-1 ring-inset ${bgRing} ${textColor}`}
        >
            {value}
        </span>
    );
}

function normalizeMultilineCompare(s: string): string {
    return s
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join("\n");
}

function renderTravelBadgeLabelWithArrow(label: string, arrowClassName: string): ReactNode {
    const arrow = "\u2192";
    if (!label.includes(arrow)) {
        return label;
    }
    const parts = label.split(arrow);
    const nodes: ReactNode[] = [];
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part) {
            nodes.push(
                <span key={`t-${i}`} className="font-semibold">
                    {part}
                </span>
            );
        }
        if (i < parts.length - 1) {
            nodes.push(
                <span key={`a-${i}`} className={arrowClassName}>
                    {arrow}
                </span>
            );
        }
    }
    return nodes;
}

function getTravelBadgeLabel(
    direction: TravelBadgeDirection,
    target: TravelChargeOverrideTarget
) {
    if (direction === "departure") {
        return target === "home"
            ? "\uC790\uD0DD\u2192 "
            : "\uC219\uC18C\u2192 ";
    }

    return target === "home"
        ? "\u2192\uC790\uD0DD"
        : "\u2192\uC219\uC18C";
}

function TravelDescriptionBadge({
    label,
    onClick,
    isActive = false,
    emphasizeChangedText = false,
}: {
    label: string;
    onClick?: () => void;
    isActive?: boolean;
    emphasizeChangedText?: boolean;
}) {
    const isHome = label.includes("\uC790\uD0DD");
    const textClass = emphasizeChangedText
        ? "text-blue-800"
        : isHome
          ? "text-amber-700"
          : "text-sky-700";
    const styles = isHome
        ? `bg-amber-50 ring-amber-200 hover:bg-amber-100 ${textClass} ${
              emphasizeChangedText ? "border-2 border-blue-500" : ""
          }`
        : `bg-sky-50 ring-sky-200 hover:bg-sky-100 ${textClass} ${
              emphasizeChangedText ? "border-2 border-blue-500" : ""
          }`;
    const arrowClass = isHome
        ? `mx-px font-extrabold tabular-nums ${
              emphasizeChangedText ? "text-blue-800" : "text-orange-950"
          }`
        : `mx-px font-extrabold tabular-nums ${
              emphasizeChangedText ? "text-blue-800" : "text-blue-950"
          }`;
    const activeClass = isActive
        ? isHome
            ? "ring-amber-400 shadow-sm"
            : "ring-sky-400 shadow-sm"
        : "";

    return (
        <button
            type="button"
            onClick={onClick}
            data-travel-override-badge="true"
            className={`inline-flex items-center gap-0 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ring-1 ring-inset transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${styles} ${activeClass}`}
        >
            {renderTravelBadgeLabelWithArrow(label, arrowClass)}
        </button>
    );
}

export default function TimesheetDateGroupDetailSidePanel({
    isOpen,
    onClose,
    sectionTitle,
    disableOutsideClose = false,
    fullGroupEntries,
    workLocationsByDate,
    holidayDateKeys,
    travelChargeOverrides,
    onTravelChargeOverrideChange,
    onTravelChargeOverrideResetEntry,
    onTravelChargeOverrideMoveAll,
    requiredSkilledFittersInRemarks,
    personVesselHistoryByPerson,
    invoiceTimesheetPeople = [],
    getOriginalTimesheetEntryPersons,
    getTimesheetEntryEditBaseline,
    onReplaceTimesheetEntryPerson,
    onSwapPersonsForInvoiceDate,
    onDuplicateTimesheetEntry,
    onDeleteTimesheetEntry,
    onUndo,
    onRedo,
    onFullGroupResetToDefault,
    resetToInitialDisabled,
    undoDisabled = true,
    redoDisabled = true,
    manualBillableHoursByEntryId = {},
    manualBillableSplitHoursByEntryId = {},
    onUpdateTimesheetEntry,
    onResetSingleTimesheetEntryToInitial,
    timesheetEntryEditorRemountTickById = {},
    deletedEntries = [],
    onRestoreDeletedTimesheetEntry,
    onRestoreAllDeletedTimesheetEntriesInScope,
    panelCalendarDates = [],
    scrollToFullGroupDate,
    scrollToFullGroupNonce,
    isInvoiceEffectiveSkilledFitter,
    getEntryInvoiceSkilledFitterDesignation,
    onSetEntryInvoiceSkilledFitter,
}: TimesheetDateGroupDetailSidePanelProps) {
    useSidePanelHistory(isOpen, onClose);
    const staffSortMeta = useStaffSortMeta();
    const panelRef = useRef<HTMLElement | null>(null);
    const scrollBodyRef = useRef<HTMLDivElement | null>(null);
    const [expandedEditorKey, setExpandedEditorKey] = useState<string | null>(null);
    const [editorClosingKey, setEditorClosingKey] = useState<string | null>(null);
    const expandedEditorKeyRef = useRef<string | null>(null);
    expandedEditorKeyRef.current = expandedEditorKey;
    const closeEditorTimerRef = useRef<number | null>(null);

    const [expandedEntryEditKey, setExpandedEntryEditKey] = useState<string | null>(null);
    const [entryEditClosingKey, setEntryEditClosingKey] = useState<string | null>(null);
    const expandedEntryEditKeyRef = useRef<string | null>(null);
    expandedEntryEditKeyRef.current = expandedEntryEditKey;
    const closeEntryEditTimerRef = useRef<number | null>(null);

    const [expandedRemarkKey, setExpandedRemarkKey] = useState<string | null>(null);
    const [remarkClosingKey, setRemarkClosingKey] = useState<string | null>(null);
    const [remarkPersonReplacePickerKey, setRemarkPersonReplacePickerKey] = useState<
        string | null
    >(null);
    const [dbEntryContextMenu, setDbEntryContextMenu] = useState<{
        x: number;
        y: number;
        entryId: number;
    } | null>(null);
    const [roundedBillableConfirm, setRoundedBillableConfirm] = useState<{
        entryId: number;
        hours: 4 | 8;
    } | null>(null);
    const [datePersonnelEditModal, setDatePersonnelEditModal] = useState<{
        dateFromYmd: string;
        entryId: number;
    } | null>(null);
    const [personnelDateSwapPickLeft, setPersonnelDateSwapPickLeft] = useState<
        string | null
    >(null);
    const [personnelDateSwapPickRight, setPersonnelDateSwapPickRight] =
        useState<string | null>(null);

    const dateYmdForPersonnelModal = datePersonnelEditModal?.dateFromYmd ?? "";

    const existingPersonNamesOnDate = useMemo(() => {
        if (!dateYmdForPersonnelModal) {
            return [] as string[];
        }
        const seen = new Set<string>();
        const order: string[] = [];
        for (const e of fullGroupEntries) {
            if (e.dateFrom !== dateYmdForPersonnelModal) {
                continue;
            }
            for (const p of e.persons ?? []) {
                if (p && !seen.has(p)) {
                    seen.add(p);
                    order.push(p);
                }
            }
        }
        return sortPeopleByRoleAndJoinDate(order, staffSortMeta);
    }, [fullGroupEntries, dateYmdForPersonnelModal, staffSortMeta]);

    const replacementPersonNames = useMemo(() => {
        const onDate = new Set(existingPersonNamesOnDate);
        return sortPeopleByRoleAndJoinDate(
            invoiceTimesheetPeople.filter((p) => p && !onDate.has(p)),
            staffSortMeta
        );
    }, [invoiceTimesheetPeople, existingPersonNamesOnDate, staffSortMeta]);

    useEffect(() => {
        if (!datePersonnelEditModal) {
            setPersonnelDateSwapPickLeft(null);
            setPersonnelDateSwapPickRight(null);
        }
    }, [datePersonnelEditModal]);

    const roundedBillableMoneyPreview = useMemo(() => {
        if (!roundedBillableConfirm) {
            return null;
        }
        const entry = fullGroupEntries.find(
            (e) => e.id === roundedBillableConfirm.entryId
        );
        if (!entry || entry.descType !== "\uC791\uC5C5") {
            return null;
        }

        const isWeekendOrHolidayYmd = (ymd: string) => {
            const d = new Date(`${ymd}T12:00:00`);
            if (Number.isNaN(d.getTime())) {
                return false;
            }
            const day = d.getDay();
            const satSun = day === 0 || day === 6;
            return satSun || (holidayDateKeys?.has(ymd) ?? false);
        };

        // 올림 청구는 연속 작업 묶음 전체를 대체하므로 Before도 묶음 합으로 본다.
        const clusterIds = new Set(
            getConsecutiveWorkClusterEntryIds(
                fullGroupEntries as WorkEntryClusterable[],
                entry.id
            )
        );
        const beforeBuckets = {
            weekdayN: 0,
            weekdayA: 0,
            weekendN: 0,
            weekendA: 0,
        };
        let hasAnyBucket = false;
        for (const clusterEntry of fullGroupEntries) {
            if (!clusterIds.has(clusterEntry.id)) {
                continue;
            }
            const autoBuckets = getWorkEntryAutoBillableFourBuckets(
                clusterEntry,
                isWeekendOrHolidayYmd
            );
            if (!autoBuckets) {
                continue;
            }
            hasAnyBucket = true;
            const curManual = manualBillableHoursByEntryId[clusterEntry.id];
            const buckets =
                curManual !== undefined
                    ? distributeWorkManualToFourBuckets(
                          roundBillableHours(curManual),
                          autoBuckets
                      )
                    : autoBuckets;
            beforeBuckets.weekdayN += buckets.weekdayN;
            beforeBuckets.weekdayA += buckets.weekdayA;
            beforeBuckets.weekendN += buckets.weekendN;
            beforeBuckets.weekendA += buckets.weekendA;
        }
        if (!hasAnyBucket) {
            return null;
        }

        const applyYmd =
            getRoundedBillableApplyYmd(
                entry.dateFrom,
                entry.dateTo,
                isWeekendOrHolidayYmd
            ) ?? entry.dateFrom;
        const afterBuckets = buildAfterRoundedBillableFourBuckets(
            roundedBillableConfirm.hours,
            { isWeekendOrHoliday: isWeekendOrHolidayYmd(applyYmd) }
        );

        const tier = getManpowerTierCountsForEntry(
            (entry.persons ?? []).length
        );
        const beforeRows = buildManpowerMoneyDetailRows(beforeBuckets, tier);
        const afterRows = buildManpowerMoneyDetailRows(afterBuckets, tier);
        const beforeTotals = sumManpowerSkilledFitterFromRows(beforeRows);
        const afterTotals = sumManpowerSkilledFitterFromRows(afterRows);

        return {
            tier,
            beforeRows,
            afterRows,
            beforeTotals,
            afterTotals,
        };
    }, [
        roundedBillableConfirm,
        fullGroupEntries,
        holidayDateKeys,
        manualBillableHoursByEntryId,
    ]);

    const roundedBillableAdjacentWorkMessage = useMemo(() => {
        if (!roundedBillableConfirm) {
            return null;
        }
        const targetEntry = fullGroupEntries.find(
            (entry) => entry.id === roundedBillableConfirm.entryId
        );
        if (!targetEntry?.dateFrom) {
            return null;
        }

        const hasOtherWorkOn = (ymd: string) =>
            fullGroupEntries.some(
                (entry) =>
                    entry.id !== targetEntry.id &&
                    entry.descType === "작업" &&
                    entryTouchesCalendarDay(entry, ymd)
            );
        const hasPreviousWork = hasOtherWorkOn(
            shiftDateByDays(targetEntry.dateFrom, -1)
        );
        const hasNextWork = hasOtherWorkOn(
            shiftDateByDays(targetEntry.dateFrom, 1)
        );

        if (hasPreviousWork && hasNextWork) {
            return "경고 : 전날과 다음날 작업이 있습니다.";
        }
        if (hasPreviousWork) {
            return "경고 : 전날 작업이 있습니다.";
        }
        if (hasNextWork) {
            return "경고 : 다음날 작업이 있습니다.";
        }
        return null;
    }, [roundedBillableConfirm, fullGroupEntries]);

    const expandedRemarkKeyRef = useRef<string | null>(null);
    expandedRemarkKeyRef.current = expandedRemarkKey;
    const closeRemarkTimerRef = useRef<number | null>(null);
    /** 의도적으로 날짜 점프할 때만 스크롤. 엔트리 저장으로 fullGroupEntries가 바뀌어도 재실행하지 않음. */
    const lastScrolledToFullGroupNonceRef = useRef<number | undefined>(
        undefined
    );
    const scrollBodyScrollTopRef = useRef(0);

    useLayoutEffect(() => {
        if (!isOpen) {
            lastScrolledToFullGroupNonceRef.current = undefined;
            return;
        }
        if (
            !scrollToFullGroupDate ||
            scrollToFullGroupNonce == null ||
            lastScrolledToFullGroupNonceRef.current === scrollToFullGroupNonce
        ) {
            return;
        }
        const body = scrollBodyRef.current;
        if (!body) {
            return;
        }
        const run = () => {
            if (
                lastScrolledToFullGroupNonceRef.current ===
                scrollToFullGroupNonce
            ) {
                return;
            }
            const matchingEntries = fullGroupEntries.filter((e) =>
                entryTouchesCalendarDay(e, scrollToFullGroupDate)
            );
            if (matchingEntries.length === 0) {
                return;
            }
            const bodyRect = body.getBoundingClientRect();
            let blockTop = Infinity;
            let blockBottom = -Infinity;

            const accumulateEntryRowChain = (mainTr: HTMLElement) => {
                let el: Element | null = mainTr;
                while (el && el.tagName === "TR") {
                    const rect = el.getBoundingClientRect();
                    const top = body.scrollTop + (rect.top - bodyRect.top);
                    const bottom = top + rect.height;
                    blockTop = Math.min(blockTop, top);
                    blockBottom = Math.max(blockBottom, bottom);
                    const nextEl: Element | null = el.nextElementSibling;
                    if (
                        nextEl instanceof HTMLTableRowElement &&
                        !nextEl.hasAttribute("data-full-group-entry-id")
                    ) {
                        el = nextEl;
                    } else {
                        break;
                    }
                }
            };

            for (const entry of matchingEntries) {
                const mainTr = body.querySelector<HTMLElement>(
                    `[data-full-group-entry-id="${entry.id}"]`
                );
                if (mainTr) {
                    accumulateEntryRowChain(mainTr);
                }
            }

            if (!Number.isFinite(blockTop) || !Number.isFinite(blockBottom)) {
                return;
            }

            const blockCenter = (blockTop + blockBottom) / 2;
            const nextTop = blockCenter - body.clientHeight / 2;
            const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight);
            const clampedTop = Math.min(maxScroll, Math.max(0, nextTop));
            const prefersReducedMotion =
                typeof window !== "undefined" &&
                window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            lastScrolledToFullGroupNonceRef.current = scrollToFullGroupNonce;
            body.scrollTo({
                top: clampedTop,
                behavior: prefersReducedMotion ? "auto" : "smooth",
            });
            scrollBodyScrollTopRef.current = clampedTop;
        };
        requestAnimationFrame(() => {
            requestAnimationFrame(run);
        });
    }, [
        isOpen,
        scrollToFullGroupDate,
        scrollToFullGroupNonce,
        fullGroupEntries,
    ]);

    /** 엔트리 저장 등으로 목록이 다시 그려져도 스크롤 위치 유지 */
    useLayoutEffect(() => {
        if (!isOpen) {
            return;
        }
        const body = scrollBodyRef.current;
        if (!body) {
            return;
        }
        if (
            scrollToFullGroupNonce != null &&
            lastScrolledToFullGroupNonceRef.current !== scrollToFullGroupNonce
        ) {
            return;
        }
        const restoreTop = scrollBodyScrollTopRef.current;
        if (body.scrollTop !== restoreTop) {
            body.scrollTop = restoreTop;
        }
    }, [isOpen, fullGroupEntries, scrollToFullGroupNonce]);

    useEffect(() => {
        setRemarkPersonReplacePickerKey(null);
    }, [expandedRemarkKey]);

    const dismissRemarkEditorImmediate = useCallback(() => {
        setExpandedRemarkKey(null);
        setRemarkClosingKey(null);
        if (closeRemarkTimerRef.current != null) {
            window.clearTimeout(closeRemarkTimerRef.current);
            closeRemarkTimerRef.current = null;
        }
    }, []);

    const dismissTravelEditorImmediate = useCallback(() => {
        setExpandedEditorKey(null);
        setEditorClosingKey(null);
        if (closeEditorTimerRef.current != null) {
            window.clearTimeout(closeEditorTimerRef.current);
            closeEditorTimerRef.current = null;
        }
    }, []);

    const dismissEntryEditImmediate = useCallback(() => {
        setExpandedEntryEditKey(null);
        setEntryEditClosingKey(null);
        if (closeEntryEditTimerRef.current != null) {
            window.clearTimeout(closeEntryEditTimerRef.current);
            closeEntryEditTimerRef.current = null;
        }
    }, []);

    const ensureExpandedEditorVisible = useCallback((editorKey: string) => {
        const body = scrollBodyRef.current;
        if (!body) return;

        const escapedKey =
            typeof CSS !== "undefined" && typeof CSS.escape === "function"
                ? CSS.escape(editorKey)
                : editorKey.replace(/"/g, '\\"');
        const editorEl =
            body.querySelector<HTMLElement>(
                `[data-editor-key="${escapedKey}"] [data-entry-edit-editor="true"]`
            ) ??
            body.querySelector<HTMLElement>(
                `[data-editor-key="${escapedKey}"]`
            );
        if (!editorEl) return;

        const bodyRect = body.getBoundingClientRect();
        const editorRect = editorEl.getBoundingClientRect();
        const padding = 16;

        if (editorRect.bottom > bodyRect.bottom - padding) {
            body.scrollTop += editorRect.bottom - bodyRect.bottom + padding;
        } else if (editorRect.top < bodyRect.top + padding) {
            body.scrollTop -= bodyRect.top + padding - editorRect.top;
        }
        scrollBodyScrollTopRef.current = body.scrollTop;
    }, []);

    const closeRemarkEditor = useCallback(() => {
        const key = expandedRemarkKeyRef.current;
        if (key === null) return;
        setRemarkClosingKey(key);
        setExpandedRemarkKey(null);
        if (closeRemarkTimerRef.current != null) {
            window.clearTimeout(closeRemarkTimerRef.current);
        }
        closeRemarkTimerRef.current = window.setTimeout(() => {
            setRemarkClosingKey(null);
            closeRemarkTimerRef.current = null;
        }, TRAVEL_OVERRIDE_EDITOR_ANIM_MS);
    }, []);

    const openRemarkEditor = useCallback((key: string) => {
        dismissTravelEditorImmediate();
        dismissEntryEditImmediate();
        if (closeRemarkTimerRef.current != null) {
            window.clearTimeout(closeRemarkTimerRef.current);
            closeRemarkTimerRef.current = null;
        }
        setRemarkClosingKey(null);
        setExpandedRemarkKey(key);
    }, [dismissEntryEditImmediate, dismissTravelEditorImmediate]);

    const closeEditor = useCallback(() => {
        const key = expandedEditorKeyRef.current;
        if (key === null) return;
        setEditorClosingKey(key);
        setExpandedEditorKey(null);
        if (closeEditorTimerRef.current != null) {
            window.clearTimeout(closeEditorTimerRef.current);
        }
        closeEditorTimerRef.current = window.setTimeout(() => {
            setEditorClosingKey(null);
            closeEditorTimerRef.current = null;
        }, TRAVEL_OVERRIDE_EDITOR_ANIM_MS);
    }, []);

    const openEditor = useCallback((key: string) => {
        dismissRemarkEditorImmediate();
        dismissEntryEditImmediate();
        if (closeEditorTimerRef.current != null) {
            window.clearTimeout(closeEditorTimerRef.current);
            closeEditorTimerRef.current = null;
        }
        setEditorClosingKey(null);
        setExpandedEditorKey(key);
    }, [dismissEntryEditImmediate, dismissRemarkEditorImmediate]);

    const closeEntryEdit = useCallback(() => {
        const key = expandedEntryEditKeyRef.current;
        if (key === null) return;
        setEntryEditClosingKey(key);
        setExpandedEntryEditKey(null);
        if (closeEntryEditTimerRef.current != null) {
            window.clearTimeout(closeEntryEditTimerRef.current);
        }
        closeEntryEditTimerRef.current = window.setTimeout(() => {
            setEntryEditClosingKey(null);
            closeEntryEditTimerRef.current = null;
        }, TRAVEL_OVERRIDE_EDITOR_ANIM_MS);
    }, []);

    const openEntryEdit = useCallback(
        (key: string) => {
            dismissTravelEditorImmediate();
            dismissRemarkEditorImmediate();
            if (closeEntryEditTimerRef.current != null) {
                window.clearTimeout(closeEntryEditTimerRef.current);
                closeEntryEditTimerRef.current = null;
            }
            setEntryEditClosingKey(null);
            setExpandedEntryEditKey(key);
        },
        [dismissRemarkEditorImmediate, dismissTravelEditorImmediate]
    );

    const getTravelChargeOverrideKey = (entryId: number, person: string) =>
        `${entryId}:${person}`;

    useEffect(() => {
        if (!isOpen) {
            setExpandedEditorKey(null);
            setEditorClosingKey(null);
            if (closeEditorTimerRef.current != null) {
                window.clearTimeout(closeEditorTimerRef.current);
                closeEditorTimerRef.current = null;
            }
            dismissEntryEditImmediate();
            dismissRemarkEditorImmediate();
        }
    }, [dismissEntryEditImmediate, dismissRemarkEditorImmediate, isOpen]);

    useLayoutEffect(() => {
        if (!isOpen) return;

        const activeEditorKey =
            expandedRemarkKey ?? expandedEditorKey ?? expandedEntryEditKey;
        if (!activeEditorKey) return;

        let rafId = 0;
        const endAt = performance.now() + TRAVEL_OVERRIDE_EDITOR_ANIM_MS + 220;

        const syncScroll = () => {
            ensureExpandedEditorVisible(activeEditorKey);
            if (performance.now() < endAt) {
                rafId = requestAnimationFrame(syncScroll);
            }
        };

        rafId = requestAnimationFrame(syncScroll);
        return () => cancelAnimationFrame(rafId);
    }, [
        ensureExpandedEditorVisible,
        expandedEditorKey,
        expandedEntryEditKey,
        expandedRemarkKey,
        isOpen,
    ]);

    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                if (expandedEntryEditKey) {
                    closeEntryEdit();
                    return;
                }
                if (expandedEditorKey) {
                    closeEditor();
                    return;
                }
                if (expandedRemarkKey) {
                    closeRemarkEditor();
                    return;
                }
                onClose();
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [
        closeEditor,
        closeEntryEdit,
        closeRemarkEditor,
        expandedEditorKey,
        expandedEntryEditKey,
        expandedRemarkKey,
        isOpen,
        onClose,
    ]);

    useEffect(() => {
        if (!isOpen) return;

        const handlePointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;

            if (panelRef.current?.contains(target)) {
                if (
                    expandedRemarkKey &&
                    !target.closest('[data-remark-editor="true"]') &&
                    !target.closest('[data-remark-person="true"]')
                ) {
                    closeRemarkEditor();
                }
                if (
                    expandedEditorKey &&
                    !target.closest('[data-travel-override-editor="true"]') &&
                    !target.closest('[data-travel-override-badge="true"]')
                ) {
                    closeEditor();
                }
                if (
                    expandedEntryEditKey &&
                    !target.closest('[data-entry-edit-editor="true"]')
                ) {
                    closeEntryEdit();
                }
                return;
            }

            if (target.closest('[data-timesheet-date-group-badge="true"]')) {
                return;
            }

            if (target.closest("[data-base-modal='true']")) {
                return;
            }

            if (target.closest('[data-app-toast="true"]')) {
                return;
            }

            if (disableOutsideClose) {
                return;
            }

            dismissEntryEditImmediate();
            dismissRemarkEditorImmediate();
            setExpandedEditorKey(null);
            setEditorClosingKey(null);
            if (closeEditorTimerRef.current != null) {
                window.clearTimeout(closeEditorTimerRef.current);
                closeEditorTimerRef.current = null;
            }
            onClose();
        };

        document.addEventListener("mousedown", handlePointerDown);
        return () => document.removeEventListener("mousedown", handlePointerDown);
    }, [
        closeEditor,
        closeEntryEdit,
        closeRemarkEditor,
        disableOutsideClose,
        dismissEntryEditImmediate,
        dismissRemarkEditorImmediate,
        expandedEditorKey,
        expandedEntryEditKey,
        expandedRemarkKey,
        isOpen,
        onClose,
    ]);

    const getWeekdayLabel = (dateText: string) => {
        const weekdays = [
            "\uC77C",
            "\uC6D4",
            "\uD654",
            "\uC218",
            "\uBAA9",
            "\uAE08",
            "\uD1A0",
        ];
        const date = new Date(`${dateText}T00:00:00`);
        return Number.isNaN(date.getTime()) ? "-" : weekdays[date.getDay()];
    };

    const isChargeHighlightDate = (dateText: string) => {
        const date = new Date(`${dateText}T00:00:00`);
        if (Number.isNaN(date.getTime())) {
            return false;
        }

        const day = date.getDay();
        if (day === 0 || day === 6) {
            return true;
        }

        return holidayDateKeys?.has(dateText) ?? false;
    };

    const getDurationHours = (
        startDate: string,
        startTime: string,
        endDate: string,
        endTime: string
    ) => {
        if (!startDate || !endDate || !startTime || !endTime) {
            return null;
        }

        const start = toDateSafe(startDate, startTime);
        const end = toDateSafe(endDate, endTime);

        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
            return null;
        }

        return Math.round(((end.getTime() - start.getTime()) / (1000 * 60 * 60)) * 10) / 10;
    };

    const formatHoursLabel = (value: number) => {
        return Number.isInteger(value) ? String(value) : String(value);
    };

    const getDurationLabel = (
        startDate: string,
        startTime: string,
        endDate: string,
        endTime: string
    ) => {
        const durationHours = getDurationHours(startDate, startTime, endDate, endTime);
        return durationHours === null ? "" : formatHoursLabel(durationHours);
    };

    const getOverlapMinutes = (
        rangeStart: Date,
        rangeEnd: Date,
        targetStart: Date,
        targetEnd: Date
    ) => {
        const overlapStart = new Date(
            Math.max(rangeStart.getTime(), targetStart.getTime())
        );
        const overlapEnd = new Date(
            Math.min(rangeEnd.getTime(), targetEnd.getTime())
        );

        if (overlapEnd <= overlapStart) {
            return 0;
        }

        return Math.floor((overlapEnd.getTime() - overlapStart.getTime()) / 60000);
    };

    const getWorkingChargeLabel = (entry: TimesheetSourceEntryData) => {
        if (!entry.dateFrom || !entry.dateTo || !entry.timeFrom || !entry.timeTo) {
            return "-";
        }

        const start = toDateSafe(entry.dateFrom, entry.timeFrom);
        const end = toDateSafe(entry.dateTo, entry.timeTo);

        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
            return "-";
        }

        const totalMinutes = Math.floor((end.getTime() - start.getTime()) / 60000);
        const normalStart = new Date(`${entry.dateFrom}T08:00:00`);
        const normalEnd = new Date(`${entry.dateFrom}T17:00:00`);
        const lunchStart = new Date(`${entry.dateFrom}T12:00:00`);
        const lunchEnd = new Date(`${entry.dateFrom}T13:00:00`);

        const rawNormalMinutes = getOverlapMinutes(
            start,
            end,
            normalStart,
            normalEnd
        );
        let normalMinutes = rawNormalMinutes;

        const shouldDeductLunch =
            entry.descType === "\uB300\uAE30" ||
            (entry.descType === "\uC791\uC5C5" && !entry.lunchWorked);

        if (shouldDeductLunch) {
            normalMinutes -= getOverlapMinutes(start, end, lunchStart, lunchEnd);
        }

        normalMinutes = Math.max(0, normalMinutes);
        const afterMinutes = Math.max(0, totalMinutes - rawNormalMinutes);

        if (entry.descType === "\uB300\uAE30") {
            const waitingMinutes = normalMinutes + afterMinutes;
            return waitingMinutes > 0
                ? `W=${formatHoursLabel(waitingMinutes / 60)}`
                : "-";
        }

        const labels = [
            normalMinutes > 0 ? `N=${formatHoursLabel(normalMinutes / 60)}` : "",
            afterMinutes > 0 ? `A=${formatHoursLabel(afterMinutes / 60)}` : "",
        ].filter(Boolean);

        return labels.length > 0 ? labels.join("\n") : "-";
    };

    const getHomeTravelHours = (location?: string | null) => {
        const primaryLocation = location?.split(",")[0].trim() ?? "";

        if (
            primaryLocation === "HD\uC911\uACF5\uC5C5(\uD574\uC591)" ||
            primaryLocation === "HD\uBBF8\uD3EC" ||
            primaryLocation === "HHI" ||
            primaryLocation === "HMD"
        ) {
            return 2;
        }

        if (primaryLocation === "HD\uC0BC\uD638" || primaryLocation === "HSHI") {
            return 4;
        }

        if (["PNC", "PNIT", "HPNT", "BNCT", "HJNC"].includes(primaryLocation)) {
            return 1;
        }

        return null;
    };

    type PersonBlock = {
        anchorEntries: TimesheetSourceEntryData[];
        beforeTravelEntries: TimesheetSourceEntryData[];
        afterTravelEntries: TimesheetSourceEntryData[];
    };

    const roundHours = (value: number) => Math.round(value * 10) / 10;

    const getWorkChargeBracketBadgeLabel = (
        entry: TimesheetSourceEntryData,
        allEntries: TimesheetSourceEntryData[],
        entryIndex: number,
        opts?: { manualBillableHours?: number }
    ): "4\u25BC" | "8\u25BC" | null => {
        if (entry.descType !== "\uC791\uC5C5") {
            return null;
        }
        const cluster = buildConsecutiveWorkClusterIndices(
            allEntries as WorkEntryClusterable[],
            entryIndex
        );
        const hours = sumClusterWorkBillableHours(cluster, (i) => {
            const e = allEntries[i];
            if (e.descType !== "\uC791\uC5C5") {
                return null;
            }
            let manual: number | undefined;
            if (
                opts &&
                Object.prototype.hasOwnProperty.call(opts, "manualBillableHours") &&
                i === entryIndex
            ) {
                manual = opts.manualBillableHours;
            } else {
                manual = manualBillableHoursByEntryId[e.id];
            }
            if (manual !== undefined) {
                return roundHours(manual);
            }
            return getWorkEntryAutoBillableTotalHours(e);
        });
        if (hours === null || hours <= 0) {
            return null;
        }
        if (hours < 4) {
            return "4\u25BC";
        }
        if (hours >= 5 && hours < 8) {
            return "8\u25BC";
        }
        return null;
    };

    type WorkChargeBadgeDisplay =
        | { source: "manual"; label: "4h \uCCAD\uAD6C" | "8h \uCCAD\uAD6C" }
        | { source: "auto"; label: "4\u25BC" | "8\u25BC" };

    /** \uD0C0\uC784\uC2DC\uD2B8 \uADF8\uB9AC\uB4DC\uC640 \uB3D9\uC77C: \uC62C\uB9BC \uCCAD\uAD6C\uB294 \uD30C\uB791, \uC790\uB3D9 \uAD6C\uAC04\uC740 \uC8FC\uD669 */
    const getWorkChargeBadgeDisplay = (
        entry: TimesheetSourceEntryData,
        allEntries: TimesheetSourceEntryData[],
        entryIndex: number,
        opts?: { manualBillableHours?: number }
    ): WorkChargeBadgeDisplay | null => {
        if (entry.descType !== "\uC791\uC5C5") {
            return null;
        }
        let manualForSelf: number | undefined;
        if (
            opts &&
            Object.prototype.hasOwnProperty.call(opts, "manualBillableHours")
        ) {
            manualForSelf = opts.manualBillableHours;
        } else {
            manualForSelf = manualBillableHoursByEntryId[entry.id];
        }
        if (isManualRoundedBillableFourOrEight(manualForSelf)) {
            return {
                source: "manual",
                label:
                    roundHours(manualForSelf!) === 4
                        ? "4h \uCCAD\uAD6C"
                        : "8h \uCCAD\uAD6C",
            };
        }
        const cluster = buildConsecutiveWorkClusterIndices(
            allEntries as WorkEntryClusterable[],
            entryIndex
        );
        const hours = sumClusterWorkBillableHours(cluster, (i) => {
            const e = allEntries[i];
            if (e.descType !== "\uC791\uC5C5") {
                return null;
            }
            let manual: number | undefined;
            if (
                opts &&
                Object.prototype.hasOwnProperty.call(opts, "manualBillableHours") &&
                i === entryIndex
            ) {
                manual = opts.manualBillableHours;
            } else {
                manual = manualBillableHoursByEntryId[e.id];
            }
            if (manual !== undefined) {
                return roundHours(manual);
            }
            return getWorkEntryAutoBillableTotalHours(e);
        });
        if (hours === null || hours <= 0) {
            return null;
        }
        if (hours < 4) {
            return { source: "auto", label: "4\u25BC" };
        }
        if (hours >= 5 && hours < 8) {
            return { source: "auto", label: "8\u25BC" };
        }
        return null;
    };

    const hasHomeInTravel = (entry: TimesheetSourceEntryData): boolean => {
        const details = entry.details ?? "";
        return (
            details.includes("\uC790\uD0DD") ||
            entry.moveFrom === "\uC790\uD0DD" ||
            entry.moveTo === "\uC790\uD0DD"
        );
    };

    const calculateRawTravelHours = (entry: TimesheetSourceEntryData): number => {
        if (
            entry.descType !== "\uC774\uB3D9" ||
            !entry.dateFrom ||
            !entry.dateTo ||
            !entry.timeFrom ||
            !entry.timeTo
        ) {
            return 0;
        }

        const start = toDateSafe(entry.dateFrom, entry.timeFrom);
        const end = toDateSafe(entry.dateTo, entry.timeTo);

        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
            return 0;
        }

        return Math.floor((end.getTime() - start.getTime()) / 60000) / 60;
    };

    const isGangdongHomeTravel = (entry: TimesheetSourceEntryData): boolean =>
        entry.descType === "\uC774\uB3D9" &&
        (isGangdongHomeLeg(entry) || getGangdongViaHomeDirection(entry) !== null);

    /**
     * 자택↔강동동 공장 이동은 청구하지 않는다.
     * 단독 엔트리면 0시간, 강동동 공장 경유 엔트리면 자택 쪽 1시간을 뺀다.
     * 자정에서 잘린 경유 이동은 자택 쪽 조각부터 1시간을 한 번만 뺀다.
     */
    const getGangdongBillableHoursByEntryId = (
        journey: TimesheetSourceEntryData[],
        person?: string
    ): Map<number, number> => {
        const hoursByEntryId = new Map<number, number>();
        const viaDirection = getGangdongViaHomeDirection(journey[0]);
        const fillOrder =
            viaDirection === "arrival" ? [...journey].reverse() : journey;
        let remainingDeduction = viaDirection ? getGangdongHomeLegHours(person) : 0;

        fillOrder.forEach((item) => {
            if (isGangdongHomeLeg(item)) {
                hoursByEntryId.set(item.id, 0);
                return;
            }
            const rawHours = calculateRawTravelHours(item);
            const deduction = Math.min(rawHours, remainingDeduction);
            remainingDeduction -= deduction;
            hoursByEntryId.set(item.id, roundHours(rawHours - deduction));
        });

        return hoursByEntryId;
    };

    /**
     * 자정에서 나뉜 같은 경유 이동 조각(다른 날짜 포함)을 앞뒤로 이어 붙인다.
     * 자택 쪽 시간은 이어 붙인 이동 전체에서 한 번만 빼야 한다.
     */
    const getGangdongViaJourneyForEntry = (
        entry: TimesheetSourceEntryData,
        person?: string
    ): TimesheetSourceEntryData[] => {
        const journeyKey = getTravelJourneyKey(entry);
        const sharesPerson = (candidate: TimesheetSourceEntryData) =>
            person
                ? (candidate.persons ?? []).includes(person)
                : (candidate.persons ?? []).some((name) =>
                      (entry.persons ?? []).includes(name)
                  );
        const candidates = fullGroupEntries.filter(
            (candidate) =>
                candidate.id !== entry.id &&
                candidate.descType === entry.descType &&
                (candidate.moveVia ?? "") === (entry.moveVia ?? "") &&
                getTravelJourneyKey(candidate) === journeyKey &&
                sharesPerson(candidate)
        );
        const sorted = sortEntriesByStart([entry, ...candidates]);
        const index = sorted.findIndex((candidate) => candidate.id === entry.id);
        const isContiguous = (
            previous: TimesheetSourceEntryData,
            next: TimesheetSourceEntryData
        ) => {
            const previousEnd = getEntryEndTime(previous);
            return previousEnd !== null && previousEnd === getEntryStartTime(next);
        };
        let first = index;
        let last = index;
        while (first > 0 && isContiguous(sorted[first - 1], sorted[first])) {
            first -= 1;
        }
        while (last < sorted.length - 1 && isContiguous(sorted[last], sorted[last + 1])) {
            last += 1;
        }
        return sorted.slice(first, last + 1);
    };

    const calculateBillableTravelHours = (
        entry: TimesheetSourceEntryData,
        person?: string
    ): number => {
        if (!isGangdongHomeTravel(entry)) {
            return calculateRawTravelHours(entry);
        }
        const journey = isGangdongHomeLeg(entry)
            ? [entry]
            : getGangdongViaJourneyForEntry(entry, person);
        return getGangdongBillableHoursByEntryId(journey, person).get(entry.id) ?? 0;
    };

    const getPrimaryLocation = (location?: string | null) =>
        normalizeLocationName(location?.split(",")[0].trim() ?? "");

    const inferWorkPlaceFromTravelSegments = (
        beforeTravelEntries: TimesheetSourceEntryData[],
        afterTravelEntries: TimesheetSourceEntryData[]
    ) => {
        const lastBeforeTravelEntry =
            beforeTravelEntries[beforeTravelEntries.length - 1];
        const leadingDestination = lastBeforeTravelEntry
            ? normalizeLocationName(getFinalDestination(lastBeforeTravelEntry))
            : "";

        if (leadingDestination && leadingDestination !== "\uC790\uD0DD") {
            return leadingDestination;
        }

        const firstAfterTravelEntry = afterTravelEntries[0];
        const trailingOrigin = firstAfterTravelEntry
            ? normalizeLocationName(getTravelEntryOrigin(firstAfterTravelEntry))
            : "";

        if (trailingOrigin && trailingOrigin !== "\uC790\uD0DD") {
            return trailingOrigin;
        }

        return "";
    };

    const doesWorkContextMatchBlockLocation = (
        person: string,
        beforeTravelEntries: TimesheetSourceEntryData[],
        afterTravelEntries: TimesheetSourceEntryData[],
        workLocations: Record<string, string[]>
    ) => {
        const blockWorkPlace = inferWorkPlaceFromTravelSegments(
            beforeTravelEntries,
            afterTravelEntries
        );
        if (!blockWorkPlace) {
            return false;
        }

        return (workLocations[person] ?? []).includes(blockWorkPlace);
    };

    const isDestinationWorkPlace = (entry: TimesheetSourceEntryData): boolean => {
        const destination = normalizeLocationName(getFinalDestination(entry));
        const workPlace = getPrimaryLocation(entry.location);

        if (!destination || !workPlace) {
            return false;
        }

        return destination === workPlace;
    };

    /**
     * 출장지별 고정 이동시간이 걸리는 구간인지 판단한다.
     * 자택과 출장지를 직접 잇는 이동만 해당하고, 자택→태성재처럼 출장지가 아닌
     * 곳으로 가는 이동은 실제 이동시간을 그대로 청구한다.
     */
    const isHomeWorkSiteCommute = (
        entry: TimesheetSourceEntryData
    ): boolean => {
        if (isGangdongHomeTravel(entry)) {
            return false;
        }
        const workPlace = getPrimaryLocation(entry.location);
        if (!workPlace) {
            return false;
        }

        const origin = normalizeLocationName(getTravelEntryOrigin(entry));
        const destination = normalizeLocationName(getFinalDestination(entry));
        // "자택및숙소"처럼 붙어 적히는 경우가 있어 포함 여부로 본다.
        const isHome = (place: string) => place.includes("자택");

        return (
            (isHome(origin) && destination === workPlace) ||
            (origin === workPlace && isHome(destination))
        );
    };

    const personHasHomeTravelOverride = (
        entry: TimesheetSourceEntryData,
        person: string
    ): boolean => {
        if (
            travelChargeOverrides[getTravelChargeOverrideKey(entry.id, person)]
                ?.target === "home"
        ) {
            return true;
        }
        const parentId = entry.clientHomeTravelSpilloverOf;
        if (parentId == null) {
            return false;
        }
        return (
            travelChargeOverrides[getTravelChargeOverrideKey(parentId, person)]
                ?.target === "home"
        );
    };

    /** 출발지·도착지가 같으면 같은 이동으로 본다(자정에서 잘린 구간 판별용). */
    const getTravelJourneyKey = (entry: TimesheetSourceEntryData): string => {
        const origin = normalizeLocationName(getTravelEntryOrigin(entry));
        let destination = normalizeLocationName(getFinalDestination(entry));
        /**
         * 숙소 행에서 일부/전원이 자택 배지이거나 spillover면 여정 키를 자택으로
         * 맞춰 23:00~24:00 + 00:00~01:00이 한 여정으로 배분되게 한다.
         */
        const treatAsHome =
            entry.clientHomeTravelSpilloverOf != null ||
            (entry.persons ?? []).some((person) =>
                personHasHomeTravelOverride(entry, person)
            );
        if (treatAsHome && !destination.includes("\uC790\uD0DD")) {
            destination = "\uC790\uD0DD";
        }
        return [origin, destination].join("\u2192");
    };

    /**
     * 자정에서 잘린 같은 구간(23:00~24:00 + 00:00~01:00)을 한 번의 이동으로 묶는다.
     * 묶지 않으면 조각마다 출장지별 고정시간이 통째로 붙어 중복 청구된다.
     */
    const groupTravelEntriesByJourney = (
        entries: TimesheetSourceEntryData[]
    ): TimesheetSourceEntryData[][] => {
        const sortedEntries = sortEntriesByStart(entries);
        const journeys: TimesheetSourceEntryData[][] = [];

        sortedEntries.forEach((entry) => {
            const currentJourney = journeys[journeys.length - 1];
            const previousEntry = currentJourney?.[currentJourney.length - 1];
            const previousEnd = previousEntry
                ? getEntryEndTime(previousEntry)
                : null;
            const currentStart = getEntryStartTime(entry);

            if (
                currentJourney &&
                previousEntry &&
                previousEnd !== null &&
                currentStart !== null &&
                previousEnd === currentStart &&
                getTravelJourneyKey(previousEntry) === getTravelJourneyKey(entry)
            ) {
                currentJourney.push(entry);
                return;
            }

            journeys.push([entry]);
        });

        return journeys;
    };

    /**
     * 이동 체인의 청구시간을 구간(journey)별로 계산해 각 엔트리에 나눠 담는다.
     * 자택 ↔ 출장지 구간은 출장지별 고정시간, 그 외 구간은 실제 이동시간을 쓴다.
     */
    const getFixedTravelHoursByEntryId = (
        entries: TimesheetSourceEntryData[],
        person?: string
    ): Map<number, number> => {
        const allocationByEntryId = new Map<number, number>();

        groupTravelEntriesByJourney(entries).forEach((journey) => {
            const fixedHours = getHomeTravelHours(journey[0].location) ?? 0;
            const journeyHasHomeBadge =
                journey.some((item) => hasHomeInTravel(item)) ||
                (person != null &&
                    journey.some(
                        (item) =>
                            travelChargeOverrides[
                                getTravelChargeOverrideKey(item.id, person)
                            ]?.target === "home"
                    ));
            const useSiteFixedOnHomeBadge =
                person != null &&
                personUsesSiteFixedHoursWithHomeBadge(person) &&
                journeyHasHomeBadge &&
                fixedHours > 0;

            if (journey.some(isGangdongHomeTravel) && !useSiteFixedOnHomeBadge) {
                journey.forEach((item) => {
                    allocationByEntryId.set(
                        item.id,
                        roundHours(calculateBillableTravelHours(item, person))
                    );
                });
                return;
            }

            const isCommute =
                fixedHours > 0 &&
                (isHomeWorkSiteCommute(journey[0]) || useSiteFixedOnHomeBadge);

            if (!isCommute) {
                journey.forEach((item) => {
                    allocationByEntryId.set(
                        item.id,
                        roundHours(calculateRawTravelHours(item))
                    );
                });
                return;
            }

            /**
             * 자택에서 출발하는 구간은 도착 시각 기준으로 역산되므로 뒤 조각부터,
             * 자택으로 돌아오는 구간은 출발 시각 기준이라 앞 조각부터 채운다.
             */
            const departsFromHome =
                normalizeLocationName(getTravelEntryOrigin(journey[0])) ===
                "\uC790\uD0DD";
            const fillOrder = departsFromHome ? [...journey].reverse() : journey;

            let remaining = roundHours(fixedHours);
            fillOrder.forEach((item, index) => {
                const rawHours = roundHours(calculateRawTravelHours(item));
                const isLast = index === fillOrder.length - 1;
                const allocated = isLast
                    ? remaining
                    : Math.min(Math.max(rawHours, 0), remaining);
                allocationByEntryId.set(item.id, roundHours(Math.max(0, allocated)));
                remaining = roundHours(Math.max(0, remaining - allocated));
            });
        });

        return allocationByEntryId;
    };

    /** 자택 ↔ 출장지 구간은 출장지별 고정시간, 그 외 구간은 실제 이동시간. */
    const getHomeFixedTravelHours = (
        entry: TimesheetSourceEntryData,
        person?: string
    ): number => {
        const fixedHours = getHomeTravelHours(entry.location) ?? 0;

        return fixedHours > 0 && isHomeWorkSiteCommute(entry)
            ? fixedHours
            : calculateBillableTravelHours(entry, person);
    };

    const sumFixedTravelHours = (
        entries: TimesheetSourceEntryData[],
        person?: string
    ): number => {
        let total = 0;
        getFixedTravelHoursByEntryId(entries, person).forEach((hours) => {
            total += hours;
        });
        return roundHours(total);
    };

    const summarizeTravelEntries = (
        entries: TimesheetSourceEntryData[],
        useFixedHomeHours: boolean,
        person?: string
    ) => {
        if (entries.length === 0) {
            return { hours: 0, kind: "none" };
        }

        const hasHome = entries.some((item) => hasHomeInTravel(item));
        const hours = useFixedHomeHours
            ? sumFixedTravelHours(entries, person)
            : roundHours(
                  entries.reduce(
                      (sum, item) => sum + calculateBillableTravelHours(item, person),
                      0
                  )
              );

        return {
            hours,
            kind: useFixedHomeHours && hasHome ? "home" : "travel",
        };
    };

    const splitTravelEntriesByGap = (
        travelEntries: TimesheetSourceEntryData[],
        minimumGapHours: number
    ) => {
        if (travelEntries.length <= 1) {
            return travelEntries.length === 0 ? [] : [travelEntries];
        }

        const sortedEntries = sortEntriesByStart(travelEntries);
        const minimumGapMs = minimumGapHours * 60 * 60 * 1000;
        const groups: TimesheetSourceEntryData[][] = [];
        let currentGroup: TimesheetSourceEntryData[] = [];

        sortedEntries.forEach((entry, index) => {
            if (index === 0) {
                currentGroup = [entry];
                return;
            }

            const previousEntry = sortedEntries[index - 1];
            const previousEnd = getEntryEndTime(previousEntry);
            const currentStart = getEntryStartTime(entry);
            const shouldSplit =
                previousEnd !== null &&
                currentStart !== null &&
                currentStart - previousEnd >= minimumGapMs;

            if (shouldSplit) {
                groups.push(currentGroup);
                currentGroup = [entry];
                return;
            }

            currentGroup.push(entry);
        });

        if (currentGroup.length > 0) {
            groups.push(currentGroup);
        }

        return groups;
    };

    const getPersonBlocks = (
        person: string,
        entries: TimesheetSourceEntryData[]
    ): PersonBlock[] => {
        const personEntries = sortEntriesByStart(
            entries.filter((entry) => (entry.persons ?? []).includes(person))
        );
        const blocks: PersonBlock[] = [];
        let currentBlock: PersonBlock | null = null;
        let interBlockTravelEntries: TimesheetSourceEntryData[] = [];

        personEntries.forEach((entry) => {
            if (entry.descType === "\uC774\uB3D9") {
                interBlockTravelEntries.push(entry);
                return;
            }

            if (currentBlock && interBlockTravelEntries.length === 0) {
                currentBlock.anchorEntries.push(entry);
                return;
            }

            if (!currentBlock) {
                currentBlock = {
                    anchorEntries: [entry],
                    beforeTravelEntries: interBlockTravelEntries.slice(),
                    afterTravelEntries: [],
                };
                interBlockTravelEntries = [];
                return;
            }

            const beforeTravelEntriesForNext = interBlockTravelEntries.filter(
                (travelEntry) => isDestinationWorkPlace(travelEntry)
            );
            const currentAfterTravelEntries = interBlockTravelEntries.filter(
                (travelEntry) => !isDestinationWorkPlace(travelEntry)
            );

            currentBlock.afterTravelEntries = currentAfterTravelEntries;
            blocks.push(currentBlock);

            currentBlock = {
                anchorEntries: [entry],
                beforeTravelEntries: beforeTravelEntriesForNext,
                afterTravelEntries: [],
            };
            interBlockTravelEntries = [];
        });

        if (currentBlock) {
            const finalizedBlock = currentBlock as PersonBlock;
            blocks.push({
                anchorEntries: finalizedBlock.anchorEntries,
                beforeTravelEntries: finalizedBlock.beforeTravelEntries,
                afterTravelEntries: interBlockTravelEntries.slice(),
            });
        }

        return blocks;
    };

    const getZeroBillingTravelIdsForDate = (dateText: string) => {
        const dayEntries = fullGroupEntries.filter((entry) => entry.dateFrom === dateText);
        const allPersons = new Set(dayEntries.flatMap((entry) => entry.persons ?? []));
        const result = new Set<number>();
        const factory = normalizeLocationName(GANGDONG_FACTORY);

        for (const person of allPersons) {
            const blocks = getPersonBlocks(person, dayEntries);
            blocks.forEach((block) => {
                const lastBefore =
                    block.beforeTravelEntries[block.beforeTravelEntries.length - 1];
                const firstAfter = block.afterTravelEntries[0];

                if (
                    lastBefore &&
                    firstAfter &&
                    normalizeLocationName(getFinalDestination(lastBefore)) === factory &&
                    normalizeLocationName(getTravelEntryOrigin(firstAfter)) === factory
                ) {
                    block.beforeTravelEntries.forEach((travelEntry) =>
                        result.add(travelEntry.id)
                    );
                    block.afterTravelEntries.forEach((travelEntry) =>
                        result.add(travelEntry.id)
                    );
                }
            });
        }

        return result;
    };

    const resolvedWorkLocationsByDate = workLocationsByDate ?? {};

    const isTravelEntrySettledByEarlierLodgingOverride = (
        entry: TimesheetSourceEntryData,
        person: string
    ): boolean => {
        if (entry.descType !== "\uC774\uB3D9") {
            return false;
        }

        if (
            travelChargeOverrides[getTravelChargeOverrideKey(entry.id, person)]
                ?.target === "lodging"
        ) {
            return false;
        }

        const personTravelEntries = sortEntriesByStart(
            fullGroupEntries.filter(
                (candidate) =>
                    candidate.descType === "\uC774\uB3D9" &&
                    (candidate.persons ?? []).includes(person)
            )
        );
        const targetGroup = splitTravelEntriesByGap(personTravelEntries, 2).find((group) =>
            group.some((candidate) => candidate.id === entry.id)
        );
        if (!targetGroup) {
            return false;
        }

        const currentIndex = targetGroup.findIndex(
            (candidate) => candidate.id === entry.id
        );
        if (currentIndex <= 0) {
            return false;
        }

        return targetGroup.slice(0, currentIndex).some((candidate) => {
            return (
                travelChargeOverrides[getTravelChargeOverrideKey(candidate.id, person)]
                    ?.target === "lodging"
            );
        });
    };

    /** 날짜와 무관하게 이어지는 한 번의 이동 체인(2시간 이상 끊기면 분리). */
    const getPersonTravelChainForEntry = (
        entry: TimesheetSourceEntryData,
        person: string
    ): TimesheetSourceEntryData[] | null => {
        const personTravelEntries = sortEntriesByStart(
            fullGroupEntries.filter(
                (candidate) =>
                    candidate.descType === "\uC774\uB3D9" &&
                    (candidate.persons ?? []).includes(person)
            )
        );

        return (
            splitTravelEntriesByGap(personTravelEntries, 2).find((group) =>
                group.some((candidate) => candidate.id === entry.id)
            ) ?? null
        );
    };

    const getTravelChargeResultForPerson = (
        entry: TimesheetSourceEntryData,
        person: string,
        opts?: { ignoreOverride?: boolean }
    ): { hours: number | null; kind: string } => {
        const override = opts?.ignoreOverride
            ? null
            : travelChargeOverrides[
                  getTravelChargeOverrideKey(entry.id, person)
              ] ??
              (entry.clientHomeTravelSpilloverOf != null
                  ? travelChargeOverrides[
                        getTravelChargeOverrideKey(
                            entry.clientHomeTravelSpilloverOf,
                            person
                        )
                    ]
                  : null) ??
              null;
        const fixedHours = getHomeTravelHours(entry.location) ?? 0;

        if (override?.target === "lodging") {
            return { hours: 1, kind: "continued" };
        }

        /**
         * 우상윤 등: 자택 배지(오버라이드 또는 경로상 자택)면
         * 강동동 경유 차감 대신 출장지별 고정시간.
         */
        const hasHomeBadge =
            override?.target === "home" ||
            (override == null &&
                (hasHomeInTravel(entry) ||
                    resolveMoveEndpointBadge(entry.moveFrom, entry.moveTo)
                        ?.target === "home"));
        const useSiteFixedOnHomeBadge =
            personUsesSiteFixedHoursWithHomeBadge(person) &&
            hasHomeBadge &&
            fixedHours > 0;

        if (
            (override?.target === "home" || useSiteFixedOnHomeBadge) &&
            fixedHours > 0
        ) {
            if (entry.clientHomeTravelSpilloverOf != null) {
                /**
                 * spillover는 여정 배분 몫만 쓴다. 전날 조각이 고정시간을
                 * 이미 가져가면 0이 맞고, raw를 쓰면 타임시트/패널이 어긋난다.
                 */
                const allocated = getFixedTravelHoursByEntryId(
                    fullGroupEntries.filter(
                        (candidate) =>
                            candidate.descType === "\uC774\uB3D9" &&
                            (candidate.persons ?? []).includes(person)
                    ),
                    person
                ).get(entry.id);
                return {
                    hours: allocated !== undefined ? allocated : 0,
                    kind: "home",
                };
            }
            /**
             * 자정 직전 조각(23:00~24:00)도 고정 2h가 아니라
             * 여정 배분 몫(보통 1h)을 쓴다.
             */
            if (entry.timeTo === "24:00" && entry.dateFrom === entry.dateTo) {
                const allocated = getFixedTravelHoursByEntryId(
                    fullGroupEntries.filter(
                        (candidate) =>
                            candidate.descType === "\uC774\uB3D9" &&
                            (candidate.persons ?? []).includes(person)
                    ),
                    person
                ).get(entry.id);
                if (allocated !== undefined) {
                    return { hours: allocated, kind: "home" };
                }
                return {
                    hours: roundHours(calculateRawTravelHours(entry)),
                    kind: "home",
                };
            }
            return { hours: fixedHours, kind: "home" };
        }

        if (
            !opts?.ignoreOverride &&
            isTravelEntrySettledByEarlierLodgingOverride(entry, person)
        ) {
            return { hours: null, kind: "none" };
        }

        const dayEntries = fullGroupEntries.filter(
            (candidate) => candidate.dateFrom === entry.dateFrom
        );
        const zeroBillingTravelIds = getZeroBillingTravelIdsForDate(entry.dateFrom);
        const blocks = getPersonBlocks(person, dayEntries);
        const factory = normalizeLocationName(GANGDONG_FACTORY);

        if (blocks.length === 0) {
            const personEntries = sortEntriesByStart(
                dayEntries.filter((candidate) =>
                    (candidate.persons ?? []).includes(person)
                )
            );

            if (!personEntries.some((candidate) => candidate.id === entry.id)) {
                return { hours: null, kind: "none" };
            }

            if (zeroBillingTravelIds.has(entry.id)) {
                return { hours: 0, kind: "zero-billing" };
            }

            /**
             * 작업이 없는 날이라도 자택 이동 체인이면 그날 원본 시간이 아니라
             * 체인 전체의 고정 청구시간을 기준으로 배분한다.
             * spillover 조각은 여정 배분 몫만 표시한다(전날에서 다 쓰면 0).
             */
            if (entry.clientHomeTravelSpilloverOf != null) {
                const allocated = getFixedTravelHoursByEntryId(
                    fullGroupEntries.filter(
                        (candidate) =>
                            candidate.descType === "\uC774\uB3D9" &&
                            (candidate.persons ?? []).includes(person)
                    ),
                    person
                ).get(entry.id);
                return {
                    hours: allocated !== undefined ? allocated : 0,
                    kind: "home",
                };
            }

            const dayTravelEntries = personEntries.filter(
                (candidate) => candidate.descType === "\uC774\uB3D9"
            );
            const travelChain = getPersonTravelChainForEntry(entry, person);

            return travelChain &&
                travelChain.some((candidate) => hasHomeInTravel(candidate))
                ? summarizeTravelEntries(travelChain, true, person)
                : summarizeTravelEntries(dayTravelEntries, false, person);
        }

        for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
            const block = blocks[blockIndex];
            const afterTravelGroups =
                blockIndex === blocks.length - 1
                    ? splitTravelEntriesByGap(block.afterTravelEntries, 2)
                    : [block.afterTravelEntries];
            const effectiveAfterTravelEntries = afterTravelGroups[0] ?? [];
            const detachedAfterTravelGroup = afterTravelGroups
                .slice(1)
                .find((group) => group.some((candidate) => candidate.id === entry.id));

            if (detachedAfterTravelGroup) {
                return summarizeTravelEntries(detachedAfterTravelGroup, true, person);
            }

            const previousWorkLocations =
                resolvedWorkLocationsByDate[shiftDateByDays(entry.dateFrom, -1)] ??
                {};
            const nextWorkLocations =
                resolvedWorkLocationsByDate[shiftDateByDays(entry.dateFrom, 1)] ??
                {};

            const beforeTravel = (() => {
                if (block.beforeTravelEntries.length === 0) {
                    return { hours: 0, kind: "none" };
                }

                if (blockIndex === 0) {
                    const hasHome = block.beforeTravelEntries.some((travelEntry) =>
                        hasHomeInTravel(travelEntry)
                    );
                    /**
                     * 자택 이동은 작업지속(1h)을 쓰지 않고
                     * 강동동 경유(소요-1)·출장지 고정시간 경로를 탄다.
                     */
                    if (
                        !doesWorkContextMatchBlockLocation(
                            person,
                            block.beforeTravelEntries,
                            effectiveAfterTravelEntries,
                            previousWorkLocations
                        ) ||
                        hasHome
                    ) {
                        const fixedHours =
                            getHomeTravelHours(block.beforeTravelEntries[0].location) ?? 0;

                        if (hasHome && fixedHours > 0) {
                            return {
                                hours: summarizeTravelEntries(
                                    block.beforeTravelEntries,
                                    true,
                                    person
                                ).hours,
                                kind: "initial-home",
                            };
                        }

                        return summarizeTravelEntries(block.beforeTravelEntries, false, person);
                    }

                    return { hours: 1, kind: "continued" };
                }

                return summarizeTravelEntries(block.beforeTravelEntries, true, person);
            })();

            const afterTravel = (() => {
                if (effectiveAfterTravelEntries.length === 0) {
                    return { hours: 0, kind: "none" };
                }

                if (blockIndex < blocks.length - 1) {
                    return summarizeTravelEntries(effectiveAfterTravelEntries, true, person);
                }

                const afterHasHome = effectiveAfterTravelEntries.some((travelEntry) =>
                    hasHomeInTravel(travelEntry)
                );
                /**
                 * 자택 이동은 작업지속(1h) 제외 → 아래 summarize(소요-1/고정시간).
                 */
                if (
                    !afterHasHome &&
                    doesWorkContextMatchBlockLocation(
                        person,
                        block.beforeTravelEntries,
                        effectiveAfterTravelEntries,
                        nextWorkLocations
                    )
                ) {
                    return { hours: 1, kind: "continued" };
                }

                return summarizeTravelEntries(effectiveAfterTravelEntries, true, person);
            })();

            const lastBeforeTravelEntry =
                block.beforeTravelEntries[block.beforeTravelEntries.length - 1];
            const firstAfterTravelEntry = effectiveAfterTravelEntries[0];
            const factoryWrapsBlock =
                lastBeforeTravelEntry &&
                firstAfterTravelEntry &&
                normalizeLocationName(
                    getFinalDestination(lastBeforeTravelEntry)
                ) === factory &&
                normalizeLocationName(
                    getTravelEntryOrigin(firstAfterTravelEntry)
                ) === factory;

            if (block.beforeTravelEntries.some((candidate) => candidate.id === entry.id)) {
                return zeroBillingTravelIds.has(entry.id) || factoryWrapsBlock
                    ? { hours: 0, kind: "zero-billing" }
                    : {
                          hours: beforeTravel.hours,
                          kind: beforeTravel.kind ?? "travel",
                      };
            }

            if (
                effectiveAfterTravelEntries.some((candidate) => candidate.id === entry.id)
            ) {
                return zeroBillingTravelIds.has(entry.id) || factoryWrapsBlock
                    ? { hours: 0, kind: "zero-billing" }
                    : {
                          hours: afterTravel.hours,
                          kind: afterTravel.kind ?? "travel",
                      };
            }
        }

        return { hours: null, kind: "none" };
    };

    const allocateGroupedHomeChargeHours = (
        entry: TimesheetSourceEntryData,
        person: string,
        totalHours: number
    ): number => {
        if (totalHours <= 0) {
            return 0;
        }

        const targetGroup = getPersonTravelChainForEntry(entry, person);
        if (!targetGroup || targetGroup.length <= 1) {
            return roundHours(totalHours);
        }

        /**
         * 체인 합계가 구간별 계산 합과 같으면(일반 경로) 각 구간이 자기 몫을 그대로 가진다.
         * 총량이 따로 지정된 경우(수동 override 등)에만 아래 순차 배분으로 넘어간다.
         */
        const fixedHoursByEntryId = getFixedTravelHoursByEntryId(targetGroup, person);
        let fixedTotal = 0;
        fixedHoursByEntryId.forEach((hours) => {
            fixedTotal += hours;
        });
        if (Math.abs(roundHours(fixedTotal) - roundHours(totalHours)) < 0.01) {
            return (
                fixedHoursByEntryId.get(entry.id) ??
                roundHours(getHomeFixedTravelHours(entry, person))
            );
        }

        /**
         * 자택 출발 체인은 고정 청구시간이 도착 시각 기준으로 역산되므로
         * 마지막 이동부터 채운다. 자택 도착 체인은 출발 시각 기준이라 그대로 둔다.
         */
        const departsFromHome =
            normalizeLocationName(getTravelEntryOrigin(targetGroup[0])) ===
            "\uC790\uD0DD";
        const allocationOrder = departsFromHome
            ? [...targetGroup].reverse()
            : targetGroup;

        let remaining = roundHours(totalHours);
        const allocationByEntryId = new Map<number, number>();
        allocationOrder.forEach((groupEntry, index) => {
            if (remaining <= 0) {
                allocationByEntryId.set(groupEntry.id, 0);
                return;
            }

            const rawHours = roundHours(calculateRawTravelHours(groupEntry));
            const isLast = index === allocationOrder.length - 1;
            const allocated = isLast
                ? remaining
                : Math.min(rawHours > 0 ? rawHours : remaining, remaining);
            allocationByEntryId.set(groupEntry.id, roundHours(allocated));
            remaining = roundHours(Math.max(0, remaining - allocated));
        });

        return allocationByEntryId.get(entry.id) ?? roundHours(totalHours);
    };

    const getChargeLabel = (
        entry: TimesheetSourceEntryData,
        ignoreEntryManualOrOpts:
            | boolean
            | {
                  ignoreEntryManual?: boolean;
                  manualBillableHours?: number;
                  ignoreTravelOverrides?: boolean;
              } = false
    ) => {
        let ignoreEntryManual = false;
        let useExplicitManual = false;
        let explicitManual: number | undefined;
        let ignoreTravelOverrides = false;
        if (typeof ignoreEntryManualOrOpts === "boolean") {
            ignoreEntryManual = ignoreEntryManualOrOpts;
        } else if (ignoreEntryManualOrOpts && typeof ignoreEntryManualOrOpts === "object") {
            ignoreEntryManual = ignoreEntryManualOrOpts.ignoreEntryManual ?? false;
            ignoreTravelOverrides =
                ignoreEntryManualOrOpts.ignoreTravelOverrides ?? false;
            if (
                Object.prototype.hasOwnProperty.call(
                    ignoreEntryManualOrOpts,
                    "manualBillableHours"
                )
            ) {
                useExplicitManual = true;
                explicitManual = ignoreEntryManualOrOpts.manualBillableHours;
            }
        }

        const zeroBillingTravelIds = getZeroBillingTravelIdsForDate(entry.dateFrom);
        const durationHours = getDurationHours(
            entry.dateFrom,
            entry.timeFrom,
            entry.dateTo,
            entry.timeTo
        );
        const durationLabel =
            durationHours === null ? "" : formatHoursLabel(durationHours);

        if (!ignoreEntryManual) {
            const splitManual = manualBillableSplitHoursByEntryId[entry.id];
            if (entry.descType === "작업" && splitManual) {
                const lines: string[] = [];
                if (splitManual.weekdayNormal > 0) {
                    lines.push(`N=${formatHoursLabel(splitManual.weekdayNormal)}`);
                }
                if (splitManual.weekdayAfter > 0) {
                    lines.push(`A=${formatHoursLabel(splitManual.weekdayAfter)}`);
                }
                if (splitManual.weekendNormal > 0) {
                    lines.push(`N=${formatHoursLabel(splitManual.weekendNormal)}`);
                }
                if (splitManual.weekendAfter > 0) {
                    lines.push(`A=${formatHoursLabel(splitManual.weekendAfter)}`);
                }
                return lines.join("\n");
            }
            const manual = useExplicitManual
                ? explicitManual
                : manualBillableHoursByEntryId[entry.id];
            if (manual !== undefined) {
                if (entry.descType === "\uB300\uAE30") {
                    return `W=${formatHoursLabel(manual)}`;
                }
                if (
                    entry.descType === "\uC791\uC5C5" ||
                    entry.descType === "\uC774\uB3D9"
                ) {
                    return formatHoursLabel(manual);
                }
            }
        }

        if (
            entry.descType === "\uC791\uC5C5" ||
            entry.descType === "\uB300\uAE30"
        ) {
            return getWorkingChargeLabel(entry);
        }

        if (entry.descType !== "\uC774\uB3D9") {
            return durationLabel || "-";
        }

        const personHours = entry.persons
            .map((person) => {
                const chargeResult = getTravelChargeResultForPerson(
                    entry,
                    person,
                    ignoreTravelOverrides ? { ignoreOverride: true } : undefined
                );

                if (chargeResult.hours === null) {
                    return null;
                }

                // Travel rows: keep window hours (자택↔강동동 공장 제외); work uses computed charge hours.
                if (chargeResult.kind === "travel") {
                    return roundHours(calculateBillableTravelHours(entry, person));
                }

                const isHomeKind =
                    chargeResult.kind === "home" ||
                    chargeResult.kind.endsWith("-home");
                if (isHomeKind) {
                    /**
                     * spillover/자정 조각은 이미 당일 몫(1h)이 계산돼 있다.
                     * 체인에 다시 배분하면 전날 조각이 1h를 가져가 charge=0이 된다.
                     */
                    if (
                        entry.clientHomeTravelSpilloverOf != null ||
                        (entry.dateFrom === entry.dateTo &&
                            (entry.timeTo === "24:00" ||
                                entry.timeFrom === "00:00"))
                    ) {
                        return roundHours(chargeResult.hours);
                    }
                    return allocateGroupedHomeChargeHours(
                        entry,
                        person,
                        chargeResult.hours
                    );
                }

                return chargeResult.hours;
            })
            .filter((value): value is number => value !== null);

        if (personHours.length > 0) {
            const personLabels = Array.from(
                new Set(personHours.map((value) => formatHoursLabel(value)))
            );
            return personLabels.every((label) => label === personLabels[0])
                ? personLabels[0]
                : personLabels.join(",");
        }

        if (
            !ignoreTravelOverrides &&
            entry.persons.some((person) =>
                isTravelEntrySettledByEarlierLodgingOverride(entry, person)
            )
        ) {
            return formatHoursLabel(0);
        }

        if (zeroBillingTravelIds.has(entry.id)) {
            return formatHoursLabel(0);
        }

        const fixedHours = getHomeTravelHours(entry.location);
        if (!fixedHours) {
            return durationLabel || "-";
        }

        const details = entry.details ?? "";
        const containsHome =
            details.includes("\uC790\uD0DD") ||
            entry.moveFrom === "\uC790\uD0DD" ||
            entry.moveTo === "\uC790\uD0DD";

        if (!containsHome) {
            return durationLabel || "-";
        }

        /** spillover/자정 조각에는 고정시간 전체를 붙이지 않는다. */
        if (
            entry.clientHomeTravelSpilloverOf != null ||
            (entry.timeTo === "24:00" && entry.dateFrom === entry.dateTo) ||
            (entry.timeFrom === "00:00" && entry.dateFrom === entry.dateTo)
        ) {
            return durationLabel || formatHoursLabel(calculateRawTravelHours(entry));
        }

        return formatHoursLabel(fixedHours);
    };

    const renderChargeLabelContent = (
        entry: TimesheetSourceEntryData,
        chargeLabel: string
    ) => {
        const splitManual = manualBillableSplitHoursByEntryId[entry.id];
        if (entry.descType !== "작업" || !splitManual) {
            return chargeLabel;
        }

        const lines: Array<{ text: string; isRed: boolean }> = [];
        if (splitManual.weekdayNormal > 0) {
            lines.push({
                text: `N=${formatHoursLabel(splitManual.weekdayNormal)}`,
                isRed: false,
            });
        }
        if (splitManual.weekdayAfter > 0) {
            lines.push({
                text: `A=${formatHoursLabel(splitManual.weekdayAfter)}`,
                isRed: false,
            });
        }
        if (splitManual.weekendNormal > 0) {
            lines.push({
                text: `N=${formatHoursLabel(splitManual.weekendNormal)}`,
                isRed: true,
            });
        }
        if (splitManual.weekendAfter > 0) {
            lines.push({
                text: `A=${formatHoursLabel(splitManual.weekendAfter)}`,
                isRed: true,
            });
        }
        if (lines.length === 0) {
            return chargeLabel;
        }

        return (
            <>
                {lines.map((line, idx) => (
                    <span
                        key={`${entry.id}-charge-line-${idx}`}
                        className={`block ${line.isRed ? "text-red-600" : "text-gray-900"}`}
                    >
                        {line.text}
                    </span>
                ))}
            </>
        );
    };

    const getTravelDescriptionBadges = (
        entry: TimesheetSourceEntryData
    ): TravelDescriptionBadgeData[] => {
        if (entry.descType !== "\uC774\uB3D9") {
            return [];
        }

        const placeBadge = resolveMoveEndpointBadge(entry.moveFrom, entry.moveTo);
        if (!placeBadge) {
            return [];
        }

        const { direction, target: dbTarget } = placeBadge;

        const groupedPeople: Record<TravelChargeOverrideTarget, string[]> = {
            home: [],
            lodging: [],
        };
        const groupedChangedPeople: Record<TravelChargeOverrideTarget, string[]> = {
            home: [],
            lodging: [],
        };

        (entry.persons ?? []).forEach((person) => {
            const override =
                travelChargeOverrides[getTravelChargeOverrideKey(entry.id, person)];
            const target =
                override?.target === "home" || override?.target === "lodging"
                    ? override.target
                    : dbTarget;
            groupedPeople[target].push(person);
            if (override && override.target !== dbTarget) {
                groupedChangedPeople[target].push(person);
            }
        });

        const badgeTargets = (["home", "lodging"] as TravelChargeOverrideTarget[]).filter(
            (target) => groupedPeople[target].length > 0
        );
        const relevantPeopleCount = badgeTargets.reduce(
            (sum, target) => sum + groupedPeople[target].length,
            0
        );
        const shouldShowNames =
            badgeTargets.length > 1 || relevantPeopleCount !== entry.persons.length;

        return badgeTargets.map((target) => {
            const baseLabel = getTravelBadgeLabel(direction, target);
            const people = groupedPeople[target];
            return {
                label: shouldShowNames ? `${baseLabel}(${people.join(", ")})` : baseLabel,
                people,
                target,
                direction,
                isChanged: groupedChangedPeople[target].length > 0,
            };
        });
    };

    const getTravelOverrideEditorData = (entry: TimesheetSourceEntryData) => {
        const badges = getTravelDescriptionBadges(entry);

        if (badges.length === 0) {
            return null;
        }

        const direction = badges[0].direction;
        return {
            direction,
            homeLabel: getTravelBadgeLabel(direction, "home"),
            lodgingLabel: getTravelBadgeLabel(direction, "lodging"),
            homePeople:
                badges.find((badge) => badge.target === "home")?.people ?? [],
            lodgingPeople:
                badges.find((badge) => badge.target === "lodging")?.people ?? [],
        };
    };

    const formatTimeToMinutes = (value: string) => {
        if (!value) {
            return "-";
        }

        return value.slice(0, 5);
    };

    const getFullGroupRemarkEditorKey = (entryId: number, person: string) =>
        `full-group-remark:${entryId}:${person}`;

    const getRemarkPersonHistoryNeighbors = (
        entry: TimesheetSourceEntryData,
        person: string
    ) => {
        const history = personVesselHistoryByPerson[person] ?? [];
        const targetDate = entry.dateFrom;
        const currentIndex = history.findIndex((item) => item.date === entry.dateFrom);
        const insertionIndex =
            currentIndex >= 0
                ? currentIndex
                : history.findIndex((item) => item.date > targetDate);
        const nextIndex =
            currentIndex >= 0
                ? currentIndex + 1
                : insertionIndex >= 0
                  ? insertionIndex
                  : history.length;
        const previousIndex = currentIndex >= 0 ? currentIndex - 1 : nextIndex - 1;
        const current =
            currentIndex >= 0
                ? history[currentIndex]
                : ({
                      date: entry.dateFrom,
                      vessels: [],
                  } satisfies PersonVesselHistoryItem);

        return {
            previous:
                previousIndex >= 0 && previousIndex < history.length
                    ? history[previousIndex]
                    : null,
            current,
            next:
                nextIndex >= 0 && nextIndex < history.length
                    ? history[nextIndex]
                    : null,
        };
    };

    const renderRemarkPersonHistory = (
        entry: TimesheetSourceEntryData,
        person: string
    ) => {
        const { previous, current, next } = getRemarkPersonHistoryNeighbors(
            entry,
            person
        );
        const cards = [
            { label: "\uC9C1\uC804", item: previous },
            { label: "\uB2F9\uC77C", item: current },
            { label: "\uC9C1\uD6C4", item: next },
        ];

        return (
            <div className="grid gap-3 md:grid-cols-3">
                {cards.map(({ label, item }) => (
                    <div
                        key={`${person}-${label}`}
                        className="rounded-xl border border-gray-200 bg-white p-3"
                    >
                        <div className="mb-2 flex items-baseline justify-between gap-2">
                            <div className="min-w-0 text-left text-sm font-semibold text-gray-900">
                                {item?.date ?? "-"}
                            </div>
                            <div className="shrink-0 text-right text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                                {label}
                            </div>
                        </div>
                        <div className="text-sm text-gray-700">
                            {item && item.vessels.length > 0
                                ? item.vessels.join(", ")
                                : "-"}
                        </div>
                    </div>
                ))}
            </div>
        );
    };

    const renderInteractiveRemarkPersons = (entry: TimesheetSourceEntryData) => {
        const persons = sortPeopleByRoleAndJoinDate(
            entry.persons ?? [],
            staffSortMeta
        );
        if (entry.clientDuplicated) {
            const baseline =
                getOriginalTimesheetEntryPersons?.(entry.id) ?? [];
            const unchangedFromDuplicateBaseline =
                baseline.length === persons.length &&
                baseline.every((p) => persons.includes(p));
            if (persons.length === 0 || unchangedFromDuplicateBaseline) {
                return null;
            }
        }
        if (persons.length === 0) {
            return "-";
        }

        const lines: string[][] = [];
        for (let index = 0; index < persons.length; index += 3) {
            lines.push(persons.slice(index, index + 3));
        }

        const originalEntryPersons =
            getOriginalTimesheetEntryPersons?.(entry.id) ?? [];
        const originalPersonSet = new Set(originalEntryPersons);
        const hasPersonsBaseline = originalEntryPersons.length > 0;

        return (
            <div className="flex flex-col gap-1">
                {lines.map((line, lineIdx) => (
                    <div
                        key={`remark-line-${entry.id}-${lineIdx}`}
                        className="flex flex-nowrap items-baseline whitespace-nowrap"
                    >
                        {line.map((person, i) => {
                            const rk = getFullGroupRemarkEditorKey(entry.id, person);
                            const isActive = expandedRemarkKey === rk;
                            const isReplacedRemarkPerson =
                                hasPersonsBaseline &&
                                !originalPersonSet.has(person);
                            const isInvoiceSkilled =
                                Boolean(entry.dateFrom) &&
                                Boolean(
                                    isInvoiceEffectiveSkilledFitter?.(
                                        entry.id,
                                        entry.dateFrom,
                                        person
                                    )
                                );
                            const isSettledByEarlierLodging =
                                isTravelEntrySettledByEarlierLodgingOverride(
                                    entry,
                                    person
                                );
                            return (
                                <Fragment key={`${entry.id}-${person}-${lineIdx}-${i}`}>
                                    {i > 0 ? (
                                        <span className="select-none text-gray-500">, </span>
                                    ) : null}
                                    <button
                                        type="button"
                                        data-remark-person="true"
                                        aria-pressed={isActive}
                                        className={[
                                            "shrink-0 rounded px-px py-0.5 text-left leading-tight transition-colors",
                                            "hover:bg-gray-100 hover:text-gray-900",
                                            isActive
                                                ? isReplacedRemarkPerson
                                                    ? "bg-blue-50 font-bold text-blue-800 ring-2 ring-blue-400"
                                                    : [
                                                          "bg-blue-50 text-blue-900 ring-1 ring-blue-200",
                                                          isInvoiceSkilled
                                                              ? "font-bold"
                                                              : "",
                                                      ]
                                                          .filter(Boolean)
                                                          .join(" ")
                                                : isReplacedRemarkPerson
                                                  ? "rounded border border-blue-500 px-px font-bold text-blue-700"
                                                  : isInvoiceSkilled
                                                    ? "font-bold text-gray-900"
                                                    : "text-gray-700",
                                            isSettledByEarlierLodging
                                                ? "text-gray-400 line-through decoration-gray-500 decoration-2"
                                                : "",
                                        ]
                                            .filter(Boolean)
                                            .join(" ")}
                                        onClick={() => {
                                            if (expandedRemarkKey === rk) {
                                                closeRemarkEditor();
                                            } else {
                                                openRemarkEditor(rk);
                                            }
                                        }}
                                    >
                                        {person}
                                    </button>
                                </Fragment>
                            );
                        })}
                    </div>
                ))}
            </div>
        );
    };

    const renderTravelOverrideBox = (
        entry: TimesheetSourceEntryData,
        label: string,
        people: string[],
        nextTarget: TravelChargeOverrideTarget,
        tone: "home" | "lodging"
    ) => (
        <div
            className={`rounded-xl border p-3 ${
                tone === "home"
                    ? "border-amber-200 bg-amber-50/80"
                    : "border-sky-200 bg-sky-50/80"
            }`}
        >
            <div className="mb-2 flex items-center justify-between gap-2">
                <div className="min-w-0 text-[11px] font-semibold uppercase tracking-wide text-gray-700">
                    {label}
                </div>
                <button
                    type="button"
                    disabled={
                        people.length === 0 || !onTravelChargeOverrideMoveAll
                    }
                    onClick={() =>
                        onTravelChargeOverrideMoveAll?.(
                            entry.id,
                            people,
                            nextTarget
                        )
                    }
                    className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium text-gray-700 transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-40"
                >
                    전체 이동
                </button>
            </div>
            <div className="flex min-h-12 flex-wrap gap-2">
                {people.length === 0 ? (
                    <span className="text-xs text-gray-400">
                        {"\uC9C0\uC815\uB41C \uC778\uC6D0\uC774 \uC5C6\uC2B5\uB2C8\uB2E4"}
                    </span>
                ) : (
                    people.map((person) => (
                        <button
                            key={`${entry.id}-${label}-${person}`}
                            type="button"
                            onClick={() =>
                                onTravelChargeOverrideChange(
                                    entry.id,
                                    person,
                                    nextTarget
                                )
                            }
                            className="rounded-full border border-white/70 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:text-gray-900 hover:shadow"
                        >
                            {person}
                        </button>
                    ))
                )}
            </div>
        </div>
    );

    useEffect(() => {
        if (!isOpen) {
            setDbEntryContextMenu(null);
            setRoundedBillableConfirm(null);
        }
    }, [isOpen]);

    useEffect(() => {
        if (!dbEntryContextMenu) {
            return;
        }
        const onPointerDown = (e: MouseEvent) => {
            const t = e.target as Element;
            if (t.closest('[data-db-entry-context-menu="true"]')) {
                return;
            }
            // Keep the menu open when interacting with a DB row (row click opens it).
            const inDbRow = t.closest("[data-db-entry-row]");
            if (
                inDbRow &&
                !t.closest("button") &&
                !t.closest("[data-remark-person]") &&
                !t.closest("[data-travel-override-badge]")
            ) {
                return;
            }
            setDbEntryContextMenu(null);
        };
        document.addEventListener("mousedown", onPointerDown);
        return () => document.removeEventListener("mousedown", onPointerDown);
    }, [dbEntryContextMenu]);

    /**
     * 올림 청구는 연속 작업 묶음 전체에 한 번만 걸린다.
     * 묶음의 첫 엔트리에 시간을 몰아주고 나머지는 0으로 두어 합계가 두 번 잡히지 않게 한다.
     * `hours` 가 null 이면 묶음 전체의 수동 청구를 지운다.
     */
    const applyWorkManualBillableHoursForEntryId = (
        entryId: number,
        hours: number | null
    ) => {
        if (!onUpdateTimesheetEntry) {
            return;
        }
        const targetEntry = fullGroupEntries.find((e) => e.id === entryId);
        if (!targetEntry) {
            return;
        }
        const clusterIds = getConsecutiveWorkClusterEntryIds(
            fullGroupEntries as WorkEntryClusterable[],
            entryId
        );
        const anchorId = clusterIds[0] ?? entryId;
        const anchorEntry =
            fullGroupEntries.find((e) => e.id === anchorId) ?? targetEntry;
        const others: Record<number, number | null> = {};
        for (const id of clusterIds) {
            if (id !== anchorEntry.id) {
                others[id] = hours === null ? null : 0;
            }
        }

        onUpdateTimesheetEntry({
            entryId: anchorEntry.id,
            descType: anchorEntry.descType,
            dateFrom: anchorEntry.dateFrom,
            dateTo: anchorEntry.dateTo,
            timeFrom: anchorEntry.timeFrom,
            timeTo: anchorEntry.timeTo,
            details: anchorEntry.details ?? "",
            persons: [...anchorEntry.persons],
            manualBillableHours: hours,
            additionalManualBillableHoursByEntryId: others,
        });
    };

    const dbEntryMenuPortal =
        dbEntryContextMenu &&
        (onDuplicateTimesheetEntry ||
            onDeleteTimesheetEntry ||
            onUpdateTimesheetEntry) ? (
            (() => {
                const MENU_W = 168;
                const contextEntry = fullGroupEntries.find(
                    (e) => e.id === dbEntryContextMenu.entryId
                );
                const contextEntryIndex = contextEntry
                    ? fullGroupEntries.findIndex((e) => e.id === contextEntry.id)
                    : -1;
                const workBracketBadge =
                    contextEntry && contextEntryIndex >= 0
                        ? getWorkChargeBracketBadgeLabel(
                              contextEntry,
                              fullGroupEntries,
                              contextEntryIndex
                          )
                        : null;
                /** 올림 청구는 묶음의 첫 엔트리에 걸리므로 묶음 전체를 보고 판단한다. */
                const contextClusterIds = contextEntry
                    ? getConsecutiveWorkClusterEntryIds(
                          fullGroupEntries as WorkEntryClusterable[],
                          contextEntry.id
                      )
                    : [];
                const clusterHasRoundedBillable = contextClusterIds.some((id) =>
                    isManualRoundedBillableFourOrEight(
                        manualBillableHoursByEntryId[id]
                    )
                );
                const revertAutoBillableHours = contextEntry
                    ? sumConsecutiveWorkClusterAutoBillableHours(
                          fullGroupEntries as WorkEntryClusterable[],
                          contextEntry.id
                      )
                    : null;
                const revertManualBillableMenuLabel =
                    revertAutoBillableHours !== null && revertAutoBillableHours > 0
                        ? `\uB418\uB3CC\uB9AC\uAE30 (${formatHoursLabel(
                              roundHours(revertAutoBillableHours)
                          )}h)`
                        : "\uB418\uB3CC\uB9AC\uAE30";
                const showRevertManualBillable =
                    Boolean(onUpdateTimesheetEntry) &&
                    contextEntry?.descType === "\uC791\uC5C5" &&
                    clusterHasRoundedBillable;
                /** 4시간 미만(4▼)일 때는 4h 청구만, 5~8시간 미만(8▼)일 때만 8h 청구 표시 */
                const showWorkCharge8h =
                    Boolean(onUpdateTimesheetEntry) &&
                    contextEntry?.descType === "\uC791\uC5C5" &&
                    workBracketBadge === "8\u25BC";
                const showWorkCharge4h =
                    Boolean(onUpdateTimesheetEntry) &&
                    contextEntry?.descType === "\uC791\uC5C5" &&
                    workBracketBadge === "4\u25BC";
                const datePersonnelEditMenuLabel =
                    contextEntry?.dateFrom != null
                        ? formatYmdAsMdLabel(contextEntry.dateFrom)
                        : null;
                const showDatePersonnelEdit = Boolean(datePersonnelEditMenuLabel);
                const menuRowCount =
                    (showRevertManualBillable ? 1 : 0) +
                    (showWorkCharge8h ? 1 : 0) +
                    (showWorkCharge4h ? 1 : 0) +
                    (showDatePersonnelEdit ? 1 : 0) +
                    (onDuplicateTimesheetEntry ? 1 : 0) +
                    1 +
                    1 +
                    1;
                const MENU_H = menuRowCount * 40 + 16;
                const applyRevertManualBillableToAuto = () => {
                    if (!contextEntry) {
                        return;
                    }
                    applyWorkManualBillableHoursForEntryId(contextEntry.id, null);
                    setDbEntryContextMenu(null);
                };
                const x = Math.max(
                    8,
                    Math.min(
                        dbEntryContextMenu.x,
                        window.innerWidth - MENU_W - 8
                    )
                );
                const y = Math.max(
                    8,
                    Math.min(
                        dbEntryContextMenu.y,
                        window.innerHeight - MENU_H - 8
                    )
                );
                return createPortal(
                    <div
                        data-db-entry-context-menu="true"
                        className="fixed z-[20000] min-w-[160px] rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-xl"
                        style={{ left: x, top: y }}
                        onMouseDown={(e) => e.stopPropagation()}
                        role="menu"
                    >
                        {showRevertManualBillable ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-gray-900 hover:bg-gray-100"
                                onClick={applyRevertManualBillableToAuto}
                            >
                                {revertManualBillableMenuLabel}
                            </button>
                        ) : null}
                        {showWorkCharge8h ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-gray-900 hover:bg-gray-100"
                                onClick={() => {
                                    const id = dbEntryContextMenu.entryId;
                                    setDbEntryContextMenu(null);
                                    setRoundedBillableConfirm({
                                        entryId: id,
                                        hours: 8,
                                    });
                                }}
                            >
                                {"8h \uCCAD\uAD6C"}
                            </button>
                        ) : null}
                        {showWorkCharge4h ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-gray-900 hover:bg-gray-100"
                                onClick={() => {
                                    const id = dbEntryContextMenu.entryId;
                                    setDbEntryContextMenu(null);
                                    setRoundedBillableConfirm({
                                        entryId: id,
                                        hours: 4,
                                    });
                                }}
                            >
                                {"4h \uCCAD\uAD6C"}
                            </button>
                        ) : null}
                        {showDatePersonnelEdit && contextEntry && datePersonnelEditMenuLabel ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-gray-900 hover:bg-gray-100"
                                onClick={() => {
                                    setDbEntryContextMenu(null);
                                    setDatePersonnelEditModal({
                                        dateFromYmd: contextEntry.dateFrom,
                                        entryId: contextEntry.id,
                                    });
                                }}
                            >
                                {`${datePersonnelEditMenuLabel} \uC778\uC6D0\uC218\uC815`}
                            </button>
                        ) : null}
                        {onDuplicateTimesheetEntry ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-gray-900 hover:bg-gray-100"
                                onClick={() => {
                                    onDuplicateTimesheetEntry(
                                        dbEntryContextMenu.entryId
                                    );
                                    setDbEntryContextMenu(null);
                                }}
                            >
                                {"\uBCF5\uC0AC"}
                            </button>
                        ) : null}
                        {onUpdateTimesheetEntry ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-gray-900 hover:bg-gray-100"
                                onClick={() => {
                                    const id = dbEntryContextMenu.entryId;
                                    setDbEntryContextMenu(null);
                                    openEntryEdit(`full-group:edit:${id}`);
                                }}
                            >
                                {"\uC218\uC815"}
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled
                                className="block w-full cursor-not-allowed px-3 py-2 text-left text-gray-400"
                            >
                                {"\uC218\uC815"}
                            </button>
                        )}
                        {onDeleteTimesheetEntry ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="block w-full px-3 py-2 text-left text-red-700 hover:bg-red-50"
                                onClick={() => {
                                    onDeleteTimesheetEntry(
                                        dbEntryContextMenu.entryId
                                    );
                                    setDbEntryContextMenu(null);
                                }}
                            >
                                {"\uC0AD\uC81C"}
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled
                                className="block w-full cursor-not-allowed px-3 py-2 text-left text-gray-400"
                            >
                                {"\uC0AD\uC81C"}
                            </button>
                        )}
                    </div>,
                    document.body
                );
            })()
        ) : null;

    return (
        <>
            {createPortal(
        <aside
            ref={panelRef}
            data-timesheet-date-group-panel="true"
            className={`fixed inset-y-0 right-0 z-[10000] h-screen w-full sm:w-[560px] lg:w-[min(calc(50vw+24px),960px)] border-l border-gray-200 bg-white shadow-2xl transition-transform duration-300 ease-in-out ${
                isOpen ? "translate-x-0" : "translate-x-full"
            }`}
        >
            <div className="flex h-full flex-col">
                <div className="flex items-center justify-between border-b border-gray-200 px-6 py-3.5">
                    <div>
                        <div className="text-xs font-semibold text-gray-500">
                            {sectionTitle}
                        </div>
                        <h2 className="mt-1 text-xl font-bold text-gray-900">
                            Date Group Detail
                        </h2>
                    </div>
                    <div className="flex items-center gap-2">
                        {onUndo ? (
                            <button
                                type="button"
                                className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                                disabled={undoDisabled}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={onUndo}
                                aria-label="Undo"
                                title="Undo"
                            >
                                <UndoIcon />
                            </button>
                        ) : null}
                        {onRedo ? (
                            <button
                                type="button"
                                className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                                disabled={redoDisabled}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={onRedo}
                                aria-label="Redo"
                                title="Redo"
                            >
                                <RedoIcon />
                            </button>
                        ) : null}
                        {onFullGroupResetToDefault ? (
                            <button
                                type="button"
                                className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                                disabled={
                                    resetToInitialDisabled !== undefined
                                        ? resetToInitialDisabled
                                        : fullGroupEntries.length === 0
                                }
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={onFullGroupResetToDefault}
                                aria-label={"???"}
                                title={"???"}
                            >
                                <ResetIcon />
                            </button>
                        ) : null}
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100"
                            aria-label={"??"}
                            title={"??"}
                        >
                            <CloseIcon />
                        </button>
                    </div>
                </div>

                <div
                    ref={scrollBodyRef}
                    className="flex-1 overflow-y-auto px-6 py-6"
                    onScroll={(event) => {
                        scrollBodyScrollTopRef.current = event.currentTarget.scrollTop;
                    }}
                >
                    <div className="rounded-xl border border-gray-200 bg-white overflow-visible">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-blue-50 px-4 py-3">
                            <div className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                                Actual DB Entries - Full Group
                            </div>
                            <div />
                        </div>

                        {fullGroupEntries.length === 0 ? (
                            <div className="px-4 py-6 text-sm text-gray-500">
                                {
                                    "\uC774 \uADF8\uB8F9\uC5D0 \uD45C\uC2DC\uD560 DB \uC5D4\uD2B8\uB9AC\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4."
                                }
                            </div>
                        ) : (
                            (() => {
                                const datesMissingSkilledFitterRemark =
                                    getDatesMissingSkilledFitterRemark(
                                        fullGroupEntries,
                                        requiredSkilledFittersInRemarks
                                    );
                                return (
                            <div className="overflow-x-auto">
                                <table className="min-w-full table-fixed text-xs">
                                    <colgroup>
                                        <col className="w-[38px]" />
                                        <col className="w-[38px]" />
                                        <col className="w-[42px]" />
                                        <col className="w-[68px]" />
                                        <col className="w-[74px]" />
                                        <col className="w-[74px]" />
                                        <col className="w-[96px]" />
                                        <col className="w-[96px]" />
                                        <col className="w-[40%]" />
                                        <col className="w-[16%]" />
                                    </colgroup>
                                    <thead className="bg-gray-50 text-gray-600">
                                        <tr>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">
                                                {"\uC6D4"}
                                            </th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">
                                                {"\uC77C"}
                                            </th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">
                                                {"\uC694\uC77C"}
                                            </th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">
                                                {"\uAD6C\uBD84"}
                                            </th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">From</th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">To</th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold whitespace-pre-line">
                                                {"\uC18C\uC694\n\uC2DC\uAC04"}
                                            </th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold whitespace-pre-line">
                                                {"\uCCAD\uAD6C\n\uC2DC\uAC04"}
                                            </th>
                                            <th className="border-b border-r border-gray-200 px-3 py-2 text-left font-semibold">
                                                {"\uC0C1\uC138 \uB0B4\uC6A9(Description)"}
                                            </th>
                                            <th className="border-b border-gray-200 px-3 py-2 text-left font-semibold">
                                                {"\uBE44\uACE0(Remark)"}
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {fullGroupEntries.map((entry, index, entries) => {
                                            const [, month, dayOfMonth] = entry.dateFrom.split("-");
                                            const chargeLabel = getChargeLabel(entry);
                                            const workChargeBadgeDisplay =
                                                getWorkChargeBadgeDisplay(
                                                    entry,
                                                    fullGroupEntries,
                                                    index
                                                );
                                            const durationHours = getDurationHours(
                                                entry.dateFrom,
                                                entry.timeFrom,
                                                entry.dateTo,
                                                entry.timeTo
                                            );
                                            const editBaseline =
                                                getTimesheetEntryEditBaseline?.(entry.id);
                                            const fieldEditedClass =
                                                "inline-block rounded border border-blue-500 px-1 py-0.5 font-medium text-blue-700";
                                            const baselineSynth = editBaseline
                                                ? {
                                                      ...entry,
                                                      descType: editBaseline.descType,
                                                      dateFrom: editBaseline.dateFrom,
                                                      dateTo: editBaseline.dateTo,
                                                      timeFrom: editBaseline.timeFrom,
                                                      timeTo: editBaseline.timeTo,
                                                  }
                                                : null;
                                            const baselineDurationHours = baselineSynth
                                                ? getDurationHours(
                                                      baselineSynth.dateFrom,
                                                      baselineSynth.timeFrom,
                                                      baselineSynth.dateTo,
                                                      baselineSynth.timeTo
                                                  )
                                                : null;
                                            const baselineDurationLabel =
                                                baselineDurationHours === null
                                                    ? "-"
                                                    : formatHoursLabel(baselineDurationHours);
                                            const currentDurationLabel =
                                                durationHours === null
                                                    ? "-"
                                                    : formatHoursLabel(durationHours);
                                            const baselineChargeLabel = baselineSynth
                                                ? getChargeLabel(baselineSynth, {
                                                      manualBillableHours:
                                                          editBaseline!.manualBillableHours,
                                                      ignoreTravelOverrides: true,
                                                  })
                                                : "";
                                            const descTypeChanged = Boolean(
                                                editBaseline &&
                                                    entry.descType !== editBaseline.descType
                                            );
                                            const fromChanged = Boolean(
                                                editBaseline &&
                                                    formatTimeToMinutes(entry.timeFrom) !==
                                                        formatTimeToMinutes(
                                                            editBaseline.timeFrom
                                                        )
                                            );
                                            const toChanged = Boolean(
                                                editBaseline &&
                                                    formatTimeToMinutes(entry.timeTo) !==
                                                        formatTimeToMinutes(editBaseline.timeTo)
                                            );
                                            const durationChanged = Boolean(
                                                editBaseline &&
                                                    currentDurationLabel !== baselineDurationLabel
                                            );
                                            const chargeChanged = Boolean(
                                                editBaseline &&
                                                    normalizeMultilineCompare(
                                                        String(chargeLabel)
                                                    ) !==
                                                        normalizeMultilineCompare(
                                                            String(baselineChargeLabel)
                                                        )
                                            );
                                            const detailsChanged = Boolean(
                                                editBaseline &&
                                                    (entry.details ?? "").trim() !==
                                                        (editBaseline.details ?? "").trim()
                                            );
                                            const manualRoundedForEntry =
                                                manualBillableHoursByEntryId[entry.id];
                                            const chargeManualRoundedHighlight =
                                                entry.descType === "\uC791\uC5C5" &&
                                                isManualRoundedBillableFourOrEight(
                                                    manualRoundedForEntry
                                                );
                                            const chargeCellHighlightClass =
                                                chargeManualRoundedHighlight || chargeChanged;
                                            const isSameDateAsPrevious =
                                                index > 0 &&
                                                entries[index - 1]?.dateFrom === entry.dateFrom;
                                            const isDateGroupStart = !isSameDateAsPrevious;
                                            const dateBoundaryTopClass =
                                                isDateGroupStart && index > 0
                                                    ? "border-t-2 border-t-gray-800"
                                                    : "";
                                            const dateHeaderRedClass =
                                                !isSameDateAsPrevious &&
                                                isChargeHighlightDate(entry.dateFrom)
                                                    ? "font-semibold text-red-600"
                                                    : "";
                                            const descriptionText = [
                                                entry.details?.trim(),
                                                entry.note?.trim(),
                                            ]
                                                .filter(Boolean)
                                                .join("\n");
                                            const descriptionBadges =
                                                getTravelDescriptionBadges(entry);
                                            const travelEditorData =
                                                getTravelOverrideEditorData(entry);
                                            const editorKey = `full-group:${entry.id}`;
                                            const isEditorOpen =
                                                expandedEditorKey === editorKey;
                                            const isEditorRowVisible =
                                                isEditorOpen ||
                                                editorClosingKey === editorKey;
                                            const rowPink = datesMissingSkilledFitterRemark.has(
                                                entry.dateFrom
                                            );
                                            const remarkShellKey =
                                                entry.persons
                                                    ?.map((person) =>
                                                        getFullGroupRemarkEditorKey(
                                                            entry.id,
                                                            person
                                                        )
                                                    )
                                                    .find(
                                                        (k) =>
                                                            expandedRemarkKey === k ||
                                                            remarkClosingKey === k
                                                    ) ?? null;
                                            const selectedRemarkPerson =
                                                entry.persons?.find(
                                                    (person) =>
                                                        remarkShellKey ===
                                                        getFullGroupRemarkEditorKey(
                                                            entry.id,
                                                            person
                                                        )
                                                ) ?? null;
                                            const isRemarkEditorRowVisible =
                                                remarkShellKey !== null;

                                            const entryEditKey = `full-group:edit:${entry.id}`;
                                            const isEntryEditOpen =
                                                expandedEntryEditKey === entryEditKey;
                                            const isEntryEditRowVisible =
                                                isEntryEditOpen ||
                                                entryEditClosingKey === entryEditKey;

                                            const dbRowInteractive = Boolean(
                                                onDuplicateTimesheetEntry ||
                                                    onDeleteTimesheetEntry ||
                                                    onUpdateTimesheetEntry
                                            );
                                            const isTimesheetFocusedDateRow = Boolean(
                                                scrollToFullGroupDate &&
                                                    entryTouchesCalendarDay(
                                                        entry,
                                                        scrollToFullGroupDate
                                                    )
                                            );
                                            /** ???? ?? ??: ? ??? ?? + ?? ????? */
                                            const focusedBlockTrClass = isTimesheetFocusedDateRow
                                                ? "relative z-[1] -translate-y-px shadow-[0_1px_2px_rgba(15,23,42,0.05),0_4px_14px_-4px_rgba(15,23,42,0.07)] ring-1 ring-slate-900/[0.04]"
                                                : "";
                                            const rowSurfaceClass = rowPink
                                                ? isTimesheetFocusedDateRow
                                                    ? "align-top bg-pink-100"
                                                    : "align-top bg-pink-50"
                                                : isTimesheetFocusedDateRow
                                                  ? "align-top bg-slate-100"
                                                  : "align-top bg-white";
                                            const expandedRowSurfaceClass = rowPink
                                                ? isTimesheetFocusedDateRow
                                                    ? "bg-pink-100"
                                                    : "bg-pink-50"
                                                : isTimesheetFocusedDateRow
                                                  ? "bg-slate-100"
                                                  : "bg-slate-50/60";
                                            const dbRowHoverClass = dbRowInteractive
                                                ? rowPink
                                                    ? isTimesheetFocusedDateRow
                                                        ? "cursor-pointer transition-colors hover:bg-pink-200/85"
                                                        : "cursor-pointer transition-colors hover:bg-pink-100/90"
                                                    : isTimesheetFocusedDateRow
                                                      ? "cursor-pointer transition-colors hover:bg-slate-200/90"
                                                      : "cursor-pointer transition-colors hover:bg-gray-50"
                                                : "";

                                            const duplicatedStripeStyle =
                                                entry.clientDuplicated
                                                    ? {
                                                          backgroundImage:
                                                              DUPLICATED_ENTRY_ROW_STRIPE_IMAGE,
                                                      }
                                                    : undefined;

                                            return (
                                                <Fragment key={`full-group-${entry.id}-${index}`}>
                                                    <tr
                                                        data-full-group-entry-id={entry.id}
                                                        data-full-group-row-date={entry.dateFrom}
                                                        data-db-entry-row={
                                                            dbRowInteractive
                                                                ? "true"
                                                                : undefined
                                                        }
                                                        className={`${rowSurfaceClass} ${dbRowHoverClass} ${focusedBlockTrClass}`}
                                                        style={duplicatedStripeStyle}
                                                        onClick={
                                                            dbRowInteractive
                                                                ? (e) => {
                                                                      const el =
                                                                          e.target as HTMLElement;
                                                                      if (
                                                                          el.closest(
                                                                              "button"
                                                                          )
                                                                      ) {
                                                                          return;
                                                                      }
                                                                      if (
                                                                          el.closest(
                                                                              "[data-remark-person]"
                                                                          )
                                                                      ) {
                                                                          return;
                                                                      }
                                                                      if (
                                                                          el.closest(
                                                                              "[data-travel-override-badge]"
                                                                          )
                                                                      ) {
                                                                          return;
                                                                      }
                                                                      setDbEntryContextMenu(
                                                                          (prev) =>
                                                                              prev?.entryId ===
                                                                              entry.id
                                                                                  ? null
                                                                                  : {
                                                                                        x: e.clientX,
                                                                                        y: e.clientY,
                                                                                        entryId:
                                                                                            entry.id,
                                                                                    }
                                                                      );
                                                                  }
                                                                : undefined
                                                        }
                                                    >
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center ${dateBoundaryTopClass} ${dateHeaderRedClass}`}
                                                        >
                                                            {isSameDateAsPrevious ? "" : Number(month)}
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center ${dateBoundaryTopClass} ${dateHeaderRedClass}`}
                                                        >
                                                            {isSameDateAsPrevious ? "" : Number(dayOfMonth)}
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center ${dateBoundaryTopClass} ${dateHeaderRedClass}`}
                                                        >
                                                            {isSameDateAsPrevious
                                                                ? ""
                                                                : getWeekdayLabel(entry.dateFrom)}
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center whitespace-nowrap ${dateBoundaryTopClass}`}
                                                        >
                                                            <DescTypeBadge
                                                                value={entry.descType}
                                                                emphasizeChangedText={
                                                                    descTypeChanged
                                                                }
                                                            />
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center whitespace-nowrap ${dateBoundaryTopClass}`}
                                                        >
                                                            <span
                                                                className={
                                                                    fromChanged
                                                                        ? fieldEditedClass
                                                                        : undefined
                                                                }
                                                            >
                                                                {formatTimeToMinutes(
                                                                    entry.timeFrom
                                                                )}
                                                            </span>
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center whitespace-nowrap ${dateBoundaryTopClass}`}
                                                        >
                                                            <span
                                                                className={
                                                                    toChanged
                                                                        ? fieldEditedClass
                                                                        : undefined
                                                                }
                                                            >
                                                                {formatTimeToMinutes(entry.timeTo)}
                                                            </span>
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-center whitespace-nowrap ${dateBoundaryTopClass}`}
                                                        >
                                                            <span
                                                                className={
                                                                    durationChanged
                                                                        ? fieldEditedClass
                                                                        : undefined
                                                                }
                                                            >
                                                                {durationHours === null
                                                                    ? "-"
                                                                    : formatHoursLabel(
                                                                          durationHours
                                                                      )}
                                                            </span>
                                                        </td>
                                                        <td
                                                            className={`relative border-b border-r border-gray-200 px-3 py-2 text-center whitespace-pre-line ${dateBoundaryTopClass}`}
                                                        >
                                                            {workChargeBadgeDisplay ? (
                                                                <span
                                                                    className={
                                                                        workChargeBadgeDisplay.source ===
                                                                        "manual"
                                                                            ? "pointer-events-none absolute right-0.5 top-0 z-[1] -translate-y-1 rounded bg-blue-600 px-0.5 py-px text-[8px] font-bold leading-none text-white shadow-sm"
                                                                            : "pointer-events-none absolute right-0.5 top-0 z-[1] -translate-y-1 rounded bg-amber-500 px-0.5 py-px text-[9px] font-bold leading-none text-white shadow-sm"
                                                                    }
                                                                    aria-hidden="true"
                                                                >
                                                                    {workChargeBadgeDisplay.label}
                                                                </span>
                                                            ) : null}
                                                            <span
                                                                className={
                                                                    chargeCellHighlightClass
                                                                        ? `${fieldEditedClass} whitespace-pre-line inline-block`
                                                                        : "whitespace-pre-line inline-block"
                                                                }
                                                            >
                                                                {renderChargeLabelContent(
                                                                    entry,
                                                                    chargeLabel
                                                                )}
                                                            </span>
                                                        </td>
                                                        <td
                                                            className={`border-b border-r border-gray-200 px-3 py-2 text-gray-900 ${dateBoundaryTopClass}`}
                                                        >
                                                            <div className="flex flex-wrap-reverse items-start gap-x-3 gap-y-1">
                                                                <div className="min-w-[16rem] flex-1 basis-[16rem]">
                                                                    <EntryDescriptionWithOtherLineBadges
                                                                        text={descriptionText}
                                                                        className={
                                                                            detailsChanged
                                                                                ? "font-medium text-blue-700"
                                                                                : undefined
                                                                        }
                                                                    />
                                                                </div>
                                                                {descriptionBadges.length > 0 ? (
                                                                    <div className="ml-auto flex max-w-full shrink-0 flex-col items-end gap-1">
                                                                        {descriptionBadges.map(
                                                                            (badge) => (
                                                                                <TravelDescriptionBadge
                                                                                    key={badge.label}
                                                                                    label={badge.label}
                                                                                    emphasizeChangedText={
                                                                                        badge.isChanged
                                                                                    }
                                                                                    isActive={
                                                                                        isEditorOpen &&
                                                                                        travelEditorData?.direction ===
                                                                                            badge.direction
                                                                                    }
                                                                                    onClick={() =>
                                                                                        isEditorOpen
                                                                                            ? closeEditor()
                                                                                            : openEditor(
                                                                                                  editorKey
                                                                                              )
                                                                                    }
                                                                                />
                                                                            )
                                                                        )}
                                                                    </div>
                                                                ) : null}
                                                            </div>
                                                        </td>
                                                        <td
                                                            className={`border-b border-gray-200 px-3 py-2 whitespace-pre-wrap break-keep leading-5 text-gray-700 ${dateBoundaryTopClass}`}
                                                        >
                                                            {renderInteractiveRemarkPersons(
                                                                entry
                                                            )}
                                                        </td>
                                                    </tr>
                                                    {travelEditorData && isEditorRowVisible ? (
                                                        <tr
                                                            className={`${expandedRowSurfaceClass} ${focusedBlockTrClass}`}
                                                            style={duplicatedStripeStyle}
                                                        >
                                                            <td
                                                                colSpan={10}
                                                                className="overflow-hidden border-b border-gray-200 px-3 py-0"
                                                            >
                                                                <TravelOverrideEditorAnimatedShell
                                                                    editorKey={editorKey}
                                                                    isExpanded={isEditorOpen}
                                                                    isClosing={
                                                                        editorClosingKey ===
                                                                        editorKey
                                                                    }
                                                                >
                                                                    <div className="overflow-hidden">
                                                                        <div className="mb-3 flex items-center justify-end gap-2">
                                                                            <button
                                                                                type="button"
                                                                                onClick={() =>
                                                                                    onTravelChargeOverrideResetEntry(
                                                                                        entry.id
                                                                                    )
                                                                                }
                                                                                className="rounded-full px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                                                                            >
                                                                                {
                                                                                    "\uC7AC\uC124\uC815"
                                                                                }
                                                                            </button>
                                                                            <button
                                                                                type="button"
                                                                                onClick={closeEditor}
                                                                                className="rounded-full px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                                                                            >
                                                                                {"\uB2EB\uAE30"}
                                                                            </button>
                                                                        </div>
                                                                        <div className="grid gap-3 md:grid-cols-2">
                                                                            {renderTravelOverrideBox(
                                                                                entry,
                                                                                travelEditorData.homeLabel,
                                                                                travelEditorData.homePeople,
                                                                                "lodging",
                                                                                "home"
                                                                            )}
                                                                            {renderTravelOverrideBox(
                                                                                entry,
                                                                                travelEditorData.lodgingLabel,
                                                                                travelEditorData.lodgingPeople,
                                                                                "home",
                                                                                "lodging"
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                </TravelOverrideEditorAnimatedShell>
                                                            </td>
                                                        </tr>
                                                    ) : null}
                                                    {onUpdateTimesheetEntry &&
                                                    isEntryEditRowVisible ? (
                                                        <tr
                                                            className={`${expandedRowSurfaceClass} ${focusedBlockTrClass}`}
                                                        >
                                                            <td
                                                                colSpan={10}
                                                                className="overflow-hidden border-b border-gray-200 px-3 py-0"
                                                            >
                                                                <TravelOverrideEditorAnimatedShell
                                                                    editorKey={entryEditKey}
                                                                    isExpanded={isEntryEditOpen}
                                                                    isClosing={
                                                                        entryEditClosingKey ===
                                                                        entryEditKey
                                                                    }
                                                                    maxHeightClass="max-h-[96rem]"
                                                                >
                                                                    <TimesheetEntryEditorForm
                                                                        key={`${entry.id}-${timesheetEntryEditorRemountTickById[entry.id] ?? 0}`}
                                                                        entry={entry}
                                                                        contextEntries={
                                                                            fullGroupEntries
                                                                        }
                                                                        invoiceTimesheetPeople={
                                                                            invoiceTimesheetPeople
                                                                        }
                                                                        manualBillableHours={
                                                                            manualBillableHoursByEntryId[
                                                                                entry.id
                                                                            ]
                                                                        }
                                                                        manualBillableSplitHours={
                                                                            manualBillableSplitHoursByEntryId[
                                                                                entry.id
                                                                            ]
                                                                        }
                                                                        getDurationLabel={
                                                                            getDurationLabel
                                                                        }
                                                                        getChargeLabelForDraft={(
                                                                            draft
                                                                        ) =>
                                                                            getChargeLabel(
                                                                                draft,
                                                                                true
                                                                            )
                                                                        }
                                                                        isHolidayChargeDate={
                                                                            isChargeHighlightDate
                                                                        }
                                                                        onSave={
                                                                            onUpdateTimesheetEntry
                                                                        }
                                                                        onCancel={closeEntryEdit}
                                                                        onResetEntryToInitial={
                                                                            onResetSingleTimesheetEntryToInitial
                                                                        }
                                                                        remountTick={
                                                                            timesheetEntryEditorRemountTickById[
                                                                                entry.id
                                                                            ] ?? 0
                                                                        }
                                                                        formTitle={
                                                                            entry.clientDuplicated
                                                                                ? "\uBCF5\uC0AC \uC5D4\uD2B8\uB9AC \uD3B8\uC9D1"
                                                                                : "\uC5D4\uD2B8\uB9AC \uD3B8\uC9D1"
                                                                        }
                                                                    />
                                                                </TravelOverrideEditorAnimatedShell>
                                                            </td>
                                                        </tr>
                                                    ) : null}
                                                    {isRemarkEditorRowVisible ? (
                                                        <tr
                                                            className={`${expandedRowSurfaceClass} ${focusedBlockTrClass}`}
                                                            style={duplicatedStripeStyle}
                                                        >
                                                            <td
                                                                colSpan={10}
                                                                className="overflow-hidden border-b border-gray-200 px-3 py-0"
                                                            >
                                                                <div
                                                                    data-remark-editor="true"
                                                                    className="w-full"
                                                                >
                                                                    <TravelOverrideEditorAnimatedShell
                                                                        editorKey={
                                                                            remarkShellKey
                                                                        }
                                                                        isExpanded={
                                                                            expandedRemarkKey ===
                                                                            remarkShellKey
                                                                        }
                                                                        isClosing={
                                                                            remarkClosingKey ===
                                                                            remarkShellKey
                                                                        }
                                                                    >
                                                                        <div className="px-1 pt-1">
                                                                            <div
                                                                                className={`mb-3 flex items-center gap-2 ${
                                                                                    selectedRemarkPerson
                                                                                        ? "justify-between"
                                                                                        : "justify-end"
                                                                                }`}
                                                                            >
                                                                                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                                                                                    {selectedRemarkPerson ? (
                                                                                        <>
                                                                                            {onReplaceTimesheetEntryPerson ? (
                                                                                                <button
                                                                                                    type="button"
                                                                                                    className="max-w-full truncate text-left text-sm font-semibold text-gray-900 underline decoration-dotted decoration-gray-400 underline-offset-2 hover:text-blue-800"
                                                                                                    onClick={(e) => {
                                                                                                        e.stopPropagation();
                                                                                                        setRemarkPersonReplacePickerKey(
                                                                                                            (k) =>
                                                                                                                k ===
                                                                                                                remarkShellKey
                                                                                                                    ? null
                                                                                                                    : remarkShellKey
                                                                                                        );
                                                                                                    }}
                                                                                                >
                                                                                                    {
                                                                                                        selectedRemarkPerson
                                                                                                    }
                                                                                                </button>
                                                                                            ) : (
                                                                                                <div className="max-w-full truncate text-sm font-semibold text-gray-900">
                                                                                                    {
                                                                                                        selectedRemarkPerson
                                                                                                    }
                                                                                                </div>
                                                                                            )}
                                                                                            {remarkPersonReplacePickerKey ===
                                                                                                remarkShellKey &&
                                                                                            onReplaceTimesheetEntryPerson ? (
                                                                                                (() => {
                                                                                                    const replacePerson =
                                                                                                        onReplaceTimesheetEntryPerson;
                                                                                                    const entryPersonsForReplace =
                                                                                                        entry.persons ??
                                                                                                        [];
                                                                                                    const originalsForReplace =
                                                                                                        getOriginalTimesheetEntryPersons?.(
                                                                                                            entry.id
                                                                                                        ) ?? [];
                                                                                                    const selectedSlotIndex =
                                                                                                        entryPersonsForReplace.findIndex(
                                                                                                            (p) =>
                                                                                                                p ===
                                                                                                                selectedRemarkPerson
                                                                                                        );
                                                                                                    const originalPersonForReplacePicker =
                                                                                                        selectedSlotIndex >=
                                                                                                        0
                                                                                                            ? originalsForReplace[
                                                                                                                  selectedSlotIndex
                                                                                                              ] ??
                                                                                                              null
                                                                                                            : null;
                                                                                                    const replaceCandidates =
                                                                                                        getRemarkReplaceCandidates(
                                                                                                            {
                                                                                                                invoiceTimesheetPeople,
                                                                                                                entryPersons:
                                                                                                                    entryPersonsForReplace,
                                                                                                                selectedRemarkPerson,
                                                                                                                originalEntryPersons:
                                                                                                                    originalsForReplace,
                                                                                                                blockedPersons:
                                                                                                                    getConcurrentEntryPersons(
                                                                                                                        fullGroupEntries,
                                                                                                                        entry
                                                                                                                    ),
                                                                                                                staffSortMeta,
                                                                                                            }
                                                                                                        );
                                                                                                    return replaceCandidates.length >
                                                                                                        0 ? (
                                                                                                        <div className="flex max-w-full flex-wrap items-center gap-1 border-l border-gray-300 pl-2">
                                                                                                            {replaceCandidates.map(
                                                                                                                (name: string) => {
                                                                                                                    const isOriginalSlotButton =
                                                                                                                        originalPersonForReplacePicker !=
                                                                                                                            null &&
                                                                                                                        name ===
                                                                                                                            originalPersonForReplacePicker;
                                                                                                                    return (
                                                                                                                    <button
                                                                                                                        key={
                                                                                                                            name
                                                                                                                        }
                                                                                                                        type="button"
                                                                                                                        className={
                                                                                                                            isOriginalSlotButton
                                                                                                                                ? "shrink-0 rounded-full border border-green-600 bg-green-50 px-2 py-0.5 text-xs font-medium text-green-900 shadow-sm hover:bg-green-100"
                                                                                                                                : "shrink-0 rounded-full border border-gray-200 bg-white px-2 py-0.5 text-xs font-medium text-gray-800 shadow-sm hover:bg-gray-50"
                                                                                                                        }
                                                                                                                        onClick={(
                                                                                                                            e
                                                                                                                        ) => {
                                                                                                                            e.stopPropagation();
                                                                                                                            if (
                                                                                                                                !selectedRemarkPerson
                                                                                                                            ) {
                                                                                                                                return;
                                                                                                                            }
                                                                                                                            replacePerson(
                                                                                                                                {
                                                                                                                                    entryId:
                                                                                                                                        entry.id,
                                                                                                                                    fromPerson:
                                                                                                                                        selectedRemarkPerson,
                                                                                                                                    toPerson:
                                                                                                                                        name,
                                                                                                                                }
                                                                                                                            );
                                                                                                                            openRemarkEditor(
                                                                                                                                getFullGroupRemarkEditorKey(
                                                                                                                                    entry.id,
                                                                                                                                    name
                                                                                                                                )
                                                                                                                            );
                                                                                                                            setRemarkPersonReplacePickerKey(
                                                                                                                                null
                                                                                                                            );
                                                                                                                        }}
                                                                                                                    >
                                                                                                                        {name}
                                                                                                                    </button>
                                                                                                                    );
                                                                                                                }
                                                                                                            )}
                                                                                                        </div>
                                                                                                    ) : (
                                                                                                        <span className="text-xs text-gray-500">
                                                                                                            {
                                                                                                                "\uAD50\uCCB4\uD560 \uC778\uC6D0\uC744 \uC120\uD0DD\uD574 \uC8FC\uC138\uC694."
                                                                                                            }
                                                                                                        </span>
                                                                                                    );
                                                                                                })()
                                                                                            ) : null}
                                                                                        </>
                                                                                    ) : null}
                                                                                </div>
                                                                                <div className="flex shrink-0 items-center gap-2">
                                                                                    {selectedRemarkPerson &&
                                                                                    SKILLED_FITTER_NAME_SET.has(
                                                                                        selectedRemarkPerson
                                                                                    ) &&
                                                                                    (entry.persons ?? []).includes(
                                                                                        selectedRemarkPerson
                                                                                    ) &&
                                                                                    onSetEntryInvoiceSkilledFitter ? (
                                                                                        <button
                                                                                            type="button"
                                                                                            aria-pressed={Boolean(
                                                                                                isInvoiceEffectiveSkilledFitter?.(
                                                                                                    entry.id,
                                                                                                    entry.dateFrom,
                                                                                                    selectedRemarkPerson
                                                                                                )
                                                                                            )}
                                                                                            aria-label={
                                                                                                isInvoiceEffectiveSkilledFitter?.(
                                                                                                    entry.id,
                                                                                                    entry.dateFrom,
                                                                                                    selectedRemarkPerson
                                                                                                )
                                                                                                    ? "Skilled 끄기"
                                                                                                    : "Skilled 켜기"
                                                                                            }
                                                                                            onClick={(e) => {
                                                                                                e.stopPropagation();
                                                                                                const isEntrySkilledOn =
                                                                                                    Boolean(
                                                                                                        isInvoiceEffectiveSkilledFitter?.(
                                                                                                            entry.id,
                                                                                                            entry.dateFrom,
                                                                                                            selectedRemarkPerson
                                                                                                        )
                                                                                                    );
                                                                                                onSetEntryInvoiceSkilledFitter(
                                                                                                    entry.id,
                                                                                                    selectedRemarkPerson,
                                                                                                    !isEntrySkilledOn
                                                                                                );
                                                                                            }}
                                                                                            className={[
                                                                                                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                                                                                                isInvoiceEffectiveSkilledFitter?.(
                                                                                                    entry.id,
                                                                                                    entry.dateFrom,
                                                                                                    selectedRemarkPerson
                                                                                                )
                                                                                                    ? "border-blue-500 bg-blue-50 text-blue-900 hover:bg-blue-100"
                                                                                                    : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50",
                                                                                            ].join(" ")}
                                                                                        >
                                                                                            <span>Skilled</span>
                                                                                            <span
                                                                                                className={
                                                                                                    isInvoiceEffectiveSkilledFitter?.(
                                                                                                        entry.id,
                                                                                                        entry.dateFrom,
                                                                                                        selectedRemarkPerson
                                                                                                    )
                                                                                                        ? "text-blue-700"
                                                                                                        : "text-gray-500"
                                                                                                }
                                                                                            >
                                                                                                {isInvoiceEffectiveSkilledFitter?.(
                                                                                                    entry.id,
                                                                                                    entry.dateFrom,
                                                                                                    selectedRemarkPerson
                                                                                                )
                                                                                                    ? "On"
                                                                                                    : "Off"}
                                                                                            </span>
                                                                                        </button>
                                                                                    ) : null}
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={
                                                                                            closeRemarkEditor
                                                                                        }
                                                                                        className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                                                                                    >
                                                                                        {"\uB2EB\uAE30"}
                                                                                    </button>
                                                                                </div>
                                                                            </div>
                                                                            {selectedRemarkPerson ? (
                                                                                <div className="pb-3">
                                                                                    {renderRemarkPersonHistory(
                                                                                        entry,
                                                                                        selectedRemarkPerson
                                                                                    )}
                                                                                </div>
                                                                            ) : null}
                                                                        </div>
                                                                    </TravelOverrideEditorAnimatedShell>
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    ) : null}
                                                </Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                                );
                            })()
                        )}
                    </div>

                    {(() => {
                        const scoped = scopeDeletedEntriesForInvoiceDateGroupPanel(
                            deletedEntries,
                            fullGroupEntries,
                            panelCalendarDates
                        );
                        if (scoped.length === 0) {
                            return null;
                        }
                        return (
                            <div className="mt-4">
                                <details className="rounded-xl border border-gray-200 bg-white">
                                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
                                        <span className="flex min-w-0 flex-1 items-center gap-2">
                                            {"\uC0AD\uC81C\uB41C \uC5D4\uD2B8\uB9AC"}{" "}
                                            <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">
                                                {scoped.length}
                                            </span>
                                        </span>
                                        {onRestoreAllDeletedTimesheetEntriesInScope &&
                                        scoped.length > 0 ? (
                                            <button
                                                type="button"
                                                className="shrink-0 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-800 transition-colors hover:bg-gray-50"
                                                onClick={(ev) => {
                                                    ev.preventDefault();
                                                    ev.stopPropagation();
                                                    onRestoreAllDeletedTimesheetEntriesInScope(
                                                        scoped.map((x) => x.id)
                                                    );
                                                }}
                                            >
                                                {"\uBAA8\uB450 \uBCF5\uC6D0"}
                                            </button>
                                        ) : null}
                                    </summary>
                                    <div className="border-t border-gray-200 px-4 py-3">
                                        <div className="space-y-2">
                                            {scoped.map((e) => (
                                                <div
                                                    key={`deleted-${e.id}`}
                                                    className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2"
                                                >
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="text-xs font-semibold text-gray-900">
                                                            #{e.id} {"\u00B7"} {e.descType}
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <div className="text-xs text-gray-600">
                                                                {e.dateFrom}{" "}
                                                                {e.timeFrom || "--:--"} ~{" "}
                                                                {e.timeTo || "--:--"}
                                                            </div>
                                                            {onRestoreDeletedTimesheetEntry ? (
                                                                <button
                                                                    type="button"
                                                                    className="shrink-0 rounded-md border border-gray-300 bg-white px-2 py-0.5 text-xs font-medium text-gray-800 transition-colors hover:bg-gray-100"
                                                                    onClick={(ev) => {
                                                                        ev.preventDefault();
                                                                        ev.stopPropagation();
                                                                        onRestoreDeletedTimesheetEntry(
                                                                            e.id
                                                                        );
                                                                    }}
                                                                >
                                                                    {"\uBCF5\uC6D0"}
                                                                </button>
                                                            ) : null}
                                                        </div>
                                                    </div>
                                                    <div className="mt-1 text-xs text-gray-700">
                                                        {sortPeopleByRoleAndJoinDate(
                                                            e.persons ?? [],
                                                            staffSortMeta
                                                        ).join(", ") ||
                                                            "\uC778\uC6D0 \uC5C6\uC74C"}
                                                    </div>
                                                    {e.details ? (
                                                        <div className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-700">
                                                            {e.details}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </details>
                            </div>
                        );
                    })()}
                </div>
            </div>
        </aside>,
        document.body
            )}
            {dbEntryMenuPortal}
            <BaseModal
                isOpen={roundedBillableConfirm !== null}
                onClose={() => setRoundedBillableConfirm(null)}
                title={
                    roundedBillableConfirm?.hours === 8
                        ? "8h 청구"
                        : "4h 청구"
                }
                maxWidth="max-w-4xl"
                footer={
                    <>
                        <button
                            type="button"
                            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                            onClick={() => setRoundedBillableConfirm(null)}
                        >
                            취소
                        </button>
                        <button
                            type="button"
                            className="rounded-full bg-gray-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-800"
                            onClick={() => {
                                if (!roundedBillableConfirm) {
                                    return;
                                }
                                applyWorkManualBillableHoursForEntryId(
                                    roundedBillableConfirm.entryId,
                                    roundedBillableConfirm.hours
                                );
                                setRoundedBillableConfirm(null);
                            }}
                        >
                            적용
                        </button>
                    </>
                }
            >
                {roundedBillableMoneyPreview ? (
                    <div className="grid max-h-[min(70vh,30rem)] grid-cols-2 gap-5 overflow-y-auto pr-1 text-sm text-gray-800">
                        <div className="flex h-full flex-col">
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Before
                            </p>
                            <div className="space-y-2">
                                {roundedBillableMoneyPreview.beforeRows.length ===
                                0 ? (
                                    <p className="text-xs text-gray-500">
                                        표시할 청구 시간 구간이 없습니다.
                                    </p>
                                ) : (
                                    roundedBillableMoneyPreview.beforeRows.map(
                                        (row) => (
                                            <div
                                                key={`b-${row.labelKo}`}
                                                className="rounded-md border border-gray-100 bg-slate-50/80 px-3 py-2 text-xs"
                                            >
                                                <div className="font-medium text-gray-900">
                                                    {row.labelKo}: {row.hours}h
                                                </div>
                                                <div className="mt-1 text-gray-700">
                                                    Skilled Fitter:{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.unitSkilledKrw
                                                    )}{" "}
                                                    × {row.hours}h ×{" "}
                                                    {
                                                        roundedBillableMoneyPreview
                                                            .tier.skilled
                                                    }명{" "}
                                                    →{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.skilledKrw
                                                    )}
                                                </div>
                                                <div className="text-gray-700">
                                                    Fitter:{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.unitFitterKrw
                                                    )}{" "}
                                                    × {row.hours}h ×{" "}
                                                    {
                                                        roundedBillableMoneyPreview
                                                            .tier.fitter
                                                    }명{" "}
                                                    →{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.fitterKrw
                                                    )}
                                                </div>
                                            </div>
                                        )
                                    )
                                )}
                            </div>
                            <div className="mt-auto space-y-1 border-t border-gray-200 pt-3 text-xs">
                                <div className="flex justify-between gap-4 font-medium text-gray-900">
                                    <span>Skilled Fitter</span>
                                    <span className="tabular-nums">
                                        {formatInvoiceManpowerKrw(
                                            roundedBillableMoneyPreview
                                                .beforeTotals.skilled
                                        )}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4 font-medium text-gray-900">
                                    <span>Fitter</span>
                                    <span className="tabular-nums">
                                        {formatInvoiceManpowerKrw(
                                            roundedBillableMoneyPreview
                                                .beforeTotals.fitter
                                        )}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4 border-t border-gray-200 pt-2 font-semibold text-gray-900">
                                    <span>Total</span>
                                    <span className="tabular-nums">
                                        {formatInvoiceManpowerKrw(
                                            roundedBillableMoneyPreview
                                                .beforeTotals.total
                                        )}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="flex h-full flex-col">
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                After
                            </p>
                            <div className="space-y-2">
                                {roundedBillableMoneyPreview.afterRows.length ===
                                0 ? (
                                    <p className="text-xs text-gray-500">
                                        표시할 청구 시간 구간이 없습니다.
                                    </p>
                                ) : (
                                    roundedBillableMoneyPreview.afterRows.map(
                                        (row) => (
                                            <div
                                                key={`a-${row.labelKo}`}
                                                className="rounded-md border border-gray-100 bg-slate-50/80 px-3 py-2 text-xs"
                                            >
                                                <div className="font-medium text-gray-900">
                                                    {row.labelKo}: {row.hours}h
                                                </div>
                                                <div className="mt-1 text-gray-700">
                                                    Skilled Fitter:{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.unitSkilledKrw
                                                    )}{" "}
                                                    × {row.hours}h ×{" "}
                                                    {
                                                        roundedBillableMoneyPreview
                                                            .tier.skilled
                                                    }명{" "}
                                                    →{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.skilledKrw
                                                    )}
                                                </div>
                                                <div className="text-gray-700">
                                                    Fitter:{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.unitFitterKrw
                                                    )}{" "}
                                                    × {row.hours}h ×{" "}
                                                    {
                                                        roundedBillableMoneyPreview
                                                            .tier.fitter
                                                    }명{" "}
                                                    →{" "}
                                                    {formatInvoiceManpowerKrw(
                                                        row.fitterKrw
                                                    )}
                                                </div>
                                            </div>
                                        )
                                    )
                                )}
                            </div>
                            <div className="mt-auto space-y-1 border-t border-gray-200 pt-3 text-xs">
                                <div className="flex justify-between gap-4 font-medium text-gray-900">
                                    <span>Skilled Fitter</span>
                                    <span className="tabular-nums">
                                        {formatInvoiceManpowerKrw(
                                            roundedBillableMoneyPreview
                                                .afterTotals.skilled
                                        )}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4 font-medium text-gray-900">
                                    <span>Fitter</span>
                                    <span className="tabular-nums">
                                        {formatInvoiceManpowerKrw(
                                            roundedBillableMoneyPreview
                                                .afterTotals.fitter
                                        )}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4 border-t border-gray-200 pt-2 font-semibold text-gray-900">
                                    <span>Total</span>
                                    <span className="tabular-nums">
                                        {formatInvoiceManpowerKrw(
                                            roundedBillableMoneyPreview
                                                .afterTotals.total
                                        )}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                ) : (
                    <p className="text-sm leading-relaxed text-gray-700">
                        금액 미리보기를 불러오지 못했습니다. 작업 엔트리와
                        일정 정보를 확인해 주세요.
                    </p>
                )}
                {roundedBillableAdjacentWorkMessage ? (
                    <p className="mt-4 text-center text-sm font-medium leading-relaxed text-amber-700">
                        {roundedBillableAdjacentWorkMessage}
                    </p>
                ) : null}
            </BaseModal>
            <BaseModal
                isOpen={datePersonnelEditModal !== null}
                onClose={() => setDatePersonnelEditModal(null)}
                title={
                    datePersonnelEditModal
                        ? `${formatYmdAsMdLabel(datePersonnelEditModal.dateFromYmd) ?? datePersonnelEditModal.dateFromYmd} \uC778\uC6D0\uC218\uC815`
                        : ""
                }
                maxWidth="max-w-4xl"
                footer={
                    <>
                        <button
                            type="button"
                            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                            onClick={() => setDatePersonnelEditModal(null)}
                        >
                            취소
                        </button>
                        <button
                            type="button"
                            className="rounded-full bg-gray-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-800"
                            onClick={() => setDatePersonnelEditModal(null)}
                        >
                            확인
                        </button>
                    </>
                }
            >
                {datePersonnelEditModal ? (
                    <div className="space-y-3 text-sm text-gray-800">
                        <p className="text-xs text-gray-500">
                            기존인원과 교체인원을 각각 한 명씩 누르면, 그 날짜
                            (시작일 기준) 엔트리에서만 이름이 바뀝니다.
                        </p>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="flex min-h-0 flex-col">
                                <p className="mb-2 text-xs font-semibold tracking-wide text-gray-600">
                                    기존인원
                                </p>
                                <div className="max-h-[min(45vh,18rem)] space-y-1.5 overflow-y-auto rounded-xl border border-gray-100 bg-slate-50/70 p-2">
                                    {existingPersonNamesOnDate.length === 0 ? (
                                        <p className="px-2 py-3 text-xs text-gray-500">
                                            해당 날짜에 배정된 인원이 없습니다.
                                        </p>
                                    ) : (
                                        existingPersonNamesOnDate.map(
                                            (name) => (
                                                <button
                                                    key={name}
                                                    type="button"
                                                    className={`block w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                                                        personnelDateSwapPickLeft ===
                                                        name
                                                            ? "bg-gray-900 text-white ring-2 ring-gray-900 ring-offset-2"
                                                            : "bg-white text-gray-900 hover:bg-gray-100"
                                                    }`}
                                                    disabled={
                                                        !onSwapPersonsForInvoiceDate
                                                    }
                                                    onClick={() => {
                                                        if (
                                                            !onSwapPersonsForInvoiceDate
                                                        ) {
                                                            return;
                                                        }
                                                        if (
                                                            personnelDateSwapPickRight
                                                        ) {
                                                            onSwapPersonsForInvoiceDate(
                                                                {
                                                                    dateYmd:
                                                                        datePersonnelEditModal.dateFromYmd,
                                                                    fromPerson:
                                                                        name,
                                                                    toPerson:
                                                                        personnelDateSwapPickRight,
                                                                }
                                                            );
                                                            setPersonnelDateSwapPickLeft(
                                                                null
                                                            );
                                                            setPersonnelDateSwapPickRight(
                                                                null
                                                            );
                                                        } else {
                                                            setPersonnelDateSwapPickLeft(
                                                                name
                                                            );
                                                            setPersonnelDateSwapPickRight(
                                                                null
                                                            );
                                                        }
                                                    }}
                                                >
                                                    {name}
                                                </button>
                                            )
                                        )
                                    )}
                                </div>
                            </div>
                            <div className="flex min-h-0 flex-col">
                                <p className="mb-2 text-xs font-semibold tracking-wide text-gray-600">
                                    교체인원
                                </p>
                                <div className="max-h-[min(45vh,18rem)] space-y-1.5 overflow-y-auto rounded-xl border border-gray-100 bg-slate-50/70 p-2">
                                    {replacementPersonNames.length === 0 ? (
                                        <p className="px-2 py-3 text-xs text-gray-500">
                                            인보이스 인원 중 여기에 표시할 교체
                                            후보가 없습니다.
                                        </p>
                                    ) : (
                                        replacementPersonNames.map((name) => (
                                            <button
                                                key={name}
                                                type="button"
                                                className={`block w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                                                    personnelDateSwapPickRight ===
                                                    name
                                                        ? "bg-gray-900 text-white ring-2 ring-gray-900 ring-offset-2"
                                                        : "bg-white text-gray-900 hover:bg-gray-100"
                                                }`}
                                                disabled={
                                                    !onSwapPersonsForInvoiceDate
                                                }
                                                onClick={() => {
                                                    if (
                                                        !onSwapPersonsForInvoiceDate
                                                    ) {
                                                        return;
                                                    }
                                                    if (
                                                        personnelDateSwapPickLeft
                                                    ) {
                                                        onSwapPersonsForInvoiceDate(
                                                            {
                                                                dateYmd:
                                                                    datePersonnelEditModal.dateFromYmd,
                                                                fromPerson:
                                                                    personnelDateSwapPickLeft,
                                                                toPerson:
                                                                    name,
                                                            }
                                                        );
                                                        setPersonnelDateSwapPickLeft(
                                                            null
                                                        );
                                                        setPersonnelDateSwapPickRight(
                                                            null
                                                        );
                                                    } else {
                                                        setPersonnelDateSwapPickRight(
                                                            name
                                                        );
                                                        setPersonnelDateSwapPickLeft(
                                                            null
                                                        );
                                                    }
                                                }}
                                            >
                                                {name}
                                            </button>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                ) : null}
            </BaseModal>
        </>
    );
}
