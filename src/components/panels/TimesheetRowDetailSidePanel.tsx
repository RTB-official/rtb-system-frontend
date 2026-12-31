import {
    Fragment,
    useCallback,
    useEffect,
    useLayoutEffect,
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
    getWorkEntryAutoBillableTotalHours,
    isManualRoundedBillableFourOrEight,
    sumClusterWorkBillableHours,
    type WorkEntryClusterable,
} from "../../utils/workEntryBillableHours";
import {
    getGangdongHomeLegHours,
    getGangdongViaHomeDirection,
    isGangdongHomeLeg,
    parseTravelRoutePlaces,
    personUsesSiteFixedHoursWithHomeBadge,
    resolveMoveEndpointBadge,
} from "../../utils/travelRouteParse";

interface TimesheetRowDetailSidePanelProps {
    isOpen: boolean;
    onClose: () => void;
    sectionTitle: string;
    selectedPersons: string[];
    day: string;
    dateFormatted: string;
    timeFrom: string;
    timeTo: string;
    description: string;
    sourceEntries: Array<{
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
    }>;
    groupSourceEntries: Array<{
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
    }>;
    previousWorkLocations: Record<string, string[]>;
    nextWorkLocations: Record<string, string[]>;
    /** 인보이스 페이지와 동일: 공휴일(행정 API·캘린더 키워드). 주말은 별도 판별. */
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
    onTravelChargeOverrideMoveAll?: (
        entryId: number,
        people: string[],
        target: "home" | "lodging"
    ) => void;
    requiredSkilledFittersInRemarks: string[];
    personVesselHistoryByPerson: Record<
        string,
        Array<{
            date: string;
            vessels: string[];
        }>
    >;
    invoiceTimesheetPeople?: string[];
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
    onReplaceTimesheetEntryPerson?: (args: {
        entryId: number;
        fromPerson: string;
        toPerson: string;
    }) => void;
    /** 엔트리별 수동 청구시간(시) — 비어 있으면 자동 계산 */
    manualBillableHoursByEntryId?: Record<number, number>;
    manualBillableSplitHoursByEntryId?: Record<
        number,
        {
            weekdayNormal: number;
            weekdayAfter: number;
            weekendNormal: number;
            weekendAfter: number;
        }
    >;
    /** 인보이스 페이지에서 삭제한 엔트리 목록(조회용) */
    deletedEntries?: Array<{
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
    }>;
    onRestoreDeletedTimesheetEntry?: (entryId: number) => void;
    onRestoreAllDeletedTimesheetEntriesInScope?: (entryIds: number[]) => void;
    /** 타임시트 행 YYYY-MM-DD — 내 엔트리만 모두 삭제해도 삭제 목록 스코프 유지 */
    timesheetRowCalendarDate?: string;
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

const GANGDONG_FACTORY = "강동동 공장";

/** 복사(clientDuplicated) 엔트리 행 배경 — 기본 색 위에 아주 연한 빗금만 얹음 */
const DUPLICATED_ENTRY_ROW_STRIPE_IMAGE =
    "repeating-linear-gradient(135deg, transparent 0px, transparent 6px, rgba(15, 23, 42, 0.08) 6px, rgba(15, 23, 42, 0.08) 7px)";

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
    entry: Pick<
        TimesheetRowDetailSidePanelProps["sourceEntries"][number],
        "dateFrom" | "timeFrom"
    >
): number | null => {
    if (!entry.dateFrom || !entry.timeFrom) {
        return null;
    }

    const time = toDateSafe(entry.dateFrom, entry.timeFrom).getTime();
    return Number.isNaN(time) ? null : time;
};

const getEntryEndTime = (
    entry: Pick<
        TimesheetRowDetailSidePanelProps["sourceEntries"][number],
        "dateTo" | "timeTo"
    >
): number | null => {
    if (!entry.dateTo || !entry.timeTo) {
        return null;
    }

    const time = toDateSafe(entry.dateTo, entry.timeTo).getTime();
    return Number.isNaN(time) ? null : time;
};

const getEntryTimeRange = (
    entry: TimesheetRowDetailSidePanelProps["sourceEntries"][number]
) => {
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
    entries: TimesheetRowDetailSidePanelProps["sourceEntries"],
    currentEntry: TimesheetRowDetailSidePanelProps["sourceEntries"][number]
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

function normalizeLocationName(value: string | null | undefined): string {
    if (!value) return "";

    const normalized = value.trim();
    if (!normalized) return "";

    if (normalized === "HHI") return "HD중공업(해양)";
    if (normalized === "HMD") return "HD미포";
    if (normalized === "HSHI") return "HD삼호";

    return normalized;
}

function getFinalDestination(
    entry: TimesheetRowDetailSidePanelProps["sourceEntries"][number]
): string {
    const moveTo = entry.moveTo?.trim();
    if (moveTo) {
        return moveTo;
    }

    const parsed = parseTravelRoutePlaces(entry.details ?? "");
    if (parsed) {
        return parsed.destination;
    }

    return (entry.details ?? "").replace(/\s*이동\.?\s*$/, "").trim();
}

function getTravelEntryOrigin(
    entry: TimesheetRowDetailSidePanelProps["sourceEntries"][number]
): string {
    const moveFrom = entry.moveFrom?.trim();
    if (moveFrom) {
        return moveFrom;
    }

    const parsed = parseTravelRoutePlaces(entry.details ?? "");
    if (parsed) {
        return parsed.origin;
    }

    return (entry.details ?? "").replace(/\s*이동\.?\s*$/, "").trim();
}

function sortEntriesByStart(
    entries: TimesheetRowDetailSidePanelProps["sourceEntries"]
) {
    return [...entries].sort((a, b) => {
        const aStart = getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
        const bStart = getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
        return aStart - bStart;
    });
}

/** 인보이스 단일 행과 동일: 선행 이동·말미 이동이 강동동 공장에서 맞물리면 해당 이동들 청구 0 */
function getZeroBillingTravelIdsForRowScopedEntries(
    entries: TimesheetRowDetailSidePanelProps["sourceEntries"]
): Set<number> {
    const sorted = sortEntriesByStart(entries);
    let i = 0;
    while (i < sorted.length && sorted[i].descType === "이동") {
        i += 1;
    }
    const before = sorted.slice(0, i);
    let j = sorted.length - 1;
    while (j >= i && sorted[j].descType === "이동") {
        j -= 1;
    }
    const after = sorted.slice(j + 1);

    const lastBefore = before[before.length - 1];
    const firstAfter = after[0];
    const factory = normalizeLocationName(GANGDONG_FACTORY);

    if (
        !lastBefore ||
        !firstAfter ||
        normalizeLocationName(getFinalDestination(lastBefore)) !== factory ||
        normalizeLocationName(getTravelEntryOrigin(firstAfter)) !== factory
    ) {
        return new Set();
    }

    return new Set(
        [...before, ...after].filter((e) => e.descType === "이동").map((e) => e.id)
    );
}

/** 전체 일자 그룹: 인당 작업 블록마다 동일 규칙 적용 */
function getZeroBillingTravelIdsForGroupEntries(
    entries: TimesheetRowDetailSidePanelProps["groupSourceEntries"]
): Set<number> {
    if (entries.length === 0) {
        return new Set();
    }

    const asSource = entries as TimesheetRowDetailSidePanelProps["sourceEntries"];
    const allPersons = new Set(asSource.flatMap((e) => e.persons ?? []));
    const result = new Set<number>();
    const factory = normalizeLocationName(GANGDONG_FACTORY);

    for (const person of allPersons) {
        const personEntries = sortEntriesByStart(
            asSource.filter((e) => (e.persons ?? []).includes(person))
        );
        let i = 0;
        while (i < personEntries.length) {
            const beforeStart = i;
            while (i < personEntries.length && personEntries[i].descType === "이동") {
                i += 1;
            }
            const before = personEntries.slice(beforeStart, i);
            if (i >= personEntries.length) {
                break;
            }
            while (
                i < personEntries.length &&
                personEntries[i].descType !== "이동"
            ) {
                i += 1;
            }
            const afterStart = i;
            while (i < personEntries.length && personEntries[i].descType === "이동") {
                i += 1;
            }
            const after = personEntries.slice(afterStart, i);

            const lastBefore = before[before.length - 1];
            const firstAfter = after[0];
            if (
                lastBefore &&
                firstAfter &&
                normalizeLocationName(getFinalDestination(lastBefore)) === factory &&
                normalizeLocationName(getTravelEntryOrigin(firstAfter)) === factory
            ) {
                before
                    .filter((e) => e.descType === "이동")
                    .forEach((e) => result.add(e.id));
                after
                    .filter((e) => e.descType === "이동")
                    .forEach((e) => result.add(e.id));
            }
        }
    }

    return result;
}

interface PanelDisplayData {
    sectionTitle: string;
    selectedPersons: string[];
    day: string;
    dateFormatted: string;
    timeFrom: string;
    timeTo: string;
    description: string;
    sourceEntries: TimesheetRowDetailSidePanelProps["sourceEntries"];
    groupSourceEntries: TimesheetRowDetailSidePanelProps["groupSourceEntries"];
    timesheetRowCalendarDate: string;
}

function scopeDeletedEntriesForInvoiceRowPanel(
    deleted: NonNullable<TimesheetRowDetailSidePanelProps["deletedEntries"]>,
    source: TimesheetRowDetailSidePanelProps["sourceEntries"],
    group: TimesheetRowDetailSidePanelProps["groupSourceEntries"],
    rowCalendarDate: string | undefined
) {
    const datesFromRemaining = new Set(
        [...source, ...group].flatMap((e) =>
            [e.dateFrom, e.dateTo].filter(Boolean)
        )
    );
    const rowCal = rowCalendarDate?.trim();
    return deleted.filter((e) => {
        if (e.clientDuplicated === true) {
            return false;
        }
        if (datesFromRemaining.has(e.dateFrom)) {
            return true;
        }
        if (rowCal && (e.dateFrom === rowCal || e.dateTo === rowCal)) {
            return true;
        }
        if (!rowCal && datesFromRemaining.size === 0) {
            return true;
        }
        return false;
    });
}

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

function DescTypeBadge({
    value,
    emphasizeChangedText,
}: {
    value: string;
    emphasizeChangedText?: boolean;
}) {
    const bgRing =
        value === "이동"
            ? "bg-lime-100 ring-lime-200"
            : value === "작업"
              ? "bg-sky-100 ring-sky-200"
              : value === "대기"
                ? "bg-orange-100 ring-orange-200"
                : "bg-gray-100 ring-gray-200";
    const textColor = emphasizeChangedText
        ? "border-2 border-blue-500 text-blue-800"
        : value === "이동"
          ? "text-lime-800"
          : value === "작업"
            ? "text-sky-800"
            : value === "대기"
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
    if (!label.includes("→")) {
        return label;
    }
    const parts = label.split("→");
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
                    →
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
        return target === "home" ? "자택→ " : "숙소→ ";
    }

    return target === "home" ? "→자택" : "→숙소";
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
    const isHome = label.includes("자택");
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

export default function TimesheetRowDetailSidePanel({
    isOpen,
    onClose,
    sectionTitle,
    selectedPersons,
    day,
    dateFormatted,
    timeFrom,
    timeTo,
    description,
    sourceEntries,
    groupSourceEntries,
    previousWorkLocations,
    nextWorkLocations,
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
    manualBillableHoursByEntryId = {},
    manualBillableSplitHoursByEntryId = {},
    deletedEntries = [],
    onRestoreDeletedTimesheetEntry,
    onRestoreAllDeletedTimesheetEntriesInScope,
    timesheetRowCalendarDate = "",
    isInvoiceEffectiveSkilledFitter,
    getEntryInvoiceSkilledFitterDesignation,
    onSetEntryInvoiceSkilledFitter,
}: TimesheetRowDetailSidePanelProps) {
    useSidePanelHistory(isOpen, onClose);
    const staffSortMeta = useStaffSortMeta();
    const panelRef = useRef<HTMLElement | null>(null);
    const scrollBodyRef = useRef<HTMLDivElement | null>(null);
    const [expandedEditorKey, setExpandedEditorKey] = useState<string | null>(null);
    const [editorClosingKey, setEditorClosingKey] = useState<string | null>(null);
    const expandedEditorKeyRef = useRef<string | null>(null);
    expandedEditorKeyRef.current = expandedEditorKey;
    const closeEditorTimerRef = useRef<number | null>(null);

    const [expandedRemarkKey, setExpandedRemarkKey] = useState<string | null>(null);
    const [remarkClosingKey, setRemarkClosingKey] = useState<string | null>(null);
    const [remarkPersonReplacePickerKey, setRemarkPersonReplacePickerKey] = useState<
        string | null
    >(null);
    const expandedRemarkKeyRef = useRef<string | null>(null);
    expandedRemarkKeyRef.current = expandedRemarkKey;
    const closeRemarkTimerRef = useRef<number | null>(null);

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

    const ensureExpandedEditorVisible = useCallback((editorKey: string) => {
        const body = scrollBodyRef.current;
        if (!body) return;

        const escapedKey =
            typeof CSS !== "undefined" && typeof CSS.escape === "function"
                ? CSS.escape(editorKey)
                : editorKey.replace(/"/g, '\\"');
        const editorEl = body.querySelector<HTMLElement>(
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
        if (closeRemarkTimerRef.current != null) {
            window.clearTimeout(closeRemarkTimerRef.current);
            closeRemarkTimerRef.current = null;
        }
        setRemarkClosingKey(null);
        setExpandedRemarkKey(key);
    }, [dismissTravelEditorImmediate]);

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
        if (closeEditorTimerRef.current != null) {
            window.clearTimeout(closeEditorTimerRef.current);
            closeEditorTimerRef.current = null;
        }
        setEditorClosingKey(null);
        setExpandedEditorKey(key);
    }, []);

    const [displayData, setDisplayData] = useState<PanelDisplayData>({
        sectionTitle,
        selectedPersons,
        day,
        dateFormatted,
        timeFrom,
        timeTo,
        description,
        sourceEntries,
        groupSourceEntries,
        timesheetRowCalendarDate,
    });

    const patchDisplayDataEntryPersons = useCallback(
        (entryId: number, fromPerson: string, toPerson: string) => {
            const patchEntry = (
                entry: TimesheetRowDetailSidePanelProps["sourceEntries"][number]
            ) =>
                entry.id !== entryId
                    ? entry
                    : {
                          ...entry,
                          persons: (entry.persons ?? []).map((person) =>
                              person === fromPerson ? toPerson : person
                          ),
                      };

            setDisplayData((prev) => ({
                ...prev,
                sourceEntries: prev.sourceEntries.map(patchEntry),
                groupSourceEntries: prev.groupSourceEntries.map(patchEntry),
            }));
        },
        []
    );

    const getTravelChargeOverrideKey = (entryId: number, person: string) =>
        `${entryId}:${person}`;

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

    const renderSourceEntriesTable = (
        title: string,
        _subtitle: string,
        entriesData: TimesheetRowDetailSidePanelProps["sourceEntries"],
        highlightedEntryIds: Set<number> = new Set(),
        zeroBillingScope: "row" | "group" = "row"
    ) => {
        const travelChargeContextEntries =
            zeroBillingScope === "group"
                ? entriesData
                : displayData.groupSourceEntries.length > 0
                  ? (displayData.groupSourceEntries as TimesheetRowDetailSidePanelProps["sourceEntries"])
                  : entriesData;
        const zeroBillingTravelIds =
            zeroBillingScope === "row"
                ? getZeroBillingTravelIdsForRowScopedEntries(entriesData)
                : getZeroBillingTravelIdsForGroupEntries(
                      entriesData as TimesheetRowDetailSidePanelProps["groupSourceEntries"]
                  );
        const datesMissingSkilledFitterRemark =
            getDatesMissingSkilledFitterRemark(
                entriesData,
                requiredSkilledFittersInRemarks
            );

        const getSourceTableRemarkEditorKey = (
            entryId: number,
            person: string
        ) => `${title}:remark:${entryId}:${person}`;

        const getRemarkPersonHistoryNeighbors = (
            entry: (typeof entriesData)[number],
            person: string
        ) => {
            const history = personVesselHistoryByPerson[person] ?? [];
            const targetDate = entry.dateFrom;
            const currentIndex = history.findIndex(
                (item) => item.date === entry.dateFrom
            );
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
            const previousIndex =
                currentIndex >= 0 ? currentIndex - 1 : nextIndex - 1;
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
            entry: (typeof entriesData)[number],
            person: string
        ) => {
            const { previous, current, next } = getRemarkPersonHistoryNeighbors(
                entry,
                person
            );
            const cards = [
                { label: "직전", item: previous },
                { label: "당일", item: current },
                { label: "직후", item: next },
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

        const renderRemarkPersonsInteractive = (
            entry: (typeof entriesData)[number]
        ) => {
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

            const highlightedPersons = new Set(displayData.selectedPersons);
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
                                const rk = getSourceTableRemarkEditorKey(
                                    entry.id,
                                    person
                                );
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
                                const isEmphasizedForTimesheetSkilled =
                                    highlightedPersons.has(person) ||
                                    isInvoiceSkilled;
                                const isSettledByEarlierLodging =
                                    isTravelEntrySettledByEarlierLodgingOverride(
                                        entry,
                                        person,
                                        travelChargeContextEntries
                                    );
                                return (
                                    <Fragment
                                        key={`${entry.id}-${person}-${lineIdx}-${i}`}
                                    >
                                        {i > 0 ? (
                                            <span className="select-none text-gray-500">
                                                ,{" "}
                                            </span>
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
                                                              isEmphasizedForTimesheetSkilled
                                                                  ? "font-bold"
                                                                  : "",
                                                          ]
                                                              .filter(Boolean)
                                                              .join(" ")
                                                    : isReplacedRemarkPerson
                                                      ? "rounded border border-blue-500 px-px font-bold text-blue-700"
                                                      : isEmphasizedForTimesheetSkilled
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

        return (
        <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
            <div className="border-b border-gray-200 bg-blue-50 px-4 py-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                    {title}
                </div>
            </div>

            {entriesData.length === 0 ? (
                <div className="px-4 py-6 text-sm text-gray-500">
                    연결된 원본 엔트리가 없습니다.
                </div>
            ) : (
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
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">월</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">일</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">요일</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">구분</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">From</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold">To</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold whitespace-pre-line">실제{"\n"}시간</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-center font-semibold whitespace-pre-line">청구{"\n"}시간</th>
                                <th className="border-b border-r border-gray-200 px-3 py-2 text-left font-semibold">작업내용(Description)</th>
                                <th className="border-b border-gray-200 px-3 py-2 text-left font-semibold">비고(Remark)</th>
                            </tr>
                        </thead>
                        <tbody>
                            {entriesData.map((entry, index, entries) => {
                                const [, month, dayOfMonth] = entry.dateFrom.split("-");
                                const manualRoundedForEntry =
                                    manualBillableHoursByEntryId[entry.id];
                                const correctionLabelForDisplay =
                                    entry.descType === "작업" &&
                                    isManualRoundedBillableFourOrEight(
                                        manualRoundedForEntry
                                    )
                                        ? getCorrectionLabel(
                                              entry,
                                              travelChargeContextEntries,
                                              zeroBillingTravelIds,
                                              true,
                                              {
                                                  ignoreTravelOverrides: true,
                                              }
                                          )
                                        : getCorrectionLabel(
                                              entry,
                                              travelChargeContextEntries,
                                              zeroBillingTravelIds
                                          );
                                const durationLabel = getDurationLabel(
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
                                    durationLabel || "-";
                                const baselineCorrectionLabelForDisplay =
                                    baselineSynth
                                        ? isManualRoundedBillableFourOrEight(
                                              editBaseline!.manualBillableHours
                                          )
                                            ? getCorrectionLabel(
                                                  baselineSynth,
                                                  travelChargeContextEntries,
                                                  zeroBillingTravelIds,
                                                  true,
                                                  {
                                                      ignoreTravelOverrides: true,
                                                  }
                                              )
                                            : getCorrectionLabel(
                                                  baselineSynth,
                                                  travelChargeContextEntries,
                                                  zeroBillingTravelIds,
                                                  false,
                                                  {
                                                      manualBillableHours:
                                                          editBaseline!
                                                              .manualBillableHours,
                                                      ignoreTravelOverrides: true,
                                                  }
                                              )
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
                                            String(correctionLabelForDisplay)
                                        ) !==
                                            normalizeMultilineCompare(
                                                String(
                                                    baselineCorrectionLabelForDisplay
                                                )
                                            )
                                );
                                const detailsChanged = Boolean(
                                    editBaseline &&
                                        (entry.details ?? "").trim() !==
                                            (editBaseline.details ?? "").trim()
                                );
                                const chargeManualRoundedHighlight =
                                    entry.descType === "작업" &&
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
                                const workChargeBadgeDisplay =
                                    getWorkChargeBadgeDisplay(
                                        entry,
                                        entries,
                                        index
                                    );
                                const descriptionBadges = getTravelDescriptionBadges(
                                    entry,
                                    travelChargeContextEntries,
                                    zeroBillingTravelIds
                                );
                                const travelEditorData = getTravelOverrideEditorData(
                                    entry,
                                    travelChargeContextEntries,
                                    zeroBillingTravelIds
                                );
                                const editorKey = `${title}:${entry.id}`;
                                const isEditorOpen = expandedEditorKey === editorKey;
                                const isEditorRowVisible =
                                    isEditorOpen || editorClosingKey === editorKey;
                                const rowPink = datesMissingSkilledFitterRemark.has(
                                    entry.dateFrom
                                );
                                const remarkShellKey =
                                    entry.persons
                                        ?.map((person) =>
                                            getSourceTableRemarkEditorKey(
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
                                            getSourceTableRemarkEditorKey(
                                                entry.id,
                                                person
                                            )
                                    ) ?? null;
                                const isRemarkEditorRowVisible =
                                    remarkShellKey !== null;

                                const duplicatedStripeStyle = entry.clientDuplicated
                                    ? {
                                          backgroundImage:
                                              DUPLICATED_ENTRY_ROW_STRIPE_IMAGE,
                                      }
                                    : undefined;

                                return (
                                    <Fragment key={`${title}-${entry.id}-${index}`}>
                                        <tr
                                            className={`align-top ${
                                                rowPink
                                                    ? "bg-pink-50"
                                                    : highlightedEntryIds.has(entry.id)
                                                      ? "bg-blue-50"
                                                      : "bg-white"
                                            }`}
                                            style={duplicatedStripeStyle}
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
                                                    {durationLabel || "-"}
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
                                                        correctionLabelForDisplay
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
                                                            {descriptionBadges.map((badge) => (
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
                                                            ))}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            </td>
                                            <td
                                                className={`border-b border-gray-200 px-3 py-2 whitespace-pre-wrap break-keep leading-5 text-gray-700 ${dateBoundaryTopClass}`}
                                            >
                                                {renderRemarkPersonsInteractive(
                                                    entry
                                                )}
                                            </td>
                                        </tr>
                                        {travelEditorData && isEditorRowVisible ? (
                                            <tr
                                                className={
                                                    rowPink
                                                        ? "bg-pink-50"
                                                        : "bg-slate-50/60"
                                                }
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
                                                            editorClosingKey === editorKey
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
                                                                    기본값
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={closeEditor}
                                                                    className="rounded-full px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                                                                >
                                                                    닫기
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
                                        {isRemarkEditorRowVisible ? (
                                            <tr
                                                className={
                                                    rowPink
                                                        ? "bg-pink-50"
                                                        : "bg-slate-50/60"
                                                }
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
                                                                                        onClick={(
                                                                                            e
                                                                                        ) => {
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
                                                                                                (
                                                                                                    p
                                                                                                ) =>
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
                                                                                                            entriesData,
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
                                                                                                                patchDisplayDataEntryPersons(
                                                                                                                    entry.id,
                                                                                                                    selectedRemarkPerson,
                                                                                                                    name
                                                                                                                );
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
                                                                                                                    getSourceTableRemarkEditorKey(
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
                                                                                                교체 가능한 인원이
                                                                                                없습니다.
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
                                                                            닫기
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
            )}
        </div>
        );
    };

    const getWeekdayLabel = (dateText: string) => {
        const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
        const date = new Date(`${dateText}T00:00:00`);
        return Number.isNaN(date.getTime()) ? "-" : weekdays[date.getDay()];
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

    const getWorkingCorrectionLabel = (
        entry: TimesheetRowDetailSidePanelProps["sourceEntries"][number]
    ) => {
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
            entry.descType === "대기" ||
            (entry.descType === "작업" && !entry.lunchWorked);

        if (shouldDeductLunch) {
            normalMinutes -= getOverlapMinutes(start, end, lunchStart, lunchEnd);
        }

        normalMinutes = Math.max(0, normalMinutes);
        const afterMinutes = Math.max(0, totalMinutes - rawNormalMinutes);

        if (entry.descType === "대기") {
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
            primaryLocation === "HD중공업(해양)" ||
            primaryLocation === "HD미포" ||
            primaryLocation === "HHI" ||
            primaryLocation === "HMD"
        ) {
            return 2;
        }

        if (primaryLocation === "HD삼호" || primaryLocation === "HSHI") {
            return 4;
        }

        if (["PNC", "PNIT", "HPNT", "BNCT", "HJNC"].includes(primaryLocation)) {
            return 1;
        }

        return null;
    };

    type PanelEntry = TimesheetRowDetailSidePanelProps["sourceEntries"][number];
    type PersonBlock = {
        anchorEntries: PanelEntry[];
        beforeTravelEntries: PanelEntry[];
        afterTravelEntries: PanelEntry[];
    };

    const roundHours = (value: number) => Math.round(value * 10) / 10;

    type WorkChargeBadgeDisplay =
        | { source: "manual"; label: "4h 청구" | "8h 청구" }
        | { source: "auto"; label: "4▼" | "8▼" };

    const getWorkChargeBadgeDisplay = (
        entry: PanelEntry,
        allEntries: PanelEntry[],
        entryIndex: number,
        opts?: { manualBillableHours?: number }
    ): WorkChargeBadgeDisplay | null => {
        if (entry.descType !== "작업") {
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
                label: roundHours(manualForSelf!) === 4 ? "4h 청구" : "8h 청구",
            };
        }
        const cluster = buildConsecutiveWorkClusterIndices(
            allEntries as WorkEntryClusterable[],
            entryIndex
        );
        const hours = sumClusterWorkBillableHours(cluster, (i) => {
            const e = allEntries[i];
            if (e.descType !== "작업") {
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
            return { source: "auto", label: "4▼" };
        }
        /** 인보이스 타임시트 분할 합계와 동일: 5 ≤ h < 8 → 8▼ */
        if (hours >= 5 && hours < 8) {
            return { source: "auto", label: "8▼" };
        }
        return null;
    };

    const hasHomeInTravel = (entry: PanelEntry): boolean => {
        const details = entry.details ?? "";
        return (
            details.includes("자택") ||
            entry.moveFrom === "자택" ||
            entry.moveTo === "자택"
        );
    };

    const calculateRawTravelHours = (entry: PanelEntry): number => {
        if (
            entry.descType !== "이동" ||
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

    const isGangdongHomeTravel = (entry: PanelEntry): boolean =>
        entry.descType === "이동" &&
        (isGangdongHomeLeg(entry) || getGangdongViaHomeDirection(entry) !== null);

    /**
     * 자택↔강동동 공장 이동은 청구하지 않는다.
     * 단독 엔트리면 0시간, 강동동 공장 경유 엔트리면 자택 쪽 인원별 시간(기본 1시간)을 뺀다.
     * 자정에서 잘린 경유 이동은 자택 쪽 조각부터 한 번만 뺀다.
     */
    const getGangdongBillableHoursByEntryId = (
        journey: PanelEntry[],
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
        entry: PanelEntry,
        person?: string
    ): PanelEntry[] => {
        const journeyKey = getTravelJourneyKey(entry);
        const sharesPerson = (candidate: PanelEntry) =>
            person
                ? (candidate.persons ?? []).includes(person)
                : (candidate.persons ?? []).some((name) =>
                      (entry.persons ?? []).includes(name)
                  );
        const candidateById = new Map<number, PanelEntry>();
        [...displayData.groupSourceEntries, ...displayData.sourceEntries].forEach(
            (candidate) => {
                if (
                    candidate.id !== entry.id &&
                    candidate.descType === entry.descType &&
                    (candidate.moveVia ?? "") === (entry.moveVia ?? "") &&
                    getTravelJourneyKey(candidate) === journeyKey &&
                    sharesPerson(candidate)
                ) {
                    candidateById.set(candidate.id, candidate);
                }
            }
        );
        const sorted = sortEntriesByStart([entry, ...candidateById.values()]);
        const index = sorted.findIndex((candidate) => candidate.id === entry.id);
        const isContiguous = (previous: PanelEntry, next: PanelEntry) => {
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
        entry: PanelEntry,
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
        beforeTravelEntries: PanelEntry[],
        afterTravelEntries: PanelEntry[]
    ) => {
        const lastBeforeTravelEntry =
            beforeTravelEntries[beforeTravelEntries.length - 1];
        const leadingDestination = lastBeforeTravelEntry
            ? normalizeLocationName(getFinalDestination(lastBeforeTravelEntry))
            : "";

        if (leadingDestination && leadingDestination !== "자택") {
            return leadingDestination;
        }

        const firstAfterTravelEntry = afterTravelEntries[0];
        const trailingOrigin = firstAfterTravelEntry
            ? normalizeLocationName(getTravelEntryOrigin(firstAfterTravelEntry))
            : "";

        if (trailingOrigin && trailingOrigin !== "자택") {
            return trailingOrigin;
        }

        return "";
    };

    const doesWorkContextMatchBlockLocation = (
        person: string,
        beforeTravelEntries: PanelEntry[],
        afterTravelEntries: PanelEntry[],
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

    const isDestinationWorkPlace = (entry: PanelEntry): boolean => {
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
    const isHomeWorkSiteCommute = (entry: PanelEntry): boolean => {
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

    /** 출발지·도착지가 같으면 같은 이동으로 본다(자정에서 잘린 구간 판별용). */
    const getTravelJourneyKey = (entry: PanelEntry): string =>
        [
            normalizeLocationName(getTravelEntryOrigin(entry)),
            normalizeLocationName(getFinalDestination(entry)),
        ].join("\u2192");

    /**
     * 자정에서 잘린 같은 구간(23:00~24:00 + 00:00~01:00)을 한 번의 이동으로 묶는다.
     * 묶지 않으면 조각마다 출장지별 고정시간이 통째로 붙어 중복 청구된다.
     */
    const groupTravelEntriesByJourney = (
        entries: PanelEntry[]
    ): PanelEntry[][] => {
        const sortedEntries = sortEntriesByStart(entries);
        const journeys: PanelEntry[][] = [];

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
        entries: PanelEntry[],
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
            const departsFromHome = normalizeLocationName(
                getTravelEntryOrigin(journey[0])
            ) === "\uC790\uD0DD";
            const fillOrder = departsFromHome ? [...journey].reverse() : journey;

            let remaining = roundHours(fixedHours);
            fillOrder.forEach((item, index) => {
                const rawHours = roundHours(calculateRawTravelHours(item));
                const isLast = index === fillOrder.length - 1;
                const allocated = isLast
                    ? remaining
                    : Math.min(Math.max(rawHours, 0), remaining);
                allocationByEntryId.set(
                    item.id,
                    roundHours(Math.max(0, allocated))
                );
                remaining = roundHours(Math.max(0, remaining - allocated));
            });
        });

        return allocationByEntryId;
    };

    /** 자택 ↔ 출장지 구간은 출장지별 고정시간, 그 외 구간은 실제 이동시간. */
    const getHomeFixedTravelHours = (entry: PanelEntry, person?: string): number => {
        const fixedHours = getHomeTravelHours(entry.location) ?? 0;

        return fixedHours > 0 && isHomeWorkSiteCommute(entry)
            ? fixedHours
            : calculateBillableTravelHours(entry, person);
    };

    const sumFixedTravelHours = (entries: PanelEntry[], person?: string): number => {
        let total = 0;
        getFixedTravelHoursByEntryId(entries, person).forEach((hours) => {
            total += hours;
        });
        return roundHours(total);
    };

    const summarizeTravelEntries = (
        entries: PanelEntry[],
        useFixedHomeHours: boolean,
        person?: string
    ) => {
        if (entries.length === 0) {
            return {
                kind: "none",
                hours: 0,
            };
        }

        const hasHome = entries.some((entry) => hasHomeInTravel(entry));

        return {
            kind: useFixedHomeHours && hasHome ? "home" : "travel",
            hours: useFixedHomeHours
                ? sumFixedTravelHours(entries, person)
                : roundHours(
                      entries.reduce(
                          (sum, entry) =>
                              sum + calculateBillableTravelHours(entry, person),
                          0
                      )
                  ),
        };
    };

    const splitTravelEntriesByGap = (
        travelEntries: PanelEntry[],
        minimumGapHours: number
    ) => {
        if (travelEntries.length <= 1) {
            return travelEntries.length === 0 ? [] : [travelEntries];
        }

        const sortedEntries = sortEntriesByStart(travelEntries);
        const minimumGapMs = minimumGapHours * 60 * 60 * 1000;
        const groups: PanelEntry[][] = [];
        let currentGroup: PanelEntry[] = [];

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

    const getBlockSpanForEntries = (entries: PanelEntry[]) => {
        const earliest =
            entries
                .map((entry) => entry.timeFrom)
                .filter((value): value is string => Boolean(value))
                .sort()[0] ?? "00:00";
        const latest =
            entries
                .map((entry) => entry.timeTo)
                .filter((value): value is string => Boolean(value))
                .sort();

        return {
            earliest,
            latest: latest.length > 0 ? latest[latest.length - 1] : earliest,
        };
    };

    const getPersonBlocks = (
        person: string,
        entries: PanelEntry[]
    ): PersonBlock[] => {
        const personEntries = sortEntriesByStart(
            entries.filter((entry) => (entry.persons ?? []).includes(person))
        );
        const blocks: PersonBlock[] = [];

        let currentBlock: PersonBlock | null = null;
        let interBlockTravelEntries: PanelEntry[] = [];

        personEntries.forEach((entry) => {
            if (entry.descType === "이동") {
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

    const getBeforeTravelSummary = (
        person: string,
        blockIndex: number,
        beforeTravelEntries: PanelEntry[],
        afterTravelEntries: PanelEntry[]
    ) => {
        if (beforeTravelEntries.length === 0) {
            return { kind: "none", hours: 0 };
        }

        if (blockIndex === 0) {
            const hasHome = beforeTravelEntries.some((entry) => hasHomeInTravel(entry));
            /**
             * 자택 이동은 작업지속(1h)을 쓰지 않고
             * 강동동 경유(소요-1)·출장지 고정시간 경로를 탄다.
             */
            if (
                !doesWorkContextMatchBlockLocation(
                    person,
                    beforeTravelEntries,
                    afterTravelEntries,
                    previousWorkLocations
                ) ||
                hasHome
            ) {
                const fixedHours =
                    getHomeTravelHours(beforeTravelEntries[0].location) ?? 0;

                if (hasHome && fixedHours > 0) {
                    return {
                        kind: "initial-home",
                        hours: summarizeTravelEntries(beforeTravelEntries, true, person)
                            .hours,
                    };
                }

                return summarizeTravelEntries(beforeTravelEntries, false, person);
            }

            return { kind: "continued", hours: 1 };
        }

        return summarizeTravelEntries(beforeTravelEntries, true, person);
    };

    const getAfterTravelSummary = (
        person: string,
        blockIndex: number,
        totalBlocks: number,
        beforeTravelEntries: PanelEntry[],
        afterTravelEntries: PanelEntry[]
    ) => {
        if (afterTravelEntries.length === 0) {
            return { kind: "none", hours: 0 };
        }

        if (blockIndex < totalBlocks - 1) {
            return summarizeTravelEntries(afterTravelEntries, true, person);
        }

        const afterHasHome = afterTravelEntries.some((entry) => hasHomeInTravel(entry));
        /**
         * 자택 이동은 작업지속(1h) 제외 → 아래 summarize(소요-1/고정시간).
         */
        if (
            !afterHasHome &&
            doesWorkContextMatchBlockLocation(
                person,
                beforeTravelEntries,
                afterTravelEntries,
                nextWorkLocations
            )
        ) {
            return { kind: "continued", hours: 1 };
        }

        return summarizeTravelEntries(afterTravelEntries, true, person);
    };

    const isTravelEntrySettledByEarlierLodgingOverride = (
        entry: PanelEntry,
        person: string,
        contextEntries: PanelEntry[]
    ): boolean => {
        if (entry.descType !== "이동") {
            return false;
        }

        if (
            travelChargeOverrides[getTravelChargeOverrideKey(entry.id, person)]
                ?.target === "lodging"
        ) {
            return false;
        }

        const personTravelEntries = sortEntriesByStart(
            contextEntries.filter(
                (candidate) =>
                    candidate.descType === "이동" &&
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

    const getTravelChargeResultForPerson = (
        entry: PanelEntry,
        person: string,
        contextEntries: PanelEntry[],
        zeroBillingTravelIds: Set<number>,
        opts?: { ignoreOverride?: boolean }
    ): { hours: number | null; kind: string } => {
        const override = opts?.ignoreOverride
            ? null
            : travelChargeOverrides[getTravelChargeOverrideKey(entry.id, person)] ??
              null;
        const fixedHours = getHomeTravelHours(entry.location) ?? 0;

        if (override?.target === "lodging") {
            return { hours: 1, kind: "continued" };
        }

        const hasHomeBadge =
            override?.target === "home" ||
            (override == null &&
                (hasHomeInTravel(entry) ||
                    resolveMoveEndpointBadge(entry.moveFrom, entry.moveTo)
                        ?.target === "home"));
        if (
            (override?.target === "home" ||
                (personUsesSiteFixedHoursWithHomeBadge(person) &&
                    hasHomeBadge)) &&
            fixedHours > 0
        ) {
            if (entry.clientHomeTravelSpilloverOf != null) {
                const allocationEntries = [
                    ...displayData.groupSourceEntries,
                    ...displayData.sourceEntries,
                    ...contextEntries,
                ].filter(
                    (candidate, index, all) =>
                        candidate.descType === "\uC774\uB3D9" &&
                        (candidate.persons ?? []).includes(person) &&
                        all.findIndex((item) => item.id === candidate.id) ===
                            index
                );
                const allocated = getFixedTravelHoursByEntryId(
                    allocationEntries,
                    person
                ).get(entry.id);
                return {
                    hours: allocated !== undefined ? allocated : 0,
                    kind: "home",
                };
            }
            return { hours: fixedHours, kind: "home" };
        }

        if (
            !opts?.ignoreOverride &&
            isTravelEntrySettledByEarlierLodgingOverride(
                entry,
                person,
                contextEntries
            )
        ) {
            return { hours: null, kind: "none" };
        }

        const blocks = getPersonBlocks(person, contextEntries);
        const factory = normalizeLocationName(GANGDONG_FACTORY);

        if (blocks.length === 0) {
            const personEntries = sortEntriesByStart(
                contextEntries.filter((candidate) =>
                    (candidate.persons ?? []).includes(person)
                )
            );

            if (!personEntries.some((candidate) => candidate.id === entry.id)) {
                return { hours: null, kind: "none" };
            }

            if (zeroBillingTravelIds.has(entry.id)) {
                return { hours: 0, kind: "zero-billing" };
            }

            return summarizeTravelEntries(
                personEntries.filter((candidate) => candidate.descType === "이동"),
                true,
                person
            );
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

            const blockSpan = getBlockSpanForEntries(block.anchorEntries);
            const beforeTravel = getBeforeTravelSummary(
                person,
                blockIndex,
                block.beforeTravelEntries,
                effectiveAfterTravelEntries
            );
            const afterTravel = getAfterTravelSummary(
                person,
                blockIndex,
                blocks.length,
                block.beforeTravelEntries,
                effectiveAfterTravelEntries
            );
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
                          kind: beforeTravel.kind,
                      };
            }

            if (
                effectiveAfterTravelEntries.some((candidate) => candidate.id === entry.id)
            ) {
                return zeroBillingTravelIds.has(entry.id) || factoryWrapsBlock
                    ? { hours: 0, kind: "zero-billing" }
                    : {
                          hours: afterTravel.hours,
                          kind: afterTravel.kind,
                      };
            }

            if (
                block.anchorEntries.some((candidate) => candidate.id === entry.id) &&
                blockSpan.earliest
            ) {
                return { hours: null, kind: "none" };
            }
        }

        return { hours: null, kind: "none" };
    };

    const allocateGroupedHomeChargeHours = (
        entry: PanelEntry,
        person: string,
        contextEntries: PanelEntry[],
        totalHours: number
    ): number => {
        if (totalHours <= 0) {
            return 0;
        }
        const personTravelEntries = sortEntriesByStart(
            contextEntries.filter(
                (candidate) =>
                    candidate.descType === "이동" &&
                    (candidate.persons ?? []).includes(person)
            )
        );
        if (personTravelEntries.length <= 1) {
            return roundHours(totalHours);
        }

        const targetGroup = splitTravelEntriesByGap(personTravelEntries, 2).find((group) =>
            group.some((candidate) => candidate.id === entry.id)
        );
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
            normalizeLocationName(getTravelEntryOrigin(targetGroup[0])) === "자택";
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

    const getCorrectionLabel = (
        entry: PanelEntry,
        contextEntries: PanelEntry[],
        zeroBillingTravelIds: Set<number>,
        ignoreEntryManual = false,
        opts?: { manualBillableHours?: number; ignoreTravelOverrides?: boolean }
    ) => {
        const durationLabel = getDurationLabel(
            entry.dateFrom,
            entry.timeFrom,
            entry.dateTo,
            entry.timeTo
        );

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
            const manual =
                opts && Object.prototype.hasOwnProperty.call(opts, "manualBillableHours")
                    ? opts.manualBillableHours
                    : manualBillableHoursByEntryId[entry.id];
            if (manual !== undefined) {
                if (entry.descType === "대기") {
                    return `W=${formatHoursLabel(manual)}`;
                }
                if (entry.descType === "작업" || entry.descType === "이동") {
                    return formatHoursLabel(manual);
                }
            }
        }

        if (entry.descType === "작업" || entry.descType === "대기") {
            return getWorkingCorrectionLabel(entry);
        }

        if (entry.descType !== "이동") {
            return durationLabel || "-";
        }

        const personHours = entry.persons
            .map((person) => {
                const chargeResult = getTravelChargeResultForPerson(
                    entry,
                    person,
                    contextEntries,
                    zeroBillingTravelIds,
                    opts?.ignoreTravelOverrides ? { ignoreOverride: true } : undefined
                );

                if (chargeResult.hours === null) {
                    return null;
                }

                // 상세 패널의 청구시간은 행 단위 값이어야 하므로,
                // 일반 이동(travel)은 이동 묶음 합계 대신 현재 엔트리의 시간만 표시한다.
                if (chargeResult.kind === "travel") {
                    return roundHours(calculateBillableTravelHours(entry, person));
                }
                const isHomeKind =
                    chargeResult.kind === "home" ||
                    chargeResult.kind.endsWith("-home");
                if (isHomeKind) {
                    /**
                     * spillover/자정 조각은 이미 당일 몫이 계산돼 있다.
                     * 체인 재배분 시 전날 조각이 가져가 charge=0이 된다.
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
                        contextEntries,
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
            !opts?.ignoreTravelOverrides &&
            entry.persons.some((person) =>
                isTravelEntrySettledByEarlierLodgingOverride(
                    entry,
                    person,
                    contextEntries
                )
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
            details.includes("자택") ||
            entry.moveFrom === "자택" ||
            entry.moveTo === "자택";

        if (!containsHome) {
            return durationLabel || "-";
        }

        return formatHoursLabel(fixedHours);
    };

    const renderChargeLabelContent = (entry: PanelEntry, chargeLabel: string) => {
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
        entry: PanelEntry,
        _contextEntries: PanelEntry[],
        _zeroBillingTravelIds: Set<number>
    ): TravelDescriptionBadgeData[] => {
        if (entry.descType !== "이동") {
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

        entry.persons.forEach((person) => {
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

    const getTravelOverrideEditorData = (
        entry: PanelEntry,
        contextEntries: PanelEntry[],
        zeroBillingTravelIds: Set<number>
    ) => {
        const badges = getTravelDescriptionBadges(
            entry,
            contextEntries,
            zeroBillingTravelIds
        );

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

    const renderTravelOverrideBox = (
        entry: PanelEntry,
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
                    <span className="text-xs text-gray-400">인원 없음</span>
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

    const shouldShowFullGroupTable = (() => {
        if (displayData.groupSourceEntries.length === 0) {
            return false;
        }

        if (
            displayData.groupSourceEntries.length !== displayData.sourceEntries.length
        ) {
            return true;
        }

        const sourceIds = displayData.sourceEntries
            .map((entry) => entry.id)
            .sort((a, b) => a - b);
        const groupIds = displayData.groupSourceEntries
            .map((entry) => entry.id)
            .sort((a, b) => a - b);

        return sourceIds.some((id, index) => id !== groupIds[index]);
    })();

    useEffect(() => {
        if (!isOpen) {
            setExpandedEditorKey(null);
            setEditorClosingKey(null);
            if (closeEditorTimerRef.current != null) {
                window.clearTimeout(closeEditorTimerRef.current);
                closeEditorTimerRef.current = null;
            }
            dismissRemarkEditorImmediate();
        }
    }, [dismissRemarkEditorImmediate, isOpen]);

    useLayoutEffect(() => {
        if (!isOpen) return;

        const activeEditorKey = expandedRemarkKey ?? expandedEditorKey;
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
        expandedRemarkKey,
        isOpen,
    ]);

    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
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
        closeRemarkEditor,
        expandedEditorKey,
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
                return;
            }

            if (target.closest('[data-timesheet-row-trigger="true"]')) {
                return;
            }

            if (target.closest("[data-base-modal='true']")) {
                return;
            }

            if (target.closest('[data-app-toast="true"]')) {
                return;
            }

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
        closeRemarkEditor,
        dismissRemarkEditorImmediate,
        expandedEditorKey,
        expandedRemarkKey,
        isOpen,
        onClose,
    ]);

    useLayoutEffect(() => {
        if (!isOpen) return;

        setDisplayData({
            sectionTitle,
            selectedPersons,
            day,
            dateFormatted,
            timeFrom,
            timeTo,
            description,
            sourceEntries,
            groupSourceEntries,
            timesheetRowCalendarDate,
        });
    }, [
        isOpen,
        sectionTitle,
        selectedPersons,
        day,
        dateFormatted,
        timeFrom,
        timeTo,
        description,
        sourceEntries,
        groupSourceEntries,
        timesheetRowCalendarDate,
    ]);

    return createPortal(
        <aside
            ref={panelRef}
            className={`fixed inset-y-0 right-0 z-[10000] h-screen w-full sm:w-[560px] lg:w-[min(calc(50vw+24px),960px)] border-l border-gray-200 bg-white shadow-2xl transition-transform duration-300 ease-in-out ${
                isOpen ? "translate-x-0" : "translate-x-full"
            }`}
        >
            <div className="flex h-full flex-col">
                <div className="flex items-center justify-between border-b border-gray-200 px-6 py-3.5">
                    <div>
                        <div className="text-xs font-semibold text-gray-500">
                            {displayData.sectionTitle}
                        </div>
                        <h2 className="mt-1 text-xl font-bold text-gray-900">
                            Timesheet Detail
                        </h2>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="flex h-10 w-10 items-center justify-center rounded-full text-gray-700 transition-colors hover:bg-gray-100"
                        aria-label="close"
                    >
                        <CloseIcon />
                    </button>
                </div>

                <div ref={scrollBodyRef} className="flex-1 overflow-y-auto px-6 py-6">
                    <div className="space-y-4 text-sm text-gray-900">
                        <div className="rounded-lg border border-gray-200 p-3">
                            <div className="text-xs font-semibold text-gray-500">
                                Description
                            </div>
                            <div className="mt-1 whitespace-pre-wrap break-words">
                                {displayData.description}
                            </div>
                        </div>

                        {renderSourceEntriesTable(
                            "Actual DB Entries",
                            "인보이스 보정 전 원본 작업일지 데이터",
                            displayData.sourceEntries
                        )}

                        {shouldShowFullGroupTable &&
                            renderSourceEntriesTable(
                                "Actual DB Entries - Full Group",
                                "선택한 날짜의 전체 실제 작업일지 데이터",
                                displayData.groupSourceEntries as TimesheetRowDetailSidePanelProps["sourceEntries"],
                                new Set(
                                    displayData.sourceEntries.map((entry) => entry.id)
                                ),
                                "group"
                            )}

                        {(() => {
                            const scoped = scopeDeletedEntriesForInvoiceRowPanel(
                                deletedEntries,
                                displayData.sourceEntries,
                                displayData.groupSourceEntries,
                                displayData.timesheetRowCalendarDate || undefined
                            );
                            if (scoped.length === 0) {
                                return null;
                            }
                            return (
                                <details className="rounded-xl border border-gray-200 bg-white">
                                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
                                        <span className="flex min-w-0 flex-1 items-center gap-2">
                                            삭제된 엔트리 보기{" "}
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
                                                모두 되돌리기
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
                                                            #{e.id} · {e.descType}
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <div className="text-xs text-gray-600">
                                                                {e.dateFrom}{" "}
                                                                {e.timeFrom || "--:--"}–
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
                                                                    되돌리기
                                                                </button>
                                                            ) : null}
                                                        </div>
                                                    </div>
                                                    <div className="mt-1 text-xs text-gray-700">
                                                        {sortPeopleByRoleAndJoinDate(
                                                            e.persons ?? [],
                                                            staffSortMeta
                                                        ).join(", ") || "인원 없음"}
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
                            );
                        })()}
                    </div>
                </div>
            </div>
        </aside>,
        document.body
    );
}
