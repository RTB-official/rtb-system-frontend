// src/pages/Invoice/InvoiceCreatePage.tsx
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import Button from "../../components/common/Button";
import Select from "../../components/common/Select";
import {
    IconArrowBack,
    IconClose,
    IconEdit,
    IconExportDocuments,
    IconPlus,
    IconReportOutline,
    IconSave,
    IconTrash,
} from "../../components/icons/Icons";
import InvoiceReportsPickerModal from "../../components/invoice/InvoiceReportsPickerModal";
import BaseModal from "../../components/ui/BaseModal";
import TimesheetDateGroupDetailSidePanel from "../../components/panels/TimesheetDateGroupDetailSidePanel";
import TimesheetRowDetailSidePanel from "../../components/panels/TimesheetRowDetailSidePanel";
import { getWorkLogById, type WorkLogFullData } from "../../lib/workLogApi";
import {
    getWorkLogSplitChainMemberIds,
    propagateWorkLogSplitChainPatch,
} from "../../lib/workLogSplitChain";
import { supabase } from "../../lib/supabase";
import { useToast } from "../../components/ui/ToastProvider";
import {
    SKILLED_FITTER_KOREAN_NAMES,
    SKILLED_FITTER_NAME_SET,
} from "../../constants/skilledFitter";
import { INVOICE_MANPOWER_UNIT_PRICE_EUR } from "../../constants/invoiceManpowerUnitPriceKrw";
import {
    getRoundedBillableApplyYmd,
    getWorkEntryAutoBillableTotalHours,
    isManualRoundedBillableFourOrEight,
    isPureRoundedBillableSplit,
    sumConsecutiveWorkClusterAutoBillableHours,
    type WorkEntryClusterable,
} from "../../utils/workEntryBillableHours";
import {
    enumerateDateRange,
    fetchHolidayDateSet,
    isWeekend,
} from "../../utils/holidayDates";
import {
    aggregateWorkLogEntryDateRange,
    formatInvoiceReportTableTitle,
} from "../../utils/invoiceReportDisplayTitle";
import {
    GANGDONG_HOME_LEG_HOURS,
    getGangdongHomeLegHours,
    getGangdongViaHomeDirection,
    isGangdongHomeLeg,
    parseTravelRoutePlaces,
    personUsesSiteFixedHoursWithHomeBadge,
    resolveMoveEndpointBadge,
} from "../../utils/travelRouteParse";
import {
    resolveInvoiceRecipientInfo,
    resolveInvoiceWorkOrderFromDisplay,
    resolvePrimaryWorkLogOrderGroup,
} from "../../utils/invoiceOrderGroupDisplay";
import {
    fetchActiveInvoiceExcelTemplateBySlug,
    downloadInvoiceExcelTemplateArrayBuffer,
} from "../../lib/invoiceExcelTemplateApi";
import {
    buildInvoiceExcelMeta,
    buildInvoiceExcelDownloadFilename,
    buildInvoiceExcelRowRecords,
    buildInvoiceExcelManpowerGroupInput,
    fillNormalTimesheetInvoiceExcelWorkbook,
    fillRdTimesheetInvoiceExcelWorkbook,
    fillInvoiceExcelWorkbook,
    invoiceExcelWorkbookToBlob,
    triggerExcelDownload,
    type InvoiceExcelInvoiceSheetInput,
    type InvoiceExcelJobDescriptionSheetInput,
} from "../../lib/invoiceExcelExport";
import {
    getInvoiceDraftById,
    listInvoiceDraftsByUser,
    saveInvoiceDraftForCurrentUser,
    type InvoiceDraftPayload,
    type InvoiceDraftRow,
} from "../../lib/invoiceDraftApi";

interface TimesheetRow {
    rowId: string;
    date: string; // YYYY-MM-DD
    day: string; // 요일 (Mon, Tue, etc.)
    dateFormatted: string; // DD.MMM 형식
    timeFrom: string; // HH 형식
    timeTo: string; // HH 형식
    /**
     * 청구시간 창(chargeWindow) 적용 전 Time from/to.
     * 올림청구 코멘트의 "instead of" 구간에 사용.
     */
    baseTimeFrom?: string;
    baseTimeTo?: string;
    totalHours: number;
    weekdayNormal: number;
    weekdayAfter: number;
    weekendNormal: number;
    weekendAfter: number;
    travelWeekday: number;
    travelWeekend: number;
    travelWeekdayDisplay?: string;
    travelWeekendDisplay?: string;
    description: string;
    hideDayDate?: boolean;
    sourceEntries: TimesheetSourceEntryData[];
    chargeWindowStart?: string;
    chargeWindowEnd?: string;
    /**
     * 타임시트 그리드에 별도 표시할 청구시간 분할 값.
     */
    timesheetChargeDisplay?: {
        weekdayNormal: number;
        weekdayAfter: number;
        weekendNormal: number;
        weekendAfter: number;
    };
    /**
     * 타임시트 총시간 열·해당 합계 행용 청구시간 합계.
     */
    timesheetTotalHoursDisplay?: number;
}

/** 날짜 + 소스 엔트리 id 집합 — 타임시트 묶음 행별 스킬드 지정 키 */
function getTimesheetRowSkilledIdentityKey(row: TimesheetRow): string {
    return [
        row.date,
        Array.from(new Set(row.sourceEntries.map((entry) => entry.id)))
            .sort((a, b) => a - b)
            .join(","),
    ].join("::");
}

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
    /** 사이드패널에서 복사로 만든 행(빨간 테두리 등) */
    clientDuplicated?: boolean;
    /** 자택 고정시간이 자정을 넘길 때 생긴 다음날 조각의 원본 엔트리 id */
    clientHomeTravelSpilloverOf?: number | null;
    /** 자정 분할 세그먼트 연동(work_log.split_group_id) */
    splitGroupId?: string | null;
}

/** 동일 시작 시각일 때 정렬 안정화(복사·원본 행 순서 뒤바뀜 방지) */
function compareTimesheetSourceEntriesByTimeThenId(
    a: TimesheetSourceEntryData,
    b: TimesheetSourceEntryData
): number {
    const aStart = new Date(`${a.dateFrom}T${a.timeFrom || "00:00"}`).getTime();
    const bStart = new Date(`${b.dateFrom}T${b.timeFrom || "00:00"}`).getTime();
    if (aStart !== bStart) {
        return aStart - bStart;
    }
    const aNeg = a.id < 0;
    const bNeg = b.id < 0;
    if (!aNeg && !bNeg) {
        return a.id - b.id;
    }
    if (aNeg && !bNeg) {
        return 1;
    }
    if (!aNeg && bNeg) {
        return -1;
    }
    return b.id - a.id;
}

/** 보고서 추가·제거 시 전체 리로드 없이 타임시트·휴일만 증분 반영 */
type IncrementalWorkLogPatch = {
    addedChunks: WorkLogFullData[];
    removedWorkLogIds: number[];
};

function sortTimesheetRows(rows: TimesheetRow[]): TimesheetRow[] {
    return [...rows].sort((a, b) => {
        const dateCmp = a.date.localeCompare(b.date);
        if (dateCmp !== 0) {
            return dateCmp;
        }
        const timeCmp = (a.timeFrom || "00").localeCompare(b.timeFrom || "00");
        if (timeCmp !== 0) {
            return timeCmp;
        }
        return a.rowId.localeCompare(b.rowId);
    });
}

function timesheetSourceToWorkLogEntry(
    src: TimesheetSourceEntryData
): WorkLogFullData["entries"][number] {
    return {
        id: src.id,
        dateFrom: src.dateFrom,
        timeFrom: src.timeFrom,
        dateTo: src.dateTo,
        timeTo: src.timeTo,
        descType: src.descType,
        details: src.details,
        persons: [...(src.persons ?? [])],
        note: src.note,
        moveFrom: src.moveFrom,
        moveTo: src.moveTo,
        moveVia: src.moveVia,
        lunch_worked: src.lunchWorked,
        clientDuplicated: src.clientDuplicated === true,
        clientHomeTravelSpilloverOf: src.clientHomeTravelSpilloverOf ?? null,
        splitGroupId: src.splitGroupId,
    };
}

function insertWorkLogEntrySorted(
    entries: WorkLogFullData["entries"],
    newEntry: WorkLogFullData["entries"][number]
): WorkLogFullData["entries"] {
    const next = [...entries, newEntry];
    next.sort((a, b) => {
        const aStart = new Date(`${a.dateFrom}T${a.timeFrom || "00:00"}`).getTime();
        const bStart = new Date(`${b.dateFrom}T${b.timeFrom || "00:00"}`).getTime();
        if (aStart !== bStart) {
            return aStart - bStart;
        }
        return a.id - b.id;
    });
    return next;
}

function mergeRestoredPanelEntries(
    arr: TimesheetSourceEntryData[],
    restored: TimesheetSourceEntryData
): TimesheetSourceEntryData[] {
    if (arr.some((e) => e.id === restored.id)) {
        return arr;
    }
    return [...arr, restored].sort(compareTimesheetSourceEntriesByTimeThenId);
}

/** 날짜 그룹 패널 동기화: 이전 엔트리와 새로 계산한 엔트리가 동일한지 확인한다. */
function isTimesheetSourceEntryPanelSyncEqual(
    a: TimesheetSourceEntryData,
    b: TimesheetSourceEntryData
): boolean {
    return (
        a.id === b.id &&
        a.workLogId === b.workLogId &&
        a.dateFrom === b.dateFrom &&
        a.timeFrom === b.timeFrom &&
        a.dateTo === b.dateTo &&
        a.timeTo === b.timeTo &&
        a.descType === b.descType &&
        a.details === b.details &&
        (a.note ?? "") === (b.note ?? "") &&
        (a.moveFrom ?? "") === (b.moveFrom ?? "") &&
        (a.moveTo ?? "") === (b.moveTo ?? "") &&
        (a.moveVia ?? "") === (b.moveVia ?? "") &&
        (a.location ?? null) === (b.location ?? null) &&
        Boolean(a.lunchWorked) === Boolean(b.lunchWorked) &&
        Boolean(a.clientDuplicated) === Boolean(b.clientDuplicated) &&
        (a.clientHomeTravelSpilloverOf ?? null) ===
            (b.clientHomeTravelSpilloverOf ?? null) &&
        (a.persons ?? []).join("|") === (b.persons ?? []).join("|")
    );
}

type MealCountAdjustmentEntry = { delta: number; lastDirection: "up" | "down" };

type TimesheetCommentOverrideState = {
    hiddenAutoComments: string[];
    addedComments: string[];
    trashedComments: Array<{ comment: string; isManual: boolean }>;
    /** 자동 생성 코멘트 원문 → 수정된 표시 문구 */
    autoCommentEdits: Record<string, string>;
};

type ResolvedTimesheetCommentItem = {
    text: string;
    isManual: boolean;
    /** 자동: 원문 키 / 수동: addedComments 항목 문자열 */
    sourceKey: string;
};

function cloneTimesheetCommentOverrideState(
    state?: TimesheetCommentOverrideState | null
): TimesheetCommentOverrideState {
    const hiddenAutoComments = [...(state?.hiddenAutoComments ?? [])];
    const addedComments = [...(state?.addedComments ?? [])];
    const trashedComments = (state?.trashedComments ?? []).map((item) => ({
        ...item,
    }));
    const autoCommentEdits = { ...(state?.autoCommentEdits ?? {}) };
    for (const comment of hiddenAutoComments) {
        if (
            !trashedComments.some(
                (item) => item.comment === comment && !item.isManual
            )
        ) {
            trashedComments.push({ comment, isManual: false });
        }
    }
    return {
        hiddenAutoComments,
        addedComments,
        trashedComments,
        autoCommentEdits,
    };
}

function isTimesheetCommentOverrideEmpty(
    state: TimesheetCommentOverrideState
): boolean {
    return (
        state.hiddenAutoComments.length === 0 &&
        state.addedComments.length === 0 &&
        state.trashedComments.length === 0 &&
        Object.keys(state.autoCommentEdits).length === 0
    );
}

/** 로직 계산 후 청구시간 기준 구간으로 Time from / Time to를 보정 */
const applyChargedTimeWindowToTimesheetRows = (
    rows: TimesheetRow[]
): TimesheetRow[] =>
    rows
        .map((row) => ({
            ...row,
            baseTimeFrom: row.timeFrom,
            baseTimeTo: row.timeTo,
            timeFrom: (row.chargeWindowStart ?? row.timeFrom).split(":")[0],
            timeTo: (row.chargeWindowEnd ?? row.timeTo).split(":")[0],
        }))
        .sort((a, b) => {
            if (a.date !== b.date) {
                return a.date.localeCompare(b.date);
            }
            if (a.timeFrom !== b.timeFrom) {
                return a.timeFrom.localeCompare(b.timeFrom);
            }
            return a.timeTo.localeCompare(b.timeTo);
        });

function assignTimesheetRowSequentialIds(rows: TimesheetRow[]): TimesheetRow[] {
    let lastDate: string | undefined;
    let indexWithinDate = 0;
    return rows.map((row) => {
        if (row.date !== lastDate) {
            lastDate = row.date;
            indexWithinDate = 0;
        }
        const hideDayDate = indexWithinDate > 0;
        const rowId = `${row.date}-${indexWithinDate}`;
        indexWithinDate += 1;
        return {
            ...row,
            rowId,
            hideDayDate,
        };
    });
}

/** 타임시트 행 생성 로직 이후, 화면에 보이는 시간·청구 열이 같으면 인접 행만 병합 */
const mergeAdjacentTimesheetRowsByVisibleTimeAndCharge = (
    rows: TimesheetRow[]
): TimesheetRow[] => {
    const round1 = (n: number) => Math.round(n * 10) / 10;

    const chargeDisplayKey = (row: TimesheetRow) => {
        /** 올림 청구 시 그리드 Split 열과 동일 값 — 인접 병합 기준을 화면과 일치 */
        const tc = row.timesheetChargeDisplay;
        const wn = tc?.weekdayNormal ?? row.weekdayNormal;
        const wa = tc?.weekdayAfter ?? row.weekdayAfter;
        const wkn = tc?.weekendNormal ?? row.weekendNormal;
        const wka = tc?.weekendAfter ?? row.weekendAfter;
        const travelWeekdayCell =
            row.travelWeekdayDisplay ||
            (row.travelWeekday > 0 ? String(round1(row.travelWeekday)) : "");
        const travelWeekendCell =
            row.travelWeekendDisplay ||
            (row.travelWeekend > 0 ? String(round1(row.travelWeekend)) : "");
        const totalForGrid =
            row.timesheetTotalHoursDisplay ?? row.totalHours;
        return [
            String(round1(totalForGrid)),
            wn > 0 ? String(round1(wn)) : "",
            wa > 0 ? String(round1(wa)) : "",
            wkn > 0 ? String(round1(wkn)) : "",
            wka > 0 ? String(round1(wka)) : "",
            travelWeekdayCell,
            travelWeekendCell,
        ].join("|");
    };

    const rowMergeKey = (row: TimesheetRow) =>
        [row.date, row.timeFrom, row.timeTo, chargeDisplayKey(row)].join("\x1f");

    const merged: TimesheetRow[] = [];
    for (const row of rows) {
        const key = rowMergeKey(row);
        const prev = merged[merged.length - 1];
        if (prev && rowMergeKey(prev) === key) {
            const prevNames = prev.description
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
            const nextNames = row.description
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
            prev.description = Array.from(new Set([...prevNames, ...nextNames]))
                .sort((a, b) => a.localeCompare(b, "ko"))
                .join(", ");

            prev.timesheetChargeDisplay =
                prev.timesheetChargeDisplay ?? row.timesheetChargeDisplay;
            prev.timesheetTotalHoursDisplay =
                prev.timesheetTotalHoursDisplay ??
                row.timesheetTotalHoursDisplay;

            const entryById = new Map<number, TimesheetSourceEntryData>();
            for (const e of prev.sourceEntries) {
                entryById.set(e.id, e);
            }
            for (const e of row.sourceEntries) {
                entryById.set(e.id, e);
            }
            prev.sourceEntries = Array.from(entryById.values()).sort(
                compareTimesheetSourceEntriesByTimeThenId
            );
        } else {
            merged.push({
                ...row,
                sourceEntries: [...row.sourceEntries],
            });
        }
    }

    return assignTimesheetRowSequentialIds(merged);
};

/**
 * 같은 날짜·같은 비고 인원 묶음에서, 종료 시각과 다음 행 시작 시각이 맞닿으면 한 행으로 합친다.
 * (엔트리가 여러 줄로 쪼개져도 타임시트 그리드에는 연속 구간 하나로 보이게)
 */
const mergeConsecutiveTimesheetRowsSamePersonnel = (
    rows: TimesheetRow[]
): TimesheetRow[] => {
    const round1 = (n: number) => Math.round(n * 10) / 10;

    const personnelKeyFromDescription = (description: string) =>
        description
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .sort((a, b) => a.localeCompare(b, "ko"))
            .join("\0");

    const hourToken = (value: string) => {
        const s = String(value ?? "").trim();
        if (!s) {
            return NaN;
        }
        const head = s.includes(":") ? s.split(":")[0] : s;
        const n = Number.parseInt(head, 10);
        return Number.isFinite(n) ? n : NaN;
    };

    const mergeChargeDisplay = (
        a: TimesheetRow["timesheetChargeDisplay"],
        b: TimesheetRow["timesheetChargeDisplay"]
    ): TimesheetRow["timesheetChargeDisplay"] | undefined => {
        const weekdayNormal = round1((a?.weekdayNormal ?? 0) + (b?.weekdayNormal ?? 0));
        const weekdayAfter = round1((a?.weekdayAfter ?? 0) + (b?.weekdayAfter ?? 0));
        const weekendNormal = round1((a?.weekendNormal ?? 0) + (b?.weekendNormal ?? 0));
        const weekendAfter = round1((a?.weekendAfter ?? 0) + (b?.weekendAfter ?? 0));
        if (
            weekdayNormal === 0 &&
            weekdayAfter === 0 &&
            weekendNormal === 0 &&
            weekendAfter === 0
        ) {
            return undefined;
        }
        return {
            weekdayNormal,
            weekdayAfter,
            weekendNormal,
            weekendAfter,
        };
    };

    const combineTwo = (a: TimesheetRow, b: TimesheetRow): TimesheetRow => {
        const entryById = new Map<number, TimesheetSourceEntryData>();
        for (const e of a.sourceEntries) {
            entryById.set(e.id, e);
        }
        for (const e of b.sourceEntries) {
            entryById.set(e.id, e);
        }

        const twSum = round1(a.travelWeekday + b.travelWeekday);
        const teSum = round1(a.travelWeekend + b.travelWeekend);
        /** 병합 시 각 행의 표시 문자열을 공백으로 이어 붙이면 "1 2"처럼 보이므로, 합산 숫자와 동일한 한 칸으로 표시 */
        const travelDisplayFromHours = (hours: number): string | undefined =>
            hours > 0 ? String(round1(hours)) : undefined;

        const totalDispA = a.timesheetTotalHoursDisplay ?? a.totalHours;
        const totalDispB = b.timesheetTotalHoursDisplay ?? b.totalHours;

        return {
            ...a,
            timeTo: b.timeTo,
            baseTimeFrom: a.baseTimeFrom ?? a.timeFrom,
            baseTimeTo: b.baseTimeTo ?? b.timeTo,
            totalHours: round1(a.totalHours + b.totalHours),
            weekdayNormal: round1(a.weekdayNormal + b.weekdayNormal),
            weekdayAfter: round1(a.weekdayAfter + b.weekdayAfter),
            weekendNormal: round1(a.weekendNormal + b.weekendNormal),
            weekendAfter: round1(a.weekendAfter + b.weekendAfter),
            travelWeekday: twSum,
            travelWeekend: teSum,
            travelWeekdayDisplay: travelDisplayFromHours(twSum),
            travelWeekendDisplay: travelDisplayFromHours(teSum),
            timesheetChargeDisplay: mergeChargeDisplay(
                a.timesheetChargeDisplay,
                b.timesheetChargeDisplay
            ),
            timesheetTotalHoursDisplay: round1(totalDispA + totalDispB),
            sourceEntries: Array.from(entryById.values()).sort(
                compareTimesheetSourceEntriesByTimeThenId
            ),
            chargeWindowEnd: b.chargeWindowEnd ?? a.chargeWindowEnd,
        };
    };

    const byGroup = new Map<string, TimesheetRow[]>();
    for (const row of rows) {
        const key = `${row.date}\x1f${personnelKeyFromDescription(row.description)}`;
        const list = byGroup.get(key);
        if (list) {
            list.push(row);
        } else {
            byGroup.set(key, [row]);
        }
    }

    const merged: TimesheetRow[] = [];
    for (const list of byGroup.values()) {
        const sorted = [...list].sort((a, b) => {
            const ah = hourToken(a.timeFrom);
            const bh = hourToken(b.timeFrom);
            if (ah !== bh) {
                return ah - bh;
            }
            return hourToken(a.timeTo) - hourToken(b.timeTo);
        });

        let cur = sorted[0];
        for (let i = 1; i < sorted.length; i++) {
            const next = sorted[i];
            const consecutive =
                hourToken(cur.timeTo) === hourToken(next.timeFrom) &&
                Number.isFinite(hourToken(cur.timeTo));
            if (consecutive) {
                cur = combineTwo(cur, next);
            } else {
                merged.push(cur);
                cur = next;
            }
        }
        merged.push(cur);
    }

    merged.sort((a, b) => {
        if (a.date !== b.date) {
            return a.date.localeCompare(b.date);
        }
        const ah = hourToken(a.timeFrom);
        const bh = hourToken(b.timeFrom);
        if (ah !== bh) {
            return ah - bh;
        }
        return hourToken(a.timeTo) - hourToken(b.timeTo);
    });

    return assignTimesheetRowSequentialIds(merged);
};

interface TimesheetRowModalData {
    rowKey: string;
    sectionTitle: string;
    selectedPersons: string[];
    day: string;
    dateFormatted: string;
    timeFrom: string;
    timeTo: string;
    description: string;
    sourceEntries: TimesheetSourceEntryData[];
    groupSourceEntries: TimesheetSourceEntryData[];
    previousWorkLocations: Record<string, string[]>;
    nextWorkLocations: Record<string, string[]>;
    /** 타임시트 행의 YYYY-MM-DD — 삭제 엔트리 스코프(내 엔트리만 모두 삭제해도 유지) */
    timesheetRowCalendarDate?: string;
}

interface TimesheetDateGroupPanelData {
    blockKey: string;
    sectionTitle: string;
    fullGroupEntries: TimesheetSourceEntryData[];
    workLocationsByDate: Record<string, Record<string, string[]>>;
    /** 패널이 다루는 행 날짜(YYYY-MM-DD) — 엔트리가 모두 삭제된 뒤에도 삭제 목록 스코프 유지 */
    panelCalendarDates?: string[];
    /** Full Group 테이블에서 해당 달력 날짜(YYYY-MM-DD)가 보이도록 스크롤 */
    scrollToFullGroupDate?: string;
    /** 동일 날짜로 다시 스크롤해야 할 때 구분 */
    scrollToFullGroupNonce?: number;
}

type PersonVesselHistoryItem = {
    date: string;
    vessels: string[];
};

type TravelChargeOverrideTarget = "home" | "lodging";

type TravelChargeOverrideValue = {
    target: TravelChargeOverrideTarget;
    updatedAt: number;
};

type TravelChargeOverrideMap = Record<string, TravelChargeOverrideValue>;

type ManualBillableSplitHours = {
    weekdayNormal: number;
    weekdayAfter: number;
    weekendNormal: number;
    weekendAfter: number;
};

type InvoiceExcelExportMode = "rnd" | "normal-person" | "normal-date";

type InvoiceDraftPayloadV1 = InvoiceDraftPayload & {
    version: 1;
    workLogDataList: WorkLogFullData[];
    timesheetRows: TimesheetRow[];
    selectedSkilledFitters: string[];
    selectedFitterRepresentatives: Record<string, string>;
    travelChargeOverrides: TravelChargeOverrideMap;
    entryManualBillableHours: Record<number, number>;
    entryManualBillableSplitHours: Record<number, ManualBillableSplitHours>;
    deletedTimesheetEntries: TimesheetSourceEntryData[];
    selectedTimesheetDateGroupKeys: string[];
    invoiceSkilledFitterByTimesheetRowKey?: Record<string, string | string[]>;
    invoiceSkilledFitterOptOutByTimesheetRowKey?: Record<string, string[]>;
    entryInvoiceSkilledFitterByEntryId?: Record<number, string>;
    invoiceWorkItemOverride?: string | null;
    invoiceWorkPlaceOverride?: string | null;
    invoiceHullNoOverride?: string | null;
    invoiceEngineTypeOverride?: string | null;
    invoiceWorkPeriodPlaceOverride?: string | null;
    invoicePoNumberOverride?: string | null;
    invoiceInvoiceNumberOverride?: string | null;
    timesheetCommentOverridesBySectionKey?: Record<
        string,
        TimesheetCommentOverrideState
    >;
};

type InvoiceInlineEditFieldKey =
    | "workPlace"
    | "shipName"
    | "hullNo"
    | "engineType"
    | "workPeriodPlace"
    | "timesheetPoNumber"
    | "rdTimesheetPoNumber"
    | "jobDescriptionPoNumber"
    | "invoicePoNumber"
    | "invoiceNumber";

type InvoiceUndoSnapshot = {
    workLogDataList: WorkLogFullData[];
    travelChargeOverrides: TravelChargeOverrideMap;
    entryManualBillableHours: Record<number, number>;
    entryManualBillableSplitHours: Record<number, ManualBillableSplitHours>;
    deletedTimesheetEntries: TimesheetSourceEntryData[];
    invoiceSkilledFitterByTimesheetRowKey: Record<string, string[]>;
    invoiceSkilledFitterOptOutByTimesheetRowKey: Record<string, string[]>;
    selectedTimesheetDateGroupPanel: TimesheetDateGroupPanelData | null;
    selectedTimesheetRow: TimesheetRowModalData | null;
    /** null = 보고서 목적 합성 표기 */
    invoiceWorkItemOverride: string | null;
    invoiceWorkPlaceOverride: string | null;
    invoiceHullNoOverride: string | null;
    invoiceEngineTypeOverride: string | null;
    invoiceWorkPeriodPlaceOverride: string | null;
    invoicePoNumberOverride: string | null;
    invoiceInvoiceNumberOverride: string | null;
};

const MAX_INVOICE_UNDO = 40;

/** 한글(호환 자모·음절) 제거 후 남은 문자열 길이 — 영문·숫자·기호 등 비한글 구간 길이 비교용 */
const KOREAN_SCRIPT_RE =
    /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/g;

function nonKoreanTrimmedLength(s: string): number {
    return s.replace(KOREAN_SCRIPT_RE, "").trim().length;
}

/**
 * Work Item 기본값: 선택된 보고서 목적(subject) 중, 한글을 제외한 나머지가 가장 긴 것 하나.
 * 동점이면 보고서 목록 순서상 앞선 것. 모두 한글뿐이면 원문 전체 길이가 가장 긴 목적 하나(동점 시 앞선 것).
 */
function pickDefaultWorkItemSubject(rows: WorkLogFullData[]): string {
    let best: { full: string; score: number } | null = null;
    for (const row of rows) {
        const full = row.workLog.subject?.trim() ?? "";
        if (!full) continue;
        const score = nonKoreanTrimmedLength(full);
        if (best === null) {
            best = { full, score };
            continue;
        }
        if (score > best.score) {
            best = { full, score };
        }
    }
    if (!best) {
        return "";
    }
    if (best.score > 0) {
        return best.full;
    }
    let longest = "";
    for (const row of rows) {
        const full = row.workLog.subject?.trim() ?? "";
        if (full.length > longest.length) {
            longest = full;
        }
    }
    return longest;
}

/** 인보이스 섹션 Work Item 표시값(override 또는 보고서 기본값) */
function resolveInvoiceWorkItemDisplay(
    invoiceWorkItemOverride: string | null,
    workLogDataList: WorkLogFullData[]
): string {
    if (invoiceWorkItemOverride !== null) {
        return invoiceWorkItemOverride.trim();
    }
    return pickDefaultWorkItemSubject(workLogDataList).trim();
}

function cloneInvoiceUndoSnapshot(s: InvoiceUndoSnapshot): InvoiceUndoSnapshot {
    return {
        workLogDataList: JSON.parse(JSON.stringify(s.workLogDataList)) as WorkLogFullData[],
        travelChargeOverrides: { ...s.travelChargeOverrides },
        entryManualBillableHours: { ...s.entryManualBillableHours },
        entryManualBillableSplitHours: JSON.parse(
            JSON.stringify(s.entryManualBillableSplitHours ?? {})
        ) as Record<number, ManualBillableSplitHours>,
        deletedTimesheetEntries: JSON.parse(
            JSON.stringify(s.deletedTimesheetEntries ?? [])
        ) as TimesheetSourceEntryData[],
        invoiceSkilledFitterByTimesheetRowKey: Object.fromEntries(
            Object.entries(s.invoiceSkilledFitterByTimesheetRowKey ?? {}).map(
                ([k, names]) => [k, [...(names ?? [])]]
            )
        ),
        invoiceSkilledFitterOptOutByTimesheetRowKey: Object.fromEntries(
            Object.entries(s.invoiceSkilledFitterOptOutByTimesheetRowKey ?? {}).map(
                ([k, names]) => [k, [...(names ?? [])]]
            )
        ),
        selectedTimesheetDateGroupPanel: s.selectedTimesheetDateGroupPanel
            ? (JSON.parse(
                  JSON.stringify(s.selectedTimesheetDateGroupPanel)
              ) as TimesheetDateGroupPanelData)
            : null,
        selectedTimesheetRow: s.selectedTimesheetRow
            ? (JSON.parse(JSON.stringify(s.selectedTimesheetRow)) as TimesheetRowModalData)
            : null,
        invoiceWorkItemOverride:
            s.invoiceWorkItemOverride === undefined || s.invoiceWorkItemOverride === null
                ? null
                : s.invoiceWorkItemOverride,
        invoiceWorkPlaceOverride:
            s.invoiceWorkPlaceOverride === undefined || s.invoiceWorkPlaceOverride === null
                ? null
                : s.invoiceWorkPlaceOverride,
        invoiceHullNoOverride:
            s.invoiceHullNoOverride === undefined || s.invoiceHullNoOverride === null
                ? null
                : s.invoiceHullNoOverride,
        invoiceEngineTypeOverride:
            s.invoiceEngineTypeOverride === undefined ||
            s.invoiceEngineTypeOverride === null
                ? null
                : s.invoiceEngineTypeOverride,
        invoiceWorkPeriodPlaceOverride:
            s.invoiceWorkPeriodPlaceOverride === undefined ||
            s.invoiceWorkPeriodPlaceOverride === null
                ? null
                : s.invoiceWorkPeriodPlaceOverride,
        invoicePoNumberOverride:
            s.invoicePoNumberOverride === undefined ||
            s.invoicePoNumberOverride === null
                ? null
                : s.invoicePoNumberOverride,
        invoiceInvoiceNumberOverride:
            s.invoiceInvoiceNumberOverride === undefined ||
            s.invoiceInvoiceNumberOverride === null
                ? null
                : s.invoiceInvoiceNumberOverride,
    };
}

interface PersonnelEditorState {
    scopeKey: string;
    scopeTitle: string;
    mode: "engineer" | "mechanic";
    people: string[];
}

interface PersonnelSelectionCandidate {
    name: string;
    displayName: string;
    selected: boolean;
}

type NormalTimesheetSection = {
    key: string;
    title: string;
    people: string[];
    rows: TimesheetRow[];
};

type WorkLogEntryItem = WorkLogFullData["entries"][number];
type WorkLocationContext = Record<string, string[]>;
type WorkLocationContextByDate = Record<string, WorkLocationContext>;

/** Entry edit highlight baseline — synced on save and undo */
export type TimesheetEntryEditBaseline = {
    descType: string;
    dateFrom: string;
    dateTo: string;
    timeFrom: string;
    timeTo: string;
    details: string;
    manualBillableHours?: number;
};

function buildTimesheetEntryEditBaselineMap(
    workLogs: WorkLogFullData[],
    manualMap: Record<number, number>
): Record<number, TimesheetEntryEditBaseline> {
    return Object.fromEntries(
        workLogs.flatMap((data) =>
            data.entries.map(
                (entry) =>
                    [
                        entry.id,
                        {
                            descType: entry.descType,
                            dateFrom: entry.dateFrom,
                            dateTo: entry.dateTo,
                            timeFrom: entry.timeFrom ?? "",
                            timeTo: entry.timeTo ?? "",
                            details: entry.details ?? "",
                            manualBillableHours: manualMap[entry.id],
                        },
                    ] as const
            )
        )
    );
}

type InvoiceTimesheetEntry = WorkLogEntryItem & {
    workLogId: number;
    location: string | null;
    sourceEntryIds: number[];
    /** 자택 고정 청구시간을 반영해 시간 구간 자체를 이미 보정했는지 여부 */
    fixedHomeTravelWindowApplied?: boolean;
    /** 강동동 공장 경유 이동에서 자택↔공장 시간을 이미 잘라낸 구간인지 여부 */
    gangdongHomeLegTrimmed?: boolean;
    /** 강동동 공장 경유 이동의 원래(자르기 전) 구간. 인원별 자택↔공장 시간 적용용 */
    gangdongViaRawStartMs?: number;
    gangdongViaRawEndMs?: number;
};

const SKILLED_FITTER_PRIORITY = [...SKILLED_FITTER_KOREAN_NAMES];
const SKILLED_FITTER_SET = SKILLED_FITTER_NAME_SET;

/** 프로필 username → 영문 표기 보정 (인보이스 페이지 전역) */
const INVOICE_ENGLISH_NAME_OVERRIDES: Record<string, string> = {
    "JH An": "JH Ahn",
};
const INVOICE_ENGLISH_NAME_BY_KOREAN: Record<string, string> = {
    안재훈: "JH Ahn",
};

/** 기본 Skilled fitter 1순위 풀(동순위). 타임시트에 이 중 한 명이라도 있으면 이들만 엔트리 수로 경쟁. */
const DEFAULT_SKILLED_FITTER_TIER1 = [
    "김춘근",
    "안재훈",
    "온권태",
] as const;
const DEFAULT_SKILLED_FITTER_TIER1_SET = new Set<string>(
    DEFAULT_SKILLED_FITTER_TIER1
);

/**
 * 잡 디스크립션 지정 스킬드가 해당 날짜의 작업에 없을 때만 인보이스 스킬드 겹침 풀에 넣는 후보.
 * A티어가 B티어보다 우선(총 작업분 동점 시).
 */
const TEMP_INVOICE_SKILLED_FALLBACK_TIER_B_NAMES = ["정영철", "이효익", "정상민"] as const;
const TEMP_INVOICE_SKILLED_FALLBACK_TIER_B_SET = new Set<string>(
    TEMP_INVOICE_SKILLED_FALLBACK_TIER_B_NAMES.filter((n) =>
        SKILLED_FITTER_NAME_SET.has(n)
    )
);
const TEMP_INVOICE_SKILLED_FALLBACK_POOL_SET = new Set<string>([
    ...DEFAULT_SKILLED_FITTER_TIER1_SET,
    ...TEMP_INVOICE_SKILLED_FALLBACK_TIER_B_SET,
]);

/** 겹침 승자 정렬: 총 작업분 → A/B 티어 → 이름. */
const getInvoiceSkilledOverlapTierRank = (name: string): number => {
    if (DEFAULT_SKILLED_FITTER_TIER1_SET.has(name)) {
        return 0;
    }
    if (TEMP_INVOICE_SKILLED_FALLBACK_TIER_B_SET.has(name)) {
        return 1;
    }
    return 2;
};

const SKILLED_FITTER_ENTRY_COUNT_DESC_TYPES = new Set([
    "이동",
    "작업",
    "대기",
]);

const countSkilledFitterRowsByPerson = (
    workLogs: readonly WorkLogFullData[]
): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const wl of workLogs) {
        for (const entry of wl.entries) {
            const dt = (entry.descType ?? "").trim();
            if (!SKILLED_FITTER_ENTRY_COUNT_DESC_TYPES.has(dt)) {
                continue;
            }
            for (const person of entry.persons ?? []) {
                if (!person || !SKILLED_FITTER_SET.has(person)) {
                    continue;
                }
                counts.set(person, (counts.get(person) ?? 0) + 1);
            }
        }
    }
    return counts;
};

const pickDefaultSkilledFitterByEntryCount = (
    timesheetPeople: readonly string[],
    workLogs: readonly WorkLogFullData[]
): string | null => {
    const inTimesheet = SKILLED_FITTER_KOREAN_NAMES.filter((name) =>
        timesheetPeople.includes(name)
    );
    if (inTimesheet.length === 0) {
        return null;
    }

    const counts = countSkilledFitterRowsByPerson(workLogs);
    const tier1InTimesheet = inTimesheet.filter((name) =>
        DEFAULT_SKILLED_FITTER_TIER1_SET.has(name)
    );
    const pool =
        tier1InTimesheet.length > 0 ? tier1InTimesheet : inTimesheet;

    const sorted = [...pool].sort((a, b) => {
        const ca = counts.get(a) ?? 0;
        const cb = counts.get(b) ?? 0;
        if (cb !== ca) {
            return cb - ca;
        }
        return a.localeCompare(b, "ko");
    });
    return sorted[0] ?? null;
};
const PERSON_MENTION_PRIORITY = [
    "김춘근",
    "안재훈",
    "온권태",
    "정영철",
    "이효익",
    "정상민",
    "김동민",
    "성기형",
    "류성관",
    "우상윤",
    "김희규",
    "이종훈",
    "조용남",
    "박영성",
    "김민규",
    "문채훈",
    "김상민",
];
const PERSON_MENTION_PRIORITY_INDEX = new Map(
    PERSON_MENTION_PRIORITY.map((name, index) => [name, index] as const)
);
const MONTH_LABELS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
];

type InvoiceWorkInterval = { startMs: number; endMs: number; minutes: number };

type SkilledOverlapSourceEntry = Pick<
    TimesheetSourceEntryData,
    "id" | "dateFrom" | "dateTo" | "timeFrom" | "timeTo" | "descType" | "persons"
>;

const isWorkOrWaitForSkilledOverlap = (descType: string | undefined) => {
    const t = (descType ?? "").trim();
    return t === "작업" || t === "대기";
};

function intervalFromWorkWaitEntry(
    entry: SkilledOverlapSourceEntry,
    toDateSafe: (date: string, time: string) => Date
): InvoiceWorkInterval | null {
    if (!entry.dateFrom || !entry.dateTo || !entry.timeFrom || !entry.timeTo) {
        return null;
    }
    const startMs = toDateSafe(entry.dateFrom, entry.timeFrom).getTime();
    const endMs = toDateSafe(entry.dateTo, entry.timeTo).getTime();
    if (
        Number.isNaN(startMs) ||
        Number.isNaN(endMs) ||
        endMs <= startMs
    ) {
        return null;
    }
    return {
        startMs,
        endMs,
        minutes: Math.floor((endMs - startMs) / 60000),
    };
}

/** 해당 행의 작업·대기 엔트리 전체를 덮는 최소 외곽 구간(비고만 있는 스킬드용). */
function mergeRowWorkWaitEnvelope(
    entries: readonly SkilledOverlapSourceEntry[],
    toDateSafe: (date: string, time: string) => Date
): InvoiceWorkInterval | null {
    let minStart = Number.POSITIVE_INFINITY;
    let maxEnd = Number.NEGATIVE_INFINITY;
    for (const e of entries) {
        const iv = intervalFromWorkWaitEntry(e, toDateSafe);
        if (!iv) {
            continue;
        }
        minStart = Math.min(minStart, iv.startMs);
        maxEnd = Math.max(maxEnd, iv.endMs);
    }
    if (
        !Number.isFinite(minStart) ||
        !Number.isFinite(maxEnd) ||
        maxEnd <= minStart
    ) {
        return null;
    }
    return {
        startMs: minStart,
        endMs: maxEnd,
        minutes: Math.floor((maxEnd - minStart) / 60000),
    };
}

/**
 * 인보이스 인력 합계·표시와 동일: 날짜별 실제 스킬드 청구 대상 인원 집합.
 * 작업·대기 겹침 시 총 작업분 우선; 해당 구간이 없는 날(이동만)은 잡 디스크립션 지정 스킬드가 타임시트에 있으면 포함.
 */
function buildEffectiveSkilledByDateForInvoice(
    rows: readonly TimesheetRow[],
    selectedSkilledFitters: readonly string[],
    toDateSafe: (date: string, time: string) => Date
): Map<string, Set<string>> {
    const selectedSkilledSet = new Set(
        selectedSkilledFitters.filter((person) => SKILLED_FITTER_SET.has(person))
    );

    const datesWithJobSkilledInWork = new Set<string>();
    for (const row of rows) {
        for (const entry of row.sourceEntries) {
            if (entry.descType !== "작업" || !entry.dateFrom) {
                continue;
            }
            for (const person of entry.persons ?? []) {
                if (selectedSkilledSet.has(person)) {
                    datesWithJobSkilledInWork.add(entry.dateFrom);
                    break;
                }
            }
        }
    }

    const workIntervalsByDatePerson = new Map<
        string,
        Map<string, InvoiceWorkInterval[]>
    >();
    const seenWorkIntervalKeys = new Set<string>();

    for (const row of rows) {
        const workWaitEntries = row.sourceEntries.filter(
            (e): e is TimesheetSourceEntryData =>
                isWorkOrWaitForSkilledOverlap(e.descType) &&
                Boolean(e.dateFrom && e.dateTo && e.timeFrom && e.timeTo)
        );
        if (workWaitEntries.length === 0) {
            continue;
        }
        const rowEnvelope = mergeRowWorkWaitEnvelope(workWaitEntries, toDateSafe);
        const dateKey = row.date;
        const allowFallbackCandidates =
            !datesWithJobSkilledInWork.has(dateKey);

        const rowPeople = row.description
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);

        for (const person of rowPeople) {
            const inJobPool = selectedSkilledSet.has(person);
            const inFallbackPool =
                allowFallbackCandidates &&
                TEMP_INVOICE_SKILLED_FALLBACK_POOL_SET.has(person);
            if (!inJobPool && !inFallbackPool) {
                continue;
            }
            let addedForPerson = false;
            for (const entry of workWaitEntries) {
                if (!(entry.persons ?? []).includes(person)) {
                    continue;
                }
                const interval = intervalFromWorkWaitEntry(entry, toDateSafe);
                if (!interval) {
                    continue;
                }
                const dedupeKey = `${dateKey}|${entry.id}|${person}`;
                if (seenWorkIntervalKeys.has(dedupeKey)) {
                    continue;
                }
                seenWorkIntervalKeys.add(dedupeKey);
                let byPerson = workIntervalsByDatePerson.get(dateKey);
                if (!byPerson) {
                    byPerson = new Map<string, InvoiceWorkInterval[]>();
                    workIntervalsByDatePerson.set(dateKey, byPerson);
                }
                if (!byPerson.has(person)) {
                    byPerson.set(person, []);
                }
                byPerson.get(person)!.push(interval);
                addedForPerson = true;
            }
            if (!addedForPerson && rowEnvelope) {
                const dedupeKey = `${dateKey}|${row.rowId}|env|${person}`;
                if (seenWorkIntervalKeys.has(dedupeKey)) {
                    continue;
                }
                seenWorkIntervalKeys.add(dedupeKey);
                let byPerson = workIntervalsByDatePerson.get(dateKey);
                if (!byPerson) {
                    byPerson = new Map<string, InvoiceWorkInterval[]>();
                    workIntervalsByDatePerson.set(dateKey, byPerson);
                }
                if (!byPerson.has(person)) {
                    byPerson.set(person, []);
                }
                byPerson.get(person)!.push(rowEnvelope);
            }
        }
    }

    const effectiveSkilledByDate = new Map<string, Set<string>>();
    workIntervalsByDatePerson.forEach((byPerson, date) => {
        const people = Array.from(byPerson.keys());
        if (people.length === 0) {
            return;
        }
        if (people.length === 1) {
            effectiveSkilledByDate.set(date, new Set(people));
            return;
        }
        const overlaps = (left: string, right: string) =>
            (byPerson.get(left) ?? []).some((li) =>
                (byPerson.get(right) ?? []).some(
                    (ri) => li.startMs < ri.endMs && ri.startMs < li.endMs
                )
            );
        const visited = new Set<string>();
        const winners = new Set<string>();
        people.forEach((person) => {
            if (visited.has(person)) {
                return;
            }
            const stack = [person];
            visited.add(person);
            const component: string[] = [];
            while (stack.length > 0) {
                const current = stack.pop()!;
                component.push(current);
                people.forEach((candidate) => {
                    if (visited.has(candidate) || candidate === current) {
                        return;
                    }
                    if (overlaps(current, candidate)) {
                        visited.add(candidate);
                        stack.push(candidate);
                    }
                });
            }
            if (component.length === 1) {
                winners.add(component[0]);
                return;
            }
            const winner = [...component].sort((a, b) => {
                const aMinutes = (byPerson.get(a) ?? []).reduce(
                    (sum, interval) => sum + interval.minutes,
                    0
                );
                const bMinutes = (byPerson.get(b) ?? []).reduce(
                    (sum, interval) => sum + interval.minutes,
                    0
                );
                if (aMinutes !== bMinutes) {
                    return bMinutes - aMinutes;
                }
                const tierDiff =
                    getInvoiceSkilledOverlapTierRank(a) -
                    getInvoiceSkilledOverlapTierRank(b);
                if (tierDiff !== 0) {
                    return tierDiff;
                }
                return a.localeCompare(b, "ko");
            })[0];
            winners.add(winner);
        });
        effectiveSkilledByDate.set(date, winners);
    });

    /**
     * 작업·대기가 없는 날(이동만): 잡 디스크립션 지정 스킬드가 타임시트에 있으면
     * 포함한다. 다만 같은 날 여러 명이면 겹침 승자와 동일하게 1명만 남긴다
     * (티어 → 이름). 전원 포함하면 스킬드가 중복 청구·표시된다.
     */
    if (selectedSkilledSet.size > 0) {
        const travelOnlyCandidatesByDate = new Map<string, Set<string>>();
        for (const row of rows) {
            const dateKey = row.date;
            if (!dateKey || workIntervalsByDatePerson.has(dateKey)) {
                continue;
            }
            const rowPeople = row.description
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
            for (const person of rowPeople) {
                if (!selectedSkilledSet.has(person)) {
                    continue;
                }
                let daySet = travelOnlyCandidatesByDate.get(dateKey);
                if (!daySet) {
                    daySet = new Set<string>();
                    travelOnlyCandidatesByDate.set(dateKey, daySet);
                }
                daySet.add(person);
            }
        }
        travelOnlyCandidatesByDate.forEach((candidates, date) => {
            const winner = [...candidates].sort((a, b) => {
                const tierDiff =
                    getInvoiceSkilledOverlapTierRank(a) -
                    getInvoiceSkilledOverlapTierRank(b);
                if (tierDiff !== 0) {
                    return tierDiff;
                }
                return a.localeCompare(b, "ko");
            })[0];
            if (winner) {
                effectiveSkilledByDate.set(date, new Set([winner]));
            }
        });
    }

    return effectiveSkilledByDate;
}

function migrateEntrySkilledMapToTimesheetRowKeys(
    timesheetRows: readonly TimesheetRow[],
    entryMap: Record<number, string>
): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [eidStr, person] of Object.entries(entryMap)) {
        const eid = Number(eidStr);
        if (!Number.isFinite(eid) || !person?.trim()) {
            continue;
        }
        const row = timesheetRows.find((r) =>
            r.sourceEntries.some((e) => e.id === eid)
        );
        if (!row) {
            continue;
        }
        const key = getTimesheetRowSkilledIdentityKey(row);
        const name = person.trim();
        const cur = out[key] ?? [];
        if (!cur.includes(name)) {
            out[key] = [...cur, name];
        }
    }
    return out;
}

function normalizeInvoiceSkilledRowKeyRecordFromPayload(
    raw: unknown
): Record<string, string[]> {
    if (!raw || typeof raw !== "object") {
        return {};
    }
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const key = k.trim();
        if (!key) {
            continue;
        }
        if (typeof v === "string") {
            const name = v.trim();
            if (name) {
                out[key] = [name];
            }
            continue;
        }
        if (Array.isArray(v)) {
            const names = v
                .filter((item): item is string => typeof item === "string")
                .map((s) => s.trim())
                .filter(Boolean);
            if (names.length > 0) {
                out[key] = Array.from(new Set(names));
            }
        }
    }
    return out;
}

function normalizeInvoiceSkilledOptOutByRowKeyFromPayload(
    raw: unknown
): Record<string, string[]> {
    if (!raw || typeof raw !== "object") {
        return {};
    }
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const key = k.trim();
        if (!key) {
            continue;
        }
        if (typeof v === "string") {
            const name = v.trim();
            if (name) {
                out[key] = [name];
            }
            continue;
        }
        if (Array.isArray(v)) {
            const names = v
                .filter((item): item is string => typeof item === "string")
                .map((s) => s.trim())
                .filter(Boolean);
            if (names.length > 0) {
                out[key] = Array.from(new Set(names));
            }
        }
    }
    return out;
}

function normalizeEntryInvoiceSkilledRecordFromPayload(
    raw: unknown
): Record<number, string> {
    if (!raw || typeof raw !== "object") {
        return {};
    }
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const id = Number(k);
        if (!Number.isFinite(id) || typeof v !== "string") {
            continue;
        }
        const name = v.trim();
        if (!name) {
            continue;
        }
        out[id] = name;
    }
    return out;
}

function PersonnelSelectionModal({
    isOpen,
    onClose,
    title,
    scopeTitle,
    candidates,
    onCandidateClick,
}: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    scopeTitle: string;
    candidates: PersonnelSelectionCandidate[];
    onCandidateClick: (name: string) => void;
}) {
    return (
        <BaseModal
            isOpen={isOpen}
            onClose={onClose}
            title={title}
            maxWidth="max-w-[720px]"
        >
            <div className="space-y-4">
                <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
                    <div className="font-semibold text-gray-900">{scopeTitle}</div>
                </div>

                {candidates.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-500">
                        선택할 수 있는 인원이 없습니다.
                    </div>
                ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {candidates.map((candidate) => (
                            <button
                                key={candidate.name}
                                type="button"
                                className={`relative rounded-xl border px-4 py-4 text-left transition-colors ${
                                    candidate.selected
                                        ? "border-blue-500 bg-blue-50 text-blue-700"
                                        : "border-gray-200 bg-white text-gray-900 hover:border-blue-200 hover:bg-gray-50"
                                }`}
                                onClick={() => onCandidateClick(candidate.name)}
                            >
                                <div className="text-sm font-semibold">
                                    {candidate.name}
                                </div>
                                <div className="mt-1 text-xs text-gray-500">
                                    {candidate.displayName}
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </BaseModal>
    );
}

function InvoiceDraftLoadModal({
    isOpen,
    onClose,
    drafts,
    loading,
    onRefresh,
    onSelectDraft,
}: {
    isOpen: boolean;
    onClose: () => void;
    drafts: InvoiceDraftRow[];
    loading: boolean;
    onRefresh: () => void;
    onSelectDraft: (draftId: string) => void;
}) {
    return (
        <BaseModal
            isOpen={isOpen}
            onClose={onClose}
            title="인보이스 드래프트 불러오기"
            maxWidth="max-w-2xl"
            footer={
                <>
                    <button
                        type="button"
                        className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                        onClick={onClose}
                    >
                        닫기
                    </button>
                    <button
                        type="button"
                        className="rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:pointer-events-none disabled:opacity-50"
                        onClick={onRefresh}
                        disabled={loading}
                    >
                        새로고침
                    </button>
                </>
            }
        >
            {loading ? (
                <div className="rounded-xl border border-gray-200 px-4 py-8 text-center text-sm text-gray-500">
                    드래프트를 불러오는 중입니다...
                </div>
            ) : drafts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-500">
                    저장된 드래프트가 없습니다.
                </div>
            ) : (
                <ul className="space-y-2">
                    {drafts.map((draft) => (
                        <li key={draft.id}>
                            <button
                                type="button"
                                onClick={() => onSelectDraft(draft.id)}
                                className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-left transition-colors hover:border-blue-200 hover:bg-blue-50/60"
                            >
                                <div className="text-sm font-semibold text-gray-900">
                                    {draft.title}
                                </div>
                                <div className="mt-1 text-xs text-gray-600">
                                    보고서 {draft.work_log_ids.length}건 · 상태{" "}
                                    {draft.status === "final" ? "Final" : "Draft"}
                                </div>
                                <div className="mt-1 text-[11px] text-gray-500">
                                    수정: {new Date(draft.updated_at).toLocaleString("ko-KR")}
                                </div>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </BaseModal>
    );
}

export default function InvoiceCreatePage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const invoiceDraftIdParam = searchParams.get("draftId");
    const workLogIdsParam =
        searchParams.get("workLogIds") ?? searchParams.get("workLogId");
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const [workLogDataList, setWorkLogDataList] = useState<WorkLogFullData[]>([]);
    const [timesheetRows, setTimesheetRows] = useState<TimesheetRow[]>([]);
    const [profileUsernameMap, setProfileUsernameMap] = useState<
        Record<string, string>
    >({});
    const [personVesselHistoryByPerson, setPersonVesselHistoryByPerson] =
        useState<Record<string, PersonVesselHistoryItem[]>>({});
    const [selectedSkilledFitters, setSelectedSkilledFitters] = useState<
        string[]
    >([]);
    const [selectedFitterRepresentatives, setSelectedFitterRepresentatives] =
        useState<Record<string, string>>({});
    const [personnelEditor, setPersonnelEditor] =
        useState<PersonnelEditorState | null>(null);
    const [invoiceWorkItemOverride, setInvoiceWorkItemOverride] = useState<
        string | null
    >(null);
    const [invoiceWorkPlaceOverride, setInvoiceWorkPlaceOverride] = useState<
        string | null
    >(null);
    const [invoiceHullNoOverride, setInvoiceHullNoOverride] = useState<
        string | null
    >(null);
    const [invoiceEngineTypeOverride, setInvoiceEngineTypeOverride] = useState<
        string | null
    >(null);
    const [invoiceWorkPeriodPlaceOverride, setInvoiceWorkPeriodPlaceOverride] =
        useState<string | null>(null);
    const [invoicePoNumberOverride, setInvoicePoNumberOverride] = useState<
        string | null
    >(null);
    const [invoiceInvoiceNumberOverride, setInvoiceInvoiceNumberOverride] =
        useState<string | null>(null);
    const [invoiceInlineEditField, setInvoiceInlineEditField] =
        useState<InvoiceInlineEditFieldKey | null>(null);
    const [invoiceInlineEditDraft, setInvoiceInlineEditDraft] = useState("");
    const [invoiceInlineEditDefault, setInvoiceInlineEditDefault] =
        useState("");
    const invoiceInlineEditInputRef = useRef<HTMLInputElement | null>(null);
    const invoiceInlineEditSkipCommitRef = useRef(false);
    const [invoiceReportsModalOpen, setInvoiceReportsModalOpen] =
        useState(false);
    const [invoiceWorkItemModalOpen, setInvoiceWorkItemModalOpen] =
        useState(false);
    const [invoiceWorkItemModalDraft, setInvoiceWorkItemModalDraft] =
        useState("");
    /** Work Item 모달: 좌측에서 선택한 보고서 id (카드 하이라이트·textarea 연동) */
    const [invoiceWorkItemModalSelectedReportId, setInvoiceWorkItemModalSelectedReportId] =
        useState<number | null>(null);
    const [holidayDateSet, setHolidayDateSet] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(false);
    const [selectedTimesheetRow, setSelectedTimesheetRow] =
        useState<TimesheetRowModalData | null>(null);
    const [selectedTimesheetDateGroupKeys, setSelectedTimesheetDateGroupKeys] =
        useState<string[]>([]);
    const [selectedTimesheetDateGroupAnchorKey, setSelectedTimesheetDateGroupAnchorKey] =
        useState<string | null>(null);
    const [selectedTimesheetDateGroupPanel, setSelectedTimesheetDateGroupPanel] =
        useState<TimesheetDateGroupPanelData | null>(null);
    const [travelChargeOverrides, setTravelChargeOverrides] =
        useState<TravelChargeOverrideMap>({});
    /** 엔트리별 수동 청구시간(시). 이동 묶음은 구성 엔트리가 모두 값이 있을 때 합산 적용 */
    const [entryManualBillableHours, setEntryManualBillableHours] = useState<
        Record<number, number>
    >({});
    const [entryManualBillableSplitHours, setEntryManualBillableSplitHours] =
        useState<Record<number, ManualBillableSplitHours>>({});
    const invoiceUndoPastRef = useRef<InvoiceUndoSnapshot[]>([]);
    const invoiceUndoFutureRef = useRef<InvoiceUndoSnapshot[]>([]);
    const latestInvoiceStateRef = useRef<InvoiceUndoSnapshot | null>(null);
    const pushInvoiceUndoSnapshotRef = useRef<() => void>(() => {});
    const [invoiceUndoRedoCounts, setInvoiceUndoRedoCounts] = useState({
        past: 0,
        future: 0,
    });
    const [hoveredTimesheetRowKey, setHoveredTimesheetRowKey] = useState<
        string | null
    >(null);
    const [hoveredTimesheetDateGroupKey, setHoveredTimesheetDateGroupKey] =
        useState<string | null>(null);
    const [invoiceDocumentExportOpen, setInvoiceDocumentExportOpen] =
        useState(false);
    const invoiceDocumentExportRef = useRef<HTMLDivElement | null>(null);
    const [invoicePdfMenuOpen, setInvoicePdfMenuOpen] = useState(false);
    const [invoicePdfSelectedIds, setInvoicePdfSelectedIds] = useState<number[]>(
        []
    );
    const [invoicePdfDownloadIds, setInvoicePdfDownloadIds] = useState<
        number[]
    >([]);
    const [invoicePdfDownloadNonce, setInvoicePdfDownloadNonce] = useState(0);
    const invoicePdfMenuButtonRef = useRef<HTMLButtonElement | null>(null);
    const invoicePdfMenuPanelRef = useRef<HTMLDivElement | null>(null);
    const [invoiceExcelExporting, setInvoiceExcelExporting] = useState(false);
    const [invoiceExcelTemplateModalOpen, setInvoiceExcelTemplateModalOpen] =
        useState(false);
    const [invoiceExcelModalStep, setInvoiceExcelModalStep] = useState<
        "root" | "normal"
    >("root");
    /** 타임시트 행 클릭으로 Date Group 패널을 연 경우 행 하이라이트 */
    const [timesheetRowSidebarHighlightKey, setTimesheetRowSidebarHighlightKey] =
        useState<string | null>(null);
    const [timesheetView, setTimesheetView] = useState<"rnd" | "normal">("rnd");
    /** R&D 타임시트 행: 참여자 이름 대신 요약 문구(예: KT On (Skilled fitter) and 5 fitters) */
    const [rdTimesheetRowSummaryMode, setRdTimesheetRowSummaryMode] =
        useState(false);
    const [normalTimesheetIndex, setNormalTimesheetIndex] = useState(0);
    const [normalTimesheetGrouping, setNormalTimesheetGrouping] = useState<
        "person" | "date"
    >("person");
    const [mealCountAdjustmentsBySectionDate, setMealCountAdjustmentsBySectionDate] =
        useState<Record<string, MealCountAdjustmentEntry>>({});
    const [lodgingCountAdjustmentsBySectionDate, setLodgingCountAdjustmentsBySectionDate] =
        useState<Record<string, MealCountAdjustmentEntry>>({});
    const [timesheetCommentOverridesBySectionKey, setTimesheetCommentOverridesBySectionKey] =
        useState<Record<string, TimesheetCommentOverrideState>>({});
    const [timesheetCommentAddModalOpen, setTimesheetCommentAddModalOpen] =
        useState(false);
    const [timesheetCommentAddModalDraft, setTimesheetCommentAddModalDraft] =
        useState("");
    const [timesheetCommentAddModalSectionKey, setTimesheetCommentAddModalSectionKey] =
        useState<string | null>(null);
    const [snackReplacePanelOpen, setSnackReplacePanelOpen] = useState(false);
    const [snackReplaceMeal, setSnackReplaceMeal] = useState<"Lunch" | "Dinner">(
        "Lunch"
    );
    const [snackReplaceDate, setSnackReplaceDate] = useState("");
    const [timesheetCommentTrashModalOpen, setTimesheetCommentTrashModalOpen] =
        useState(false);
    const [timesheetCommentTrashModalSectionKey, setTimesheetCommentTrashModalSectionKey] =
        useState<string | null>(null);
    const [timesheetCommentInlineEdit, setTimesheetCommentInlineEdit] = useState<{
        sectionKey: string;
        sourceKey: string;
        isManual: boolean;
        draft: string;
    } | null>(null);
    const timesheetCommentInlineEditInputRef = useRef<HTMLInputElement | null>(
        null
    );
    const timesheetCommentInlineEditSkipCommitRef = useRef(false);
    const timesheetCommentUndoPastRef = useRef<
        Record<string, TimesheetCommentOverrideState[]>
    >({});
    const timesheetCommentUndoFutureRef = useRef<
        Record<string, TimesheetCommentOverrideState[]>
    >({});
    const [timesheetCommentUndoRedoTick, setTimesheetCommentUndoRedoTick] = useState(0);
    const invoiceDraftAutoLoadRequestRef = useRef(0);
    const duplicateTimesheetEntryIdRef = useRef(-1);
    /** normalTimesheetSectionsByPerson 정의 이후 매 렌더에서 갱신 — 인원별 `::date::` 조정을 R&D 등에서 조회 */
    const resolveNormalPersonDateScopedMealAdjustmentRef = useRef<
        (row: TimesheetRow) => MealCountAdjustmentEntry | undefined
    >(() => undefined);
    const resolveNormalPersonDateScopedLodgingAdjustmentRef = useRef<
        (row: TimesheetRow) => MealCountAdjustmentEntry | undefined
    >(() => undefined);
    const loadedWorkLogIdsParamRef = useRef<string | null>(null);
    /** setState 이전에도 최신 보고서 목록으로 타임시트 빌드 (추가 시 12일 맥락 유지) */
    const workLogDataListForTimesheetRef = useRef<WorkLogFullData[]>([]);
    /** 보고서 추가 직후 1회 전체 타임시트 재빌드 (append·stale state 방지) */
    const forceFullTimesheetRebuildRef = useRef(false);
    /** loadWorkLogData 비동기 경합·Strict Mode 이중 실행 시 stale 결과 무시 */
    const workLogDataLoadRequestRef = useRef(0);
    /** 보고서 추가·제거 시 타임시트·휴일 증분 반영 (전체 fetch/리셋 없음) */
    const incrementalWorkLogPatchRef = useRef<IncrementalWorkLogPatch | null>(
        null
    );
    const loadedInvoiceDraftIdFromUrlRef = useRef<string | null>(null);
    const initialTimesheetRowValueByIdentityRef = useRef<
        Record<
            string,
            {
                timeFrom: string;
                timeTo: string;
                totalHours: string;
                weekdayNormal: string;
                weekdayAfter: string;
                weekendNormal: string;
                weekendAfter: string;
                travelWeekday: string;
                travelWeekend: string;
            }
        >
    >({});
    /** 최초 로드(또는 API 재조회) 직후 보고서 스냅샷 — 기본값 초기화에 사용 */
    const initialWorkLogSnapshotRef = useRef<WorkLogFullData[] | null>(null);
    const originalEntryPersonsByIdRef = useRef<Record<number, string[]>>({});
    const timesheetEntryEditBaselineByIdRef = useRef<
        Record<number, TimesheetEntryEditBaseline>
    >({});
    const [invoiceResetConfirmOpen, setInvoiceResetConfirmOpen] =
        useState(false);
    const [invoicePdfDownloadConfirmOpen, setInvoicePdfDownloadConfirmOpen] =
        useState(false);
    const invoicePdfDownloadPendingIdsRef = useRef<number[]>([]);
    const [timesheetEntryEditorRemountTickById, setTimesheetEntryEditorRemountTickById] =
        useState<Record<number, number>>({});
    const [deletedTimesheetEntries, setDeletedTimesheetEntries] = useState<
        TimesheetSourceEntryData[]
    >([]);
    const [invoiceSkilledFitterByTimesheetRowKey, setInvoiceSkilledFitterByTimesheetRowKey] =
        useState<Record<string, string[]>>({});
    const invoiceSkilledFitterByTimesheetRowKeyRef = useRef<Record<string, string[]>>(
        {}
    );
    invoiceSkilledFitterByTimesheetRowKeyRef.current =
        invoiceSkilledFitterByTimesheetRowKey;
    const [invoiceSkilledFitterOptOutByTimesheetRowKey, setInvoiceSkilledFitterOptOutByTimesheetRowKey] =
        useState<Record<string, string[]>>({});
    const invoiceSkilledFitterOptOutByTimesheetRowKeyRef = useRef<
        Record<string, string[]>
    >({});
    invoiceSkilledFitterOptOutByTimesheetRowKeyRef.current =
        invoiceSkilledFitterOptOutByTimesheetRowKey;
    const [invoiceDraftId, setInvoiceDraftId] = useState<string | null>(null);
    /** 현재 열린 드래프트 작성자(auth user id). 다른 사람 드래프트 저장 시 fork 판단에 사용 */
    const [invoiceDraftCreatedBy, setInvoiceDraftCreatedBy] = useState<
        string | null
    >(null);
    const [invoiceDraftTitle, setInvoiceDraftTitle] = useState("");
    const [invoiceDraftSaving, setInvoiceDraftSaving] = useState(false);
    const [invoiceDraftLoadModalOpen, setInvoiceDraftLoadModalOpen] =
        useState(false);
    const [invoiceDraftListLoading, setInvoiceDraftListLoading] = useState(false);
    const [invoiceDrafts, setInvoiceDrafts] = useState<InvoiceDraftRow[]>([]);
    const loadedDraftBaselinePayloadRef = useRef<InvoiceDraftPayload | null>(null);
    /** 드래프트 적용 세대 — 비동기 원본 인원 재조회 완료 시점에 최신 적용만 반영 */
    const invoiceDraftApplyGenerationRef = useRef(0);
    /** 서버에서 비고(인원) 원본 스냅샷을 받아온 뒤 사이드패널 등이 리렌더되도록 함 */
    const [, setInvoiceDraftOriginalPersonsBaselineRevision] = useState(0);
    const { showError, showSuccess } = useToast();

    latestInvoiceStateRef.current = {
        workLogDataList,
        travelChargeOverrides,
        entryManualBillableHours,
        entryManualBillableSplitHours,
        deletedTimesheetEntries,
        invoiceSkilledFitterByTimesheetRowKey,
        invoiceSkilledFitterOptOutByTimesheetRowKey,
        selectedTimesheetDateGroupPanel,
        selectedTimesheetRow,
        invoiceWorkItemOverride,
        invoiceWorkPlaceOverride,
        invoiceHullNoOverride,
        invoiceEngineTypeOverride,
        invoiceWorkPeriodPlaceOverride,
        invoicePoNumberOverride,
        invoiceInvoiceNumberOverride,
    };

    const resetInvoiceUndoRedoStacks = useCallback(() => {
        invoiceUndoPastRef.current = [];
        invoiceUndoFutureRef.current = [];
        setInvoiceUndoRedoCounts({ past: 0, future: 0 });
    }, []);

    const buildDraftTitleFromWorkLogs = useCallback((rows: WorkLogFullData[]) => {
        const first = rows[0];
        if (!first) {
            return "인보이스 드래프트";
        }
        const range = aggregateWorkLogEntryDateRange(first.entries);
        const label = formatInvoiceReportTableTitle({
            periodStart: range.start,
            periodEnd: range.end,
            vessel: first.workLog.vessel,
            subject: first.workLog.subject,
            createdAt: first.workLog.created_at,
        }).trim();
        return label || "인보이스 드래프트";
    }, []);

    const buildInvoiceDraftPayloadV1 = useCallback((): InvoiceDraftPayloadV1 => {
        return {
            version: 1,
            workLogDataList: JSON.parse(
                JSON.stringify(workLogDataList)
            ) as WorkLogFullData[],
            timesheetRows: JSON.parse(JSON.stringify(timesheetRows)) as TimesheetRow[],
            selectedSkilledFitters: [...selectedSkilledFitters],
            selectedFitterRepresentatives: { ...selectedFitterRepresentatives },
            travelChargeOverrides: { ...travelChargeOverrides },
            entryManualBillableHours: { ...entryManualBillableHours },
            entryManualBillableSplitHours: JSON.parse(
                JSON.stringify(entryManualBillableSplitHours)
            ) as Record<number, ManualBillableSplitHours>,
            deletedTimesheetEntries: JSON.parse(
                JSON.stringify(deletedTimesheetEntries)
            ) as TimesheetSourceEntryData[],
            selectedTimesheetDateGroupKeys: [...selectedTimesheetDateGroupKeys],
            invoiceSkilledFitterByTimesheetRowKey: Object.fromEntries(
                Object.entries(invoiceSkilledFitterByTimesheetRowKey).map(
                    ([k, names]) => [k, [...names]]
                )
            ),
            invoiceSkilledFitterOptOutByTimesheetRowKey: Object.fromEntries(
                Object.entries(invoiceSkilledFitterOptOutByTimesheetRowKey).map(
                    ([k, names]) => [k, [...names]]
                )
            ),
            invoiceWorkItemOverride,
            invoiceWorkPlaceOverride,
            invoiceHullNoOverride,
            invoiceEngineTypeOverride,
            invoiceWorkPeriodPlaceOverride,
            invoicePoNumberOverride,
            invoiceInvoiceNumberOverride,
            timesheetCommentOverridesBySectionKey,
            mealCountAdjustmentsBySectionDate,
            lodgingCountAdjustmentsBySectionDate,
        };
    }, [
        workLogDataList,
        timesheetRows,
        selectedSkilledFitters,
        selectedFitterRepresentatives,
        travelChargeOverrides,
        entryManualBillableHours,
        entryManualBillableSplitHours,
        deletedTimesheetEntries,
        selectedTimesheetDateGroupKeys,
        invoiceSkilledFitterByTimesheetRowKey,
        invoiceSkilledFitterOptOutByTimesheetRowKey,
        invoiceWorkItemOverride,
        invoiceWorkPlaceOverride,
        invoiceHullNoOverride,
        invoiceEngineTypeOverride,
        invoiceWorkPeriodPlaceOverride,
        invoicePoNumberOverride,
        invoiceInvoiceNumberOverride,
        timesheetCommentOverridesBySectionKey,
        mealCountAdjustmentsBySectionDate,
        lodgingCountAdjustmentsBySectionDate,
    ]);

    /** 드래프트의 엔트리 인원은 수정본일 수 있으므로, 표시용 원본은 API 보고서 기준으로 덮어쓴다. */
    const refreshOriginalEntryPersonsBaselineFromApiForDraft = useCallback(
        async (
            nextWorkLogs: WorkLogFullData[],
            applyGeneration: number
        ) => {
            const workLogIds = [...new Set(nextWorkLogs.map((d) => d.workLog.id))];
            if (workLogIds.length === 0) {
                return;
            }
            try {
                const results = await Promise.all(
                    workLogIds.map((id) => getWorkLogById(id))
                );
                if (applyGeneration !== invoiceDraftApplyGenerationRef.current) {
                    return;
                }
                const draftEntryIdSet = new Set(
                    nextWorkLogs.flatMap((d) => d.entries.map((e) => e.id))
                );
                const serverByEntryId: Record<number, string[]> = {};
                for (const data of results) {
                    if (!data) continue;
                    for (const entry of data.entries) {
                        if (draftEntryIdSet.has(entry.id)) {
                            serverByEntryId[entry.id] = [...(entry.persons ?? [])];
                        }
                    }
                }
                const merged: Record<number, string[]> = {};
                for (const entryId of draftEntryIdSet) {
                    merged[entryId] =
                        serverByEntryId[entryId] ??
                        originalEntryPersonsByIdRef.current[entryId] ??
                        [];
                }
                originalEntryPersonsByIdRef.current = merged;
                setInvoiceDraftOriginalPersonsBaselineRevision((n) => n + 1);
            } catch (error) {
                console.error(error);
            }
        },
        []
    );

    const applyInvoiceDraftPayload = useCallback(
        (payload: InvoiceDraftPayload) => {
            if (payload.version !== 1) {
                throw new Error(
                    `지원하지 않는 드래프트 버전입니다. (version=${String(payload.version)})`
                );
            }
            const applyGeneration = ++invoiceDraftApplyGenerationRef.current;
            const normalized = payload as InvoiceDraftPayloadV1;
            const nextWorkLogs = JSON.parse(
                JSON.stringify(normalized.workLogDataList ?? [])
            ) as WorkLogFullData[];
            originalEntryPersonsByIdRef.current = Object.fromEntries(
                nextWorkLogs.flatMap((data) =>
                    data.entries.map((entry) => [
                        entry.id,
                        [...(entry.persons ?? [])],
                    ] as const)
                )
            );
            timesheetEntryEditBaselineByIdRef.current =
                buildTimesheetEntryEditBaselineMap(
                    nextWorkLogs,
                    normalized.entryManualBillableHours ?? {}
                );
            initialWorkLogSnapshotRef.current = JSON.parse(
                JSON.stringify(nextWorkLogs)
            ) as WorkLogFullData[];
            setWorkLogDataList(nextWorkLogs);
            setTimesheetRows(
                JSON.parse(JSON.stringify(normalized.timesheetRows ?? [])) as TimesheetRow[]
            );
            setSelectedSkilledFitters(normalized.selectedSkilledFitters ?? []);
            setSelectedFitterRepresentatives(
                normalized.selectedFitterRepresentatives ?? {}
            );
            setTravelChargeOverrides(normalized.travelChargeOverrides ?? {});
            setEntryManualBillableHours(normalized.entryManualBillableHours ?? {});
            setEntryManualBillableSplitHours(
                normalized.entryManualBillableSplitHours ?? {}
            );
            setDeletedTimesheetEntries(normalized.deletedTimesheetEntries ?? []);
            setSelectedTimesheetDateGroupKeys(
                normalized.selectedTimesheetDateGroupKeys ?? []
            );
            const rowsFromDraft = JSON.parse(
                JSON.stringify(normalized.timesheetRows ?? [])
            ) as TimesheetRow[];
            let rowKeySkilled = normalizeInvoiceSkilledRowKeyRecordFromPayload(
                normalized.invoiceSkilledFitterByTimesheetRowKey
            );
            if (
                Object.keys(rowKeySkilled).length === 0 &&
                normalized.entryInvoiceSkilledFitterByEntryId
            ) {
                rowKeySkilled = migrateEntrySkilledMapToTimesheetRowKeys(
                    rowsFromDraft,
                    normalizeEntryInvoiceSkilledRecordFromPayload(
                        normalized.entryInvoiceSkilledFitterByEntryId
                    ) as Record<number, string>
                );
            }
            setInvoiceSkilledFitterByTimesheetRowKey(rowKeySkilled);
            setInvoiceSkilledFitterOptOutByTimesheetRowKey(
                normalizeInvoiceSkilledOptOutByRowKeyFromPayload(
                    normalized.invoiceSkilledFitterOptOutByTimesheetRowKey
                )
            );
            setInvoiceWorkItemOverride(
                normalized.invoiceWorkItemOverride === undefined
                    ? null
                    : normalized.invoiceWorkItemOverride
            );
            setInvoiceWorkPlaceOverride(
                normalized.invoiceWorkPlaceOverride === undefined
                    ? null
                    : normalized.invoiceWorkPlaceOverride
            );
            setInvoiceHullNoOverride(
                normalized.invoiceHullNoOverride === undefined
                    ? null
                    : normalized.invoiceHullNoOverride
            );
            setInvoiceEngineTypeOverride(
                normalized.invoiceEngineTypeOverride === undefined
                    ? null
                    : normalized.invoiceEngineTypeOverride
            );
            setInvoiceWorkPeriodPlaceOverride(
                normalized.invoiceWorkPeriodPlaceOverride === undefined
                    ? null
                    : normalized.invoiceWorkPeriodPlaceOverride
            );
            setInvoicePoNumberOverride(
                normalized.invoicePoNumberOverride === undefined
                    ? null
                    : normalized.invoicePoNumberOverride
            );
            setInvoiceInvoiceNumberOverride(
                normalized.invoiceInvoiceNumberOverride === undefined
                    ? null
                    : normalized.invoiceInvoiceNumberOverride
            );
            setInvoiceInlineEditField(null);
            setTimesheetCommentOverridesBySectionKey(
                normalized.timesheetCommentOverridesBySectionKey ?? {}
            );
            setMealCountAdjustmentsBySectionDate(
                normalized.mealCountAdjustmentsBySectionDate ?? {}
            );
            setLodgingCountAdjustmentsBySectionDate(
                normalized.lodgingCountAdjustmentsBySectionDate ?? {}
            );
            setSelectedTimesheetDateGroupAnchorKey(null);
            setSelectedTimesheetDateGroupPanel(null);
            setSelectedTimesheetRow(null);
            setTimesheetRowSidebarHighlightKey(null);
            setInvoicePdfMenuOpen(false);
            setInvoicePdfSelectedIds([]);
            resetInvoiceUndoRedoStacks();
            void refreshOriginalEntryPersonsBaselineFromApiForDraft(
                nextWorkLogs,
                applyGeneration
            );
        },
        [refreshOriginalEntryPersonsBaselineFromApiForDraft, resetInvoiceUndoRedoStacks]
    );

    const refreshInvoiceDraftList = useCallback(async () => {
        setInvoiceDraftListLoading(true);
        try {
            const rows = await listInvoiceDraftsByUser();
            setInvoiceDrafts(rows);
        } catch (error) {
            console.error(error);
            showError(
                error instanceof Error
                    ? error.message
                    : "드래프트 목록을 불러오지 못했습니다."
            );
        } finally {
            setInvoiceDraftListLoading(false);
        }
    }, [showError]);

    const handleOpenInvoiceDraftLoadModal = useCallback(() => {
        setInvoiceDraftLoadModalOpen(true);
        void refreshInvoiceDraftList();
    }, [refreshInvoiceDraftList]);

    const syncWorkLogIdsInUrl = useCallback((ids: number[]) => {
        const url = new URL(window.location.href);
        url.searchParams.delete("draftId");
        if (ids.length > 0) {
            url.searchParams.set("workLogIds", ids.join(","));
        } else {
            url.searchParams.delete("workLogIds");
            url.searchParams.delete("workLogId");
        }
        window.history.replaceState(null, "", url.toString());
    }, []);

    const applyInvoiceReportSelection = useCallback(
        async (ids: number[]) => {
            if (ids.length === 0) {
                showError("보고서를 1건 이상 선택해 주세요.");
                return;
            }

            const currentIdSet = new Set(
                workLogDataList.map((data) => data.workLog.id)
            );
            const nextIdSet = new Set(ids);
            const addedIds = ids.filter((id) => !currentIdSet.has(id));
            const removedIds = [...currentIdSet].filter((id) => !nextIdSet.has(id));
            const nextParam = ids.join(",");

            if (
                addedIds.length === 0 &&
                removedIds.length === 0 &&
                workLogDataList.length > 0
            ) {
                setInvoiceReportsModalOpen(false);
                return;
            }

            /** 이미 로드된 상태: 추가·제거·교체 모두 증분 반영 (새로고침·편집 초기화 없음) */
            if (workLogDataList.length > 0) {
                const removedSet = new Set(removedIds);
                const removedEntryIds = new Set<number>();
                for (const data of workLogDataList) {
                    if (!removedSet.has(data.workLog.id)) continue;
                    for (const entry of data.entries) {
                        removedEntryIds.add(entry.id);
                    }
                }

                if (removedEntryIds.size > 0) {
                    for (const entryId of removedEntryIds) {
                        delete originalEntryPersonsByIdRef.current[entryId];
                        delete timesheetEntryEditBaselineByIdRef.current[
                            entryId
                        ];
                    }
                    setTravelChargeOverrides((prev) => {
                        const next = { ...prev };
                        for (const key of Object.keys(next)) {
                            const entryId = Number.parseInt(
                                key.split(":")[0] ?? "",
                                10
                            );
                            if (removedEntryIds.has(entryId)) {
                                delete next[key];
                            }
                        }
                        return next;
                    });
                    setEntryManualBillableHours((prev) => {
                        const next = { ...prev };
                        for (const entryId of removedEntryIds) {
                            delete next[entryId];
                        }
                        return next;
                    });
                    setEntryManualBillableSplitHours((prev) => {
                        const next = { ...prev };
                        for (const entryId of removedEntryIds) {
                            delete next[entryId];
                        }
                        return next;
                    });
                    setDeletedTimesheetEntries((prev) =>
                        prev.filter((entry) => !removedSet.has(entry.workLogId))
                    );
                }

                let newChunks: WorkLogFullData[] = [];
                if (addedIds.length > 0) {
                    const results = await Promise.all(
                        addedIds.map((id) => getWorkLogById(id))
                    );
                    for (const data of results) {
                        if (!data) {
                            showError("일부 보고서를 찾을 수 없습니다.");
                            continue;
                        }
                        newChunks.push(data);
                    }
                    if (newChunks.length === 0) {
                        return;
                    }

                    for (const data of newChunks) {
                        for (const entry of data.entries) {
                            originalEntryPersonsByIdRef.current[entry.id] = [
                                ...(entry.persons ?? []),
                            ];
                        }
                    }
                    timesheetEntryEditBaselineByIdRef.current = {
                        ...timesheetEntryEditBaselineByIdRef.current,
                        ...buildTimesheetEntryEditBaselineMap(
                            newChunks,
                            entryManualBillableHours
                        ),
                    };
                }

                const mergedWorkLogs = [
                    ...workLogDataList.filter(
                        (data) => !removedSet.has(data.workLog.id)
                    ),
                    ...newChunks,
                ];

                if (mergedWorkLogs.length === 0) {
                    showError("유효한 보고서가 없습니다.");
                    return;
                }

                initialWorkLogSnapshotRef.current = JSON.parse(
                    JSON.stringify(mergedWorkLogs)
                ) as WorkLogFullData[];

                workLogDataListForTimesheetRef.current = mergedWorkLogs;
                forceFullTimesheetRebuildRef.current = true;
                incrementalWorkLogPatchRef.current = {
                    addedChunks: newChunks,
                    removedWorkLogIds: removedIds,
                };
                loadedWorkLogIdsParamRef.current = nextParam;
                setInvoiceDraftId(null);
                setInvoiceDraftCreatedBy(null);
                setWorkLogDataList(mergedWorkLogs);
                syncWorkLogIdsInUrl(ids);
                setInvoiceReportsModalOpen(false);
                return;
            }

            loadedWorkLogIdsParamRef.current = null;
            incrementalWorkLogPatchRef.current = null;
            setInvoiceDraftId(null);
            setInvoiceDraftCreatedBy(null);
            setSearchParams(
                (prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete("draftId");
                    next.set("workLogIds", nextParam);
                    return next;
                },
                { replace: true }
            );
            setInvoiceReportsModalOpen(false);
        },
        [
            workLogDataList,
            entryManualBillableHours,
            syncWorkLogIdsInUrl,
            setSearchParams,
            showError,
        ]
    );

    const handleSelectInvoiceDraft = useCallback(
        async (draftId: string): Promise<boolean> => {
            try {
                const draft = await getInvoiceDraftById(draftId);
                if (!draft) {
                    showError("해당 드래프트를 찾을 수 없습니다.");
                    return false;
                }
                applyInvoiceDraftPayload(draft.payload);
                setInvoiceDraftId(draft.id);
                setInvoiceDraftCreatedBy(draft.created_by);
                setInvoiceDraftTitle(draft.title ?? "");
                loadedDraftBaselinePayloadRef.current = JSON.parse(
                    JSON.stringify(draft.payload)
                ) as InvoiceDraftPayload;
                setInvoiceDraftLoadModalOpen(false);
                showSuccess("드래프트를 불러왔습니다.");
                return true;
            } catch (error) {
                console.error(error);
                showError(
                    error instanceof Error
                        ? error.message
                        : "드래프트 불러오기에 실패했습니다."
                );
                return false;
            }
        },
        [applyInvoiceDraftPayload, showError, showSuccess]
    );

    useEffect(() => {
        if (!invoiceDraftIdParam) {
            loadedInvoiceDraftIdFromUrlRef.current = null;
            loadedDraftBaselinePayloadRef.current = null;
            return;
        }
        if (loadedInvoiceDraftIdFromUrlRef.current === invoiceDraftIdParam) {
            return;
        }

        const requestId = ++invoiceDraftAutoLoadRequestRef.current;
        setLoading(true);

        void (async () => {
            try {
                const draft = await getInvoiceDraftById(invoiceDraftIdParam);
                if (requestId !== invoiceDraftAutoLoadRequestRef.current) {
                    return;
                }
                if (!draft) {
                    showError("해당 드래프트를 찾을 수 없습니다.");
                    return;
                }
                applyInvoiceDraftPayload(draft.payload);
                setInvoiceDraftId(draft.id);
                setInvoiceDraftCreatedBy(draft.created_by);
                setInvoiceDraftTitle(draft.title ?? "");
                loadedDraftBaselinePayloadRef.current = JSON.parse(
                    JSON.stringify(draft.payload)
                ) as InvoiceDraftPayload;
                loadedInvoiceDraftIdFromUrlRef.current = invoiceDraftIdParam;
                loadedWorkLogIdsParamRef.current = null;
            } catch (error) {
                if (requestId !== invoiceDraftAutoLoadRequestRef.current) {
                    return;
                }
                console.error(error);
                showError(
                    error instanceof Error
                        ? error.message
                        : "드래프트 불러오기에 실패했습니다."
                );
            } finally {
                if (requestId === invoiceDraftAutoLoadRequestRef.current) {
                    setLoading(false);
                }
            }
        })();
    }, [invoiceDraftIdParam, applyInvoiceDraftPayload, showError]);

    const handleSaveInvoiceDraft = useCallback(async () => {
        if (invoiceDraftSaving) {
            return;
        }
        if (workLogDataList.length === 0) {
            showError("저장할 인보이스 데이터가 없습니다.");
            return;
        }
        const payload = buildInvoiceDraftPayloadV1();
        const payloadSize = JSON.stringify(payload).length;
        if (payloadSize > 1_500_000) {
            showError("드래프트 크기가 너무 커 저장할 수 없습니다.");
            return;
        }
        const draftTitle =
            resolveInvoiceWorkItemDisplay(
                invoiceWorkItemOverride,
                workLogDataList
            ) || buildDraftTitleFromWorkLogs(workLogDataList);
        const workLogIds = Array.from(
            new Set(
                workLogDataList
                    .map((row) => row.workLog.id)
                    .filter((id) => Number.isFinite(id))
            )
        );

        setInvoiceDraftSaving(true);
        try {
            const saved = await saveInvoiceDraftForCurrentUser({
                currentDraftId: invoiceDraftId,
                currentDraftCreatedBy: invoiceDraftCreatedBy,
                input: {
                    title: draftTitle,
                    workLogIds,
                    payload,
                    status: "draft",
                },
            });
            setInvoiceDraftId(saved.id);
            setInvoiceDraftCreatedBy(saved.created_by);
            setInvoiceDraftTitle(saved.title);
            loadedDraftBaselinePayloadRef.current = JSON.parse(
                JSON.stringify(payload)
            ) as InvoiceDraftPayload;
            const forkedFromOtherUser =
                Boolean(invoiceDraftId) &&
                Boolean(invoiceDraftCreatedBy) &&
                saved.id !== invoiceDraftId;
            showSuccess(
                forkedFromOtherUser
                    ? "내 인보이스 드래프트로 저장했습니다."
                    : "인보이스 드래프트를 저장했습니다."
            );
        } catch (error) {
            console.error(error);
            showError(
                error instanceof Error
                    ? error.message
                    : "드래프트 저장에 실패했습니다."
            );
        } finally {
            setInvoiceDraftSaving(false);
        }
    }, [
        invoiceDraftSaving,
        workLogDataList,
        buildInvoiceDraftPayloadV1,
        invoiceWorkItemOverride,
        buildDraftTitleFromWorkLogs,
        invoiceDraftId,
        invoiceDraftCreatedBy,
        showSuccess,
        showError,
    ]);

    const getTravelChargeOverrideKey = (entryId: number, person: string) =>
        `${entryId}:${person}`;

    const getTravelChargeOverride = (entryId: number, person: string) =>
        travelChargeOverrides[getTravelChargeOverrideKey(entryId, person)] ?? null;

    const hasLinkableTravelBadge = (
        entry: TimesheetSourceEntryData,
        person: string
    ) => {
        if (entry.descType !== "이동" || !(entry.persons ?? []).includes(person)) {
            return false;
        }

        const origin = normalizeLocationName(getInitialOrigin(entry));
        const destination = normalizeLocationName(
            getFinalDestination({
                ...entry,
                sourceEntryIds: [entry.id],
            } as InvoiceTimesheetEntry)
        );
        const hasBadgeDirection =
            destination === "자택" ||
            origin === "자택" ||
            destination === "숙소" ||
            origin === "숙소";
        if (!hasBadgeDirection) {
            return false;
        }

        const override = getTravelChargeOverride(entry.id, person);
        if (override?.target === "home" || override?.target === "lodging") {
            return true;
        }

        const details = entry.details ?? "";
        const containsLodging = details.includes("숙소");
        const containsHome =
            details.includes("자택") ||
            entry.moveFrom === "자택" ||
            entry.moveTo === "자택";
        const travelHours = calculateTravelHours({
            ...entry,
            sourceEntryIds: [entry.id],
        } as InvoiceTimesheetEntry);

        return travelHours === 1 && (containsLodging || containsHome);
    };

    /** 타임시트 행에 실제 표시되는 인원 기준 자택/숙소 오버라이드 시그니처 */
    const getTravelChargeOverrideSignatureForRow = (row: TimesheetRow) => {
        const visiblePeople = new Set(
            row.description
                .split(",")
                .map((value) => value.trim())
                .filter(Boolean)
        );
        const parts: string[] = [];
        for (const entry of row.sourceEntries) {
            for (const person of entry.persons ?? []) {
                if (!visiblePeople.has(person)) {
                    continue;
                }
                const o = getTravelChargeOverride(entry.id, person);
                if (o) {
                    const def = getDefaultTravelChargeTargetForEntry(entry);
                    if (o.target !== "home" && def !== null && o.target === def) {
                        continue;
                    }
                    parts.push(
                        `${entry.id}\x1f${person}\x1f${o.target}`
                    );
                }
            }
        }
        return parts.sort((a, b) => a.localeCompare(b, "ko")).join("|");
    };

    const getLinkedTravelOverrideEntryIdsForPerson = (
        entryId: number,
        person: string
    ) => {
        const linkedEntryIds = new Set<number>([entryId]);
        const baseEntry = timesheetRows
            .flatMap((row) => row.sourceEntries)
            .find((entry) => entry.id === entryId);
        if (!baseEntry?.dateFrom || baseEntry.descType !== "이동") {
            return linkedEntryIds;
        }

        const sameDateEntries = timesheetRows
            .filter((row) => row.date === baseEntry.dateFrom)
            .flatMap((row) => row.sourceEntries)
            .filter((entry, index, entries) => {
                return (
                    entries.findIndex((candidate) => candidate.id === entry.id) ===
                    index
                );
            })
            .sort(compareTimesheetSourceEntriesByTimeThenId);
        const firstPersonTravelEntry = sameDateEntries.find(
            (entry) =>
                entry.descType === "이동" &&
                (entry.persons ?? []).includes(person)
        );

        if (firstPersonTravelEntry?.id !== entryId) {
            return linkedEntryIds;
        }

        const previousDate = shiftDateByDays(baseEntry.dateFrom, -1);

        const previousDateEntries = timesheetRows
            .filter((row) => row.date === previousDate)
            .flatMap((row) => row.sourceEntries)
            .filter((entry, index, entries) => {
                return (
                    entries.findIndex((candidate) => candidate.id === entry.id) ===
                    index
                );
            })
            .sort(compareTimesheetSourceEntriesByTimeThenId);

        const personPreviousEntries = previousDateEntries.filter((entry) =>
            (entry.persons ?? []).includes(person)
        );

        for (let i = personPreviousEntries.length - 1; i >= 0; i -= 1) {
            const entry = personPreviousEntries[i];
            if (entry.descType !== "이동") {
                break;
            }
            if (!hasLinkableTravelBadge(entry, person)) {
                continue;
            }
            linkedEntryIds.add(entry.id);
        }

        return linkedEntryIds;
    };

    const getDefaultTravelChargeTargetForEntry = (
        entry: TimesheetSourceEntryData | undefined
    ): TravelChargeOverrideTarget | null => {
        if (!entry || entry.descType !== "이동") {
            return null;
        }

        return (
            resolveMoveEndpointBadge(entry.moveFrom, entry.moveTo)?.target ?? null
        );
    };

    /** 맵에만 남아 있는데 청구 기본값과 같은 오버라이드는 제거 — 타임시트 수정 표시(시그니처)가 안 풀리는 현상 방지 */
    const pruneRedundantTravelChargeOverrides = (
        map: TravelChargeOverrideMap
    ): TravelChargeOverrideMap => {
        const findEntryById = (entryId: number) =>
            timesheetRows
                .flatMap((row) => row.sourceEntries)
                .find((e) => e.id === entryId);

        const out: TravelChargeOverrideMap = { ...map };
        for (const key of Object.keys(out)) {
            const sep = key.indexOf(":");
            if (sep <= 0) {
                continue;
            }
            const entryId = Number(key.slice(0, sep));
            if (!Number.isFinite(entryId)) {
                continue;
            }
            const entry = findEntryById(entryId);
            if (!entry) {
                continue;
            }
            const def = getDefaultTravelChargeTargetForEntry(entry);
            if (def === null) {
                continue;
            }
            const overrideTarget = out[key]?.target;
            // 사용자가 배지에서 직접 옮긴 home/lodging 지정은 숙소 집계의 기준이므로
            // 기본값과 같아 보여도 제거하지 않는다.
            if (overrideTarget === "home" || overrideTarget === "lodging") {
                continue;
            }
            if (overrideTarget === def) {
                delete out[key];
            }
        }
        return out;
    };

    const applyTravelChargeOverrideForPersonToMap = (
        map: TravelChargeOverrideMap,
        entryId: number,
        person: string,
        target: TravelChargeOverrideTarget,
        updatedAt: number
    ): TravelChargeOverrideMap => {
        const baseEntry = timesheetRows
            .flatMap((row) => row.sourceEntries)
            .find((entry) => entry.id === entryId);
        const linkedEntryIds = getLinkedTravelOverrideEntryIdsForPerson(
            entryId,
            person
        );
        const existingOverride =
            map[getTravelChargeOverrideKey(entryId, person)] ?? null;
        const shouldResetToDefault =
            getDefaultTravelChargeTargetForEntry(baseEntry) === target &&
            target !== "home" &&
            target !== "lodging" &&
            existingOverride?.target !== "home";
        const next: TravelChargeOverrideMap = { ...map };

        if (shouldResetToDefault) {
            linkedEntryIds.forEach((linkedEntryId) => {
                delete next[getTravelChargeOverrideKey(linkedEntryId, person)];
            });
            return next;
        }

        linkedEntryIds.forEach((linkedEntryId) => {
            next[getTravelChargeOverrideKey(linkedEntryId, person)] = {
                target,
                updatedAt,
            };
        });

        return next;
    };

    const setTravelChargeOverrideTarget = (
        entryId: number,
        person: string,
        target: TravelChargeOverrideTarget
    ) => {
        pushInvoiceUndoSnapshotRef.current();
        const previous =
            latestInvoiceStateRef.current?.travelChargeOverrides ?? {};
        const nextOverrides = pruneRedundantTravelChargeOverrides(
            applyTravelChargeOverrideForPersonToMap(
                previous,
                entryId,
                person,
                target,
                Date.now()
            )
        );
        setTravelChargeOverrides(nextOverrides);
        syncHomeTravelMidnightSpilloverEntries(nextOverrides);
    };

    const batchTravelChargeOverrideTargets = (
        entryId: number,
        people: readonly string[],
        target: TravelChargeOverrideTarget
    ) => {
        const unique = [...new Set(people.filter(Boolean))];
        if (unique.length === 0) {
            return;
        }
        pushInvoiceUndoSnapshotRef.current();
        const previous =
            latestInvoiceStateRef.current?.travelChargeOverrides ?? {};
        let next = previous;
        const updatedAt = Date.now();
        for (const person of unique) {
            next = applyTravelChargeOverrideForPersonToMap(
                next,
                entryId,
                person,
                target,
                updatedAt
            );
        }
        const nextOverrides = pruneRedundantTravelChargeOverrides(next);
        setTravelChargeOverrides(nextOverrides);
        syncHomeTravelMidnightSpilloverEntries(nextOverrides);
    };

    /**
     * 자택 배지 고정시간이 자정을 넘기면 다음날 00:00~ 조각을 만든다.
     * 예: 28일 23:00 출발 + HHI 2시간 → 29일 00:00~01:00 엔트리.
     */
    const syncHomeTravelMidnightSpilloverEntries = (
        overrides: TravelChargeOverrideMap
    ) => {
        const shiftDateYmd = (ymd: string, days: number): string => {
            const d = new Date(`${ymd}T12:00:00`);
            d.setDate(d.getDate() + days);
            return formatDateKey(d);
        };
        const rewriteDetailsToHome = (
            details: string,
            moveFrom?: string | null
        ) => {
            const replaced = (details ?? "").split("숙소").join("자택").trim();
            if (replaced.includes("자택")) {
                return replaced.endsWith(".") ? replaced : `${replaced}.`;
            }
            const origin = (moveFrom ?? "").trim() || "출장지";
            return `${origin} -> 자택 이동.`;
        };

        const prevList =
            latestInvoiceStateRef.current?.workLogDataList ?? workLogDataList;
        let anyChanged = false;
        const nextList = prevList.map((wl) => {
            let localChanged = false;
            const withoutStaleSpillovers = wl.entries.filter((entry) => {
                const parentId = entry.clientHomeTravelSpilloverOf;
                if (parentId == null) {
                    return true;
                }
                const parent = wl.entries.find((e) => e.id === parentId);
                const homePeople = (parent?.persons ?? []).filter(
                    (person) =>
                        overrides[`${parentId}:${person}`]?.target === "home"
                );
                if (!parent || homePeople.length === 0) {
                    localChanged = true;
                    return false;
                }
                return true;
            });

            const nextEntries = [...withoutStaleSpillovers];
            for (const entry of withoutStaleSpillovers) {
                if (
                    entry.descType !== "이동" ||
                    entry.clientHomeTravelSpilloverOf != null ||
                    !entry.dateFrom ||
                    !entry.timeFrom
                ) {
                    continue;
                }
                const homePeople = (entry.persons ?? []).filter(
                    (person) =>
                        overrides[`${entry.id}:${person}`]?.target === "home"
                );
                if (homePeople.length === 0) {
                    continue;
                }
                const fixedHours = getHomeTravelHours(
                    wl.workLog.location ?? null
                );
                if (!fixedHours || fixedHours <= 0) {
                    continue;
                }
                const start = toDateSafe(entry.dateFrom, entry.timeFrom);
                if (Number.isNaN(start.getTime())) {
                    continue;
                }
                const adjustedEnd = new Date(
                    start.getTime() + fixedHours * 60 * 60 * 1000
                );
                const startDay = formatDateKey(start);
                const endDay = formatDateKey(adjustedEnd);
                if (endDay <= startDay) {
                    continue;
                }
                const spilloverTimeTo = formatTimeHHMM(adjustedEnd);
                if (spilloverTimeTo === "00:00") {
                    continue;
                }
                const nextDay = shiftDateYmd(startDay, 1);
                const spilloverBody = {
                    dateFrom: nextDay,
                    dateTo: nextDay,
                    timeFrom: "00:00",
                    timeTo: spilloverTimeTo,
                    descType: "이동" as const,
                    details: rewriteDetailsToHome(
                        entry.details ?? "",
                        entry.moveFrom
                    ),
                    persons: [...homePeople].sort((a, b) =>
                        a.localeCompare(b, "ko")
                    ),
                    note: "",
                    moveFrom: entry.moveFrom,
                    moveTo: "자택",
                    lunch_worked: entry.lunch_worked,
                    clientDuplicated: true,
                    clientHomeTravelSpilloverOf: entry.id,
                    splitGroupId: entry.splitGroupId ?? null,
                };
                const existingIdx = nextEntries.findIndex(
                    (candidate) =>
                        candidate.clientHomeTravelSpilloverOf === entry.id
                );
                if (existingIdx >= 0) {
                    const existing = nextEntries[existingIdx];
                    const samePersons =
                        existing.persons.length ===
                            spilloverBody.persons.length &&
                        existing.persons.every(
                            (p, i) => p === spilloverBody.persons[i]
                        );
                    if (
                        existing.dateFrom === spilloverBody.dateFrom &&
                        existing.timeTo === spilloverBody.timeTo &&
                        samePersons &&
                        existing.moveTo === "자택"
                    ) {
                        continue;
                    }
                    localChanged = true;
                    nextEntries[existingIdx] = {
                        ...existing,
                        ...spilloverBody,
                    };
                    continue;
                }
                localChanged = true;
                nextEntries.push({
                    ...spilloverBody,
                    id: duplicateTimesheetEntryIdRef.current--,
                });
            }

            if (!localChanged) {
                return wl;
            }
            anyChanged = true;
            nextEntries.sort((a, b) => {
                const aStart = new Date(
                    `${a.dateFrom}T${a.timeFrom || "00:00"}`
                ).getTime();
                const bStart = new Date(
                    `${b.dateFrom}T${b.timeFrom || "00:00"}`
                ).getTime();
                if (aStart !== bStart) {
                    return aStart - bStart;
                }
                return a.id - b.id;
            });
            return { ...wl, entries: nextEntries };
        });

        if (!anyChanged) {
            return;
        }

        setWorkLogDataList(nextList);

        const spilloverMapped = new Map<number, TimesheetSourceEntryData>();
        for (const wl of nextList) {
            for (const entry of wl.entries) {
                if (entry.clientHomeTravelSpilloverOf == null) {
                    continue;
                }
                spilloverMapped.set(
                    entry.id,
                    mapWorkLogEntryToTimesheetSource(
                        entry,
                        wl.workLog.id,
                        wl.workLog.location ?? null
                    )
                );
            }
        }

        setSelectedTimesheetDateGroupPanel((prev) => {
            if (!prev) {
                return prev;
            }
            const withoutOldSpillovers = prev.fullGroupEntries.filter(
                (e) => e.clientHomeTravelSpilloverOf == null
            );
            const existingIds = new Set(withoutOldSpillovers.map((e) => e.id));
            const refreshed = withoutOldSpillovers.map(
                (e) => spilloverMapped.get(e.id) ?? e
            );
            const toAdd = [...spilloverMapped.values()].filter(
                (e) => !existingIds.has(e.id)
            );
            return {
                ...prev,
                fullGroupEntries: [...refreshed, ...toAdd].sort(
                    compareTimesheetSourceEntriesByTimeThenId
                ),
            };
        });
    };

    const resetTravelChargeOverridesForEntry = (entryId: number) => {
        const baseEntry = timesheetRows
            .flatMap((row) => row.sourceEntries)
            .find((entry) => entry.id === entryId);
        if (!baseEntry) {
            const pruned = Object.fromEntries(
                Object.entries(
                    latestInvoiceStateRef.current?.travelChargeOverrides ??
                        travelChargeOverrides
                ).filter(([key]) => !key.startsWith(`${entryId}:`))
            );
            setTravelChargeOverrides(pruned);
            syncHomeTravelMidnightSpilloverEntries(pruned);
            return;
        }

        const keysToDelete = new Set<string>();
        for (const person of baseEntry.persons ?? []) {
            getLinkedTravelOverrideEntryIdsForPerson(entryId, person).forEach(
                (linkedEntryId) => {
                    keysToDelete.add(
                        getTravelChargeOverrideKey(linkedEntryId, person)
                    );
                }
            );
        }

        const pruned = Object.fromEntries(
            Object.entries(
                latestInvoiceStateRef.current?.travelChargeOverrides ??
                    travelChargeOverrides
            ).filter(([key]) => !keysToDelete.has(key))
        );
        setTravelChargeOverrides(pruned);
        syncHomeTravelMidnightSpilloverEntries(pruned);
    };

    const pushInvoiceUndoSnapshot = useCallback(() => {
        const s = latestInvoiceStateRef.current;
        if (!s) {
            return;
        }
        invoiceUndoPastRef.current.push(cloneInvoiceUndoSnapshot(s));
        if (invoiceUndoPastRef.current.length > MAX_INVOICE_UNDO) {
            invoiceUndoPastRef.current.shift();
        }
        invoiceUndoFutureRef.current = [];
        setInvoiceUndoRedoCounts({
            past: invoiceUndoPastRef.current.length,
            future: invoiceUndoFutureRef.current.length,
        });
    }, []);

    pushInvoiceUndoSnapshotRef.current = pushInvoiceUndoSnapshot;

    const handleInvoiceUndo = useCallback(() => {
        if (invoiceUndoPastRef.current.length === 0) {
            return;
        }
        const snapshot = invoiceUndoPastRef.current.pop()!;
        const cur = latestInvoiceStateRef.current;
        if (cur) {
            invoiceUndoFutureRef.current.push(cloneInvoiceUndoSnapshot(cur));
        }
        setWorkLogDataList(snapshot.workLogDataList);
        setTravelChargeOverrides(snapshot.travelChargeOverrides);
        setEntryManualBillableHours(snapshot.entryManualBillableHours ?? {});
        setEntryManualBillableSplitHours(
            snapshot.entryManualBillableSplitHours ?? {}
        );
        setDeletedTimesheetEntries(snapshot.deletedTimesheetEntries ?? []);
        setInvoiceSkilledFitterByTimesheetRowKey(
            snapshot.invoiceSkilledFitterByTimesheetRowKey ?? {}
        );
        setInvoiceSkilledFitterOptOutByTimesheetRowKey(
            snapshot.invoiceSkilledFitterOptOutByTimesheetRowKey ?? {}
        );
        setSelectedTimesheetDateGroupPanel(snapshot.selectedTimesheetDateGroupPanel);
        setSelectedTimesheetRow(snapshot.selectedTimesheetRow);
        setInvoiceWorkItemOverride(snapshot.invoiceWorkItemOverride ?? null);
        setInvoiceWorkPlaceOverride(snapshot.invoiceWorkPlaceOverride ?? null);
        setInvoiceHullNoOverride(snapshot.invoiceHullNoOverride ?? null);
        setInvoiceEngineTypeOverride(snapshot.invoiceEngineTypeOverride ?? null);
        setInvoiceWorkPeriodPlaceOverride(
            snapshot.invoiceWorkPeriodPlaceOverride ?? null
        );
        setInvoicePoNumberOverride(snapshot.invoicePoNumberOverride ?? null);
        setInvoiceInvoiceNumberOverride(
            snapshot.invoiceInvoiceNumberOverride ?? null
        );
        setInvoiceInlineEditField(null);
        setInvoiceUndoRedoCounts({
            past: invoiceUndoPastRef.current.length,
            future: invoiceUndoFutureRef.current.length,
        });
    }, []);

    const handleInvoiceRedo = useCallback(() => {
        if (invoiceUndoFutureRef.current.length === 0) {
            return;
        }
        const snapshot = invoiceUndoFutureRef.current.pop()!;
        const cur = latestInvoiceStateRef.current;
        if (cur) {
            invoiceUndoPastRef.current.push(cloneInvoiceUndoSnapshot(cur));
        }
        setWorkLogDataList(snapshot.workLogDataList);
        setTravelChargeOverrides(snapshot.travelChargeOverrides);
        setEntryManualBillableHours(snapshot.entryManualBillableHours ?? {});
        setEntryManualBillableSplitHours(
            snapshot.entryManualBillableSplitHours ?? {}
        );
        setDeletedTimesheetEntries(snapshot.deletedTimesheetEntries ?? []);
        setInvoiceSkilledFitterByTimesheetRowKey(
            snapshot.invoiceSkilledFitterByTimesheetRowKey ?? {}
        );
        setInvoiceSkilledFitterOptOutByTimesheetRowKey(
            snapshot.invoiceSkilledFitterOptOutByTimesheetRowKey ?? {}
        );
        setSelectedTimesheetDateGroupPanel(snapshot.selectedTimesheetDateGroupPanel);
        setSelectedTimesheetRow(snapshot.selectedTimesheetRow);
        setInvoiceWorkItemOverride(snapshot.invoiceWorkItemOverride ?? null);
        setInvoiceWorkPlaceOverride(snapshot.invoiceWorkPlaceOverride ?? null);
        setInvoiceHullNoOverride(snapshot.invoiceHullNoOverride ?? null);
        setInvoiceEngineTypeOverride(snapshot.invoiceEngineTypeOverride ?? null);
        setInvoiceWorkPeriodPlaceOverride(
            snapshot.invoiceWorkPeriodPlaceOverride ?? null
        );
        setInvoicePoNumberOverride(snapshot.invoicePoNumberOverride ?? null);
        setInvoiceInvoiceNumberOverride(
            snapshot.invoiceInvoiceNumberOverride ?? null
        );
        setInvoiceInlineEditField(null);
        setInvoiceUndoRedoCounts({
            past: invoiceUndoPastRef.current.length,
            future: invoiceUndoFutureRef.current.length,
        });
    }, []);

    const openInvoiceResetConfirmModal = useCallback(() => {
        setInvoiceResetConfirmOpen(true);
    }, []);

    const handleConfirmInvoiceResetToInitial = useCallback(() => {
        setInvoiceResetConfirmOpen(false);
        const snap = initialWorkLogSnapshotRef.current;
        if (!snap || snap.length === 0) {
            showError("초기 데이터를 불러올 수 없습니다. 페이지를 새로고침 후 다시 시도해 주세요.");
            return;
        }

        pushInvoiceUndoSnapshot();

        const restored = JSON.parse(JSON.stringify(snap)) as WorkLogFullData[];
        originalEntryPersonsByIdRef.current = Object.fromEntries(
            restored.flatMap((data) =>
                data.entries.map((entry) => [
                    entry.id,
                    [...(entry.persons ?? [])],
                ] as const)
            )
        );
        timesheetEntryEditBaselineByIdRef.current =
            buildTimesheetEntryEditBaselineMap(restored, {});
        setWorkLogDataList(restored);
        setTravelChargeOverrides({});
        setEntryManualBillableHours({});
        setEntryManualBillableSplitHours({});
        setInvoiceSkilledFitterByTimesheetRowKey({});
        setInvoiceSkilledFitterOptOutByTimesheetRowKey({});
        setDeletedTimesheetEntries([]);
        duplicateTimesheetEntryIdRef.current = -1;
        setSelectedFitterRepresentatives({});
        setSelectedTimesheetRow(null);
        setPersonnelEditor(null);
        setInvoiceWorkItemOverride(null);
        setInvoiceWorkPlaceOverride(null);
        setInvoiceHullNoOverride(null);
        setInvoiceEngineTypeOverride(null);
        setInvoiceWorkPeriodPlaceOverride(null);
        setInvoicePoNumberOverride(null);
        setInvoiceInvoiceNumberOverride(null);
        setInvoiceInlineEditField(null);
        showSuccess("최초 로드 상태로 되돌렸습니다.");
    }, [pushInvoiceUndoSnapshot, showError, showSuccess]);

    const handleConfirmInvoiceResetToDraft = useCallback(() => {
        setInvoiceResetConfirmOpen(false);
        const draftPayload = loadedDraftBaselinePayloadRef.current;
        if (!draftPayload) {
            showError("드래프트 기본값 정보를 찾을 수 없습니다.");
            return;
        }
        applyInvoiceDraftPayload(
            JSON.parse(JSON.stringify(draftPayload)) as InvoiceDraftPayload
        );
        setPersonnelEditor(null);
        showSuccess("드래프트 저장 상태로 되돌렸습니다.");
    }, [applyInvoiceDraftPayload, showError, showSuccess]);

    useEffect(() => {
        const isLikelyTextFieldFocus = (target: EventTarget | null) => {
            if (!(target instanceof HTMLElement)) {
                return false;
            }
            if (target.isContentEditable) {
                return true;
            }
            const t = target.tagName;
            if (t === "INPUT" || t === "TEXTAREA" || t === "SELECT") {
                return true;
            }
            return Boolean(
                target.closest('[contenteditable="true"], [contenteditable=""]')
            );
        };

        const onKeyDown = (e: KeyboardEvent) => {
            if (isLikelyTextFieldFocus(e.target)) {
                return;
            }
            const mod = e.ctrlKey || e.metaKey;
            if (!mod) {
                return;
            }

            const key = e.key;
            if (key === "z" || key === "Z") {
                if (e.shiftKey) {
                    if (invoiceUndoFutureRef.current.length > 0) {
                        e.preventDefault();
                        handleInvoiceRedo();
                    }
                } else if (invoiceUndoPastRef.current.length > 0) {
                    e.preventDefault();
                    handleInvoiceUndo();
                }
                return;
            }

            if ((key === "y" || key === "Y") && !e.shiftKey) {
                if (invoiceUndoFutureRef.current.length > 0) {
                    e.preventDefault();
                    handleInvoiceRedo();
                }
            }
        };

        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [handleInvoiceUndo, handleInvoiceRedo]);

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

    const formatTimeHHMM = (date: Date): string => {
        return `${String(date.getHours()).padStart(2, "0")}:${String(
            date.getMinutes()
        ).padStart(2, "0")}`;
    };

    const shiftTimeByHours = (
        date: string,
        time: string,
        hours: number
    ): string => {
        const shifted = toDateSafe(date, time);
        shifted.setMinutes(shifted.getMinutes() + hours * 60);

        const nextDateStart = new Date(`${date}T00:00:00`);
        nextDateStart.setDate(nextDateStart.getDate() + 1);
        if (shifted.getTime() === nextDateStart.getTime()) {
            return "24:00";
        }

        return formatTimeHHMM(shifted);
    };

    const getFourHourRoundedWorkWindow = (
        date: string,
        actualStartTime: string
    ): { start: string; end: string } => {
        const workStart = toDateSafe(date, "08:00");
        const lunchStart = toDateSafe(date, "12:00");
        const lunchEnd = toDateSafe(date, "13:00");
        const workEnd = toDateSafe(date, "17:00");
        const parsedActualStart = toDateSafe(date, actualStartTime);
        const actualStart = Number.isNaN(parsedActualStart.getTime())
            ? new Date(workStart)
            : new Date(
                  Math.min(
                      Math.max(parsedActualStart.getTime(), workStart.getTime()),
                      workEnd.getTime()
                  )
              );
        const displayStart = new Date(actualStart);
        const cursor = new Date(actualStart);
        let remainingMinutes = 4 * 60;

        while (remainingMinutes > 0 && cursor < workEnd) {
            if (cursor >= lunchStart && cursor < lunchEnd) {
                cursor.setTime(lunchEnd.getTime());
                continue;
            }
            const segmentEnd =
                cursor < lunchStart ? lunchStart : workEnd;
            const availableMinutes = Math.max(
                0,
                Math.floor(
                    (segmentEnd.getTime() - cursor.getTime()) / 60000
                )
            );
            const consumedMinutes = Math.min(
                remainingMinutes,
                availableMinutes
            );
            cursor.setMinutes(cursor.getMinutes() + consumedMinutes);
            remainingMinutes -= consumedMinutes;

            if (remainingMinutes > 0 && cursor.getTime() === lunchStart.getTime()) {
                cursor.setTime(lunchEnd.getTime());
            }
        }

        if (remainingMinutes > 0 || cursor > workEnd) {
            return { start: "13:00", end: "17:00" };
        }
        return {
            start: formatTimeHHMM(displayStart),
            end: formatTimeHHMM(cursor),
        };
    };

    const getPrimaryLocation = (location: string | null): string => {
        return location?.split(",")[0].trim() ?? "";
    };

    const getHomeTravelHours = (location: string | null): number | null => {
        const primaryLocation = getPrimaryLocation(location);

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

        if (
            ["PNC", "PNIT", "HPNT", "BNCT", "HJNC"].includes(primaryLocation)
        ) {
            return 1;
        }

        return null;
    };

    const formatDateKey = (date: Date): string => {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
            2,
            "0"
        )}-${String(date.getDate()).padStart(2, "0")}`;
    };

    /**
     * 출장지별 고정 이동시간이 걸리는 구간인지 판단한다.
     * 자택과 출장지를 직접 잇는 이동(자택→HD중공업(해양), HD중공업(해양)→…→자택)만 해당한다.
     * 자택→태성재처럼 출장지가 아닌 곳으로 가는 이동은 실제 이동시간을 그대로 청구한다.
     * 배지로 자택을 지정한 경우도 출장지↔자택 구간으로 본다.
     */
    const personHasHomeTravelOverride = (
        entry: Pick<InvoiceTimesheetEntry, "id" | "clientHomeTravelSpilloverOf">,
        person: string
    ): boolean => {
        if (getTravelChargeOverride(entry.id, person)?.target === "home") {
            return true;
        }
        const parentId = entry.clientHomeTravelSpilloverOf;
        if (parentId == null) {
            return false;
        }
        return getTravelChargeOverride(parentId, person)?.target === "home";
    };

    /** 전원 자택 오버라이드일 때만 엔트리 구간/고정시간 보정에 반영한다. */
    const entryHasHomeTravelOverrideForAllPersons = (
        entry: Pick<InvoiceTimesheetEntry, "id" | "persons">
    ): boolean => {
        const persons = entry.persons ?? [];
        return (
            persons.length > 0 &&
            persons.every((person) => personHasHomeTravelOverride(entry, person))
        );
    };

    /** 자택↔강동동 공장이 걸린 이동은 출장지별 고정시간 대신 공장 기준 실제시간을 쓴다. */
    const isGangdongHomeTravel = (entry: InvoiceTimesheetEntry): boolean =>
        entry.descType === "이동" &&
        (isGangdongHomeLeg(entry) || getGangdongViaHomeDirection(entry) !== null);

    const isHomeWorkSiteCommute = (entry: InvoiceTimesheetEntry): boolean => {
        if (isGangdongHomeTravel(entry)) {
            return false;
        }
        const workPlace = normalizeLocationName(
            getPrimaryLocation(entry.location)
        );
        if (!workPlace) {
            return false;
        }

        const origin = normalizeLocationName(getTravelEntryOrigin(entry));
        const destination = normalizeLocationName(getFinalDestination(entry));
        // "자택및숙소"처럼 붙어 적히는 경우가 있어 포함 여부로 본다.
        const isHome = (place: string) => place.includes("자택");
        /**
         * 인원별 자택 배지는 엔트리 전체를 통근으로 취급하지 않는다.
         * (한 명만 자택이어도 숙소 인원까지 고정 2h가 되는 것을 막음)
         */
        const overrideHome = entryHasHomeTravelOverrideForAllPersons(entry);

        return (
            (isHome(origin) && destination === workPlace) ||
            (origin === workPlace && isHome(destination)) ||
            (overrideHome &&
                (origin === workPlace || destination === workPlace || !destination))
        );
    };

    const getAdjustedTravelDateTimes = (
        entry: InvoiceTimesheetEntry
    ): Pick<
        InvoiceTimesheetEntry,
        | "dateFrom"
        | "dateTo"
        | "timeFrom"
        | "timeTo"
        | "fixedHomeTravelWindowApplied"
        | "gangdongHomeLegTrimmed"
    > => {
        const originalTimeFrom = entry.timeFrom || "";
        const originalTimeTo = entry.timeTo || "";

        if (
            entry.descType !== "이동" ||
            !entry.dateFrom ||
            !entry.dateTo ||
            !originalTimeFrom ||
            !originalTimeTo
        ) {
            return {
                dateFrom: entry.dateFrom,
                dateTo: entry.dateTo,
                timeFrom: entry.timeFrom,
                timeTo: entry.timeTo,
                fixedHomeTravelWindowApplied: false,
            };
        }

        const gangdongViaDirection = getGangdongViaHomeDirection(entry);
        if (gangdongViaDirection) {
            const start = toDateSafe(entry.dateFrom, originalTimeFrom);
            const end = toDateSafe(entry.dateTo, originalTimeTo);
            const legMs = GANGDONG_HOME_LEG_HOURS * 60 * 60 * 1000;
            if (
                Number.isNaN(start.getTime()) ||
                Number.isNaN(end.getTime()) ||
                end.getTime() - start.getTime() <= legMs
            ) {
                return {
                    dateFrom: entry.dateFrom,
                    dateTo: entry.dateTo,
                    timeFrom: entry.timeFrom,
                    timeTo: entry.timeTo,
                    fixedHomeTravelWindowApplied: false,
                };
            }
            const trimmedStart =
                gangdongViaDirection === "departure"
                    ? new Date(start.getTime() + legMs)
                    : start;
            const trimmedEnd =
                gangdongViaDirection === "arrival"
                    ? new Date(end.getTime() - legMs)
                    : end;
            return {
                dateFrom: formatDateKey(trimmedStart),
                dateTo:
                    formatTimeHHMM(trimmedEnd) === "00:00" &&
                    trimmedEnd.getTime() > trimmedStart.getTime()
                        ? formatDateKey(new Date(trimmedEnd.getTime() - 1))
                        : formatDateKey(trimmedEnd),
                timeFrom: formatTimeHHMM(trimmedStart),
                timeTo:
                    formatTimeHHMM(trimmedEnd) === "00:00" &&
                    trimmedEnd.getTime() > trimmedStart.getTime()
                        ? "24:00"
                        : formatTimeHHMM(trimmedEnd),
                fixedHomeTravelWindowApplied: true,
                gangdongHomeLegTrimmed: true,
            };
        }

        const fixedHours = getHomeTravelHours(entry.location);
        if (!fixedHours) {
            return {
                dateFrom: entry.dateFrom,
                dateTo: entry.dateTo,
                timeFrom: entry.timeFrom,
                timeTo: entry.timeTo,
                fixedHomeTravelWindowApplied: false,
            };
        }

        const details = entry.details ?? "";
        /** 혼재 배지(일부만 자택)는 공유 구간을 늘리지 않는다. */
        const overrideHome = entryHasHomeTravelOverrideForAllPersons(entry);

        if (!isHomeWorkSiteCommute(entry) && !overrideHome) {
            return {
                dateFrom: entry.dateFrom,
                dateTo: entry.dateTo,
                timeFrom: entry.timeFrom,
                timeTo: entry.timeTo,
                fixedHomeTravelWindowApplied: false,
            };
        }

        const originalStart = toDateSafe(entry.dateFrom, originalTimeFrom);
        const originalEnd = toDateSafe(entry.dateTo, originalTimeTo);

        if (
            Number.isNaN(originalStart.getTime()) ||
            Number.isNaN(originalEnd.getTime()) ||
            originalEnd <= originalStart
        ) {
            return {
                dateFrom: entry.dateFrom,
                dateTo: entry.dateTo,
                timeFrom: entry.timeFrom,
                timeTo: entry.timeTo,
                fixedHomeTravelWindowApplied: false,
            };
        }

        const fromHome =
            entry.moveFrom === "자택" ||
            details.trim().startsWith("자택→") ||
            details.trim().startsWith("자택 ->") ||
            details.trim().startsWith("자택->") ||
            (overrideHome &&
                normalizeLocationName(getTravelEntryOrigin(entry)).includes(
                    "자택"
                ));
        const toHome =
            entry.moveTo === "자택" ||
            /(?:→|->)\s*자택/.test(details) ||
            (overrideHome && !fromHome);

        if (fromHome) {
            const adjustedStart = new Date(
                originalEnd.getTime() - fixedHours * 60 * 60 * 1000
            );
            return {
                dateFrom: formatDateKey(adjustedStart),
                dateTo: formatDateKey(originalEnd),
                timeFrom: formatTimeHHMM(adjustedStart),
                timeTo: formatTimeHHMM(originalEnd),
                fixedHomeTravelWindowApplied: true,
            };
        }

        const adjustedEnd = new Date(
            originalStart.getTime() + fixedHours * 60 * 60 * 1000
        );
        const startDay = formatDateKey(originalStart);
        const adjustedEndDay = formatDateKey(adjustedEnd);

        /**
         * 이미 자정에서 잘린 조각(00:00~…)·spillover는
         * 고정시간으로 다시 늘리지 않는다. 배분은 여정 단위 summarize가 담당.
         * 종료 시각은 "24:00" / "24:00:00" / 다음날 "00:00"으로 올 수 있어 시각으로 비교한다.
         */
        const nextMidnightMs = toDateSafe(startDay, "24:00").getTime();
        const startsAtMidnight =
            originalStart.getTime() === toDateSafe(startDay, "00:00").getTime() &&
            originalEnd.getTime() <= nextMidnightMs;
        const isMidnightBoundaryPiece =
            entry.clientHomeTravelSpilloverOf != null || startsAtMidnight;

        if (isMidnightBoundaryPiece) {
            return {
                dateFrom: entry.dateFrom,
                dateTo: entry.dateTo,
                timeFrom: entry.timeFrom,
                timeTo: entry.timeTo,
                fixedHomeTravelWindowApplied: true,
            };
        }

        if (toHome) {
            /**
             * 자택 배지 spillover가 나머지를 만드는 경우에만 당일 24:00으로 자른다.
             * DB에서 이미 자정 분할된 조각을 병합한 여정은 고정 창(예: 23:00~01:00)을
             * 유지해야 날짜 분할로 9/1=1, 9/2=1이 나온다. 여기서 잘라 버리면
             * 다음날 조각이 사라지고 당일에 고정 2h가 통째로 붙는다.
             *
             * 자정에 딱 끝나는 원본(23:00~24:00)은 다음날로 걸친 것으로 보지 않는다.
             * 늘리면 다음날 부모 조각과 client spillover가 겹쳐 청구가 중복된다.
             */
            if (adjustedEndDay > startDay && overrideHome) {
                const originallySpansDays = originalEnd.getTime() > nextMidnightMs;
                if (originallySpansDays) {
                    return {
                        dateFrom: startDay,
                        dateTo: adjustedEndDay,
                        timeFrom: formatTimeHHMM(originalStart),
                        timeTo: formatTimeHHMM(adjustedEnd),
                        fixedHomeTravelWindowApplied: true,
                    };
                }
                return {
                    dateFrom: startDay,
                    dateTo: startDay,
                    timeFrom: formatTimeHHMM(originalStart),
                    timeTo: "24:00",
                    fixedHomeTravelWindowApplied: true,
                };
            }
            return {
                dateFrom: startDay,
                dateTo: adjustedEndDay,
                timeFrom: formatTimeHHMM(originalStart),
                timeTo: formatTimeHHMM(adjustedEnd),
                fixedHomeTravelWindowApplied: true,
            };
        }

        return {
            dateFrom: formatDateKey(originalStart),
            dateTo: formatDateKey(adjustedEnd),
            timeFrom: formatTimeHHMM(originalStart),
            timeTo: formatTimeHHMM(adjustedEnd),
            fixedHomeTravelWindowApplied: true,
        };
    };

    const getTravelMergeKey = (entry: InvoiceTimesheetEntry): string => {
        return [
            entry.workLogId,
            entry.descType,
            normalizeLocationName(entry.location),
            [...(entry.persons ?? [])].sort().join("|"),
        ].join("::");
    };

    /** 출발지·도착지가 같으면 같은 이동으로 본다(자정에서 잘린 구간 판별용). */
    const getTravelJourneyKey = (entry: InvoiceTimesheetEntry): string => {
        const origin = normalizeLocationName(getTravelEntryOrigin(entry));
        let destination = normalizeLocationName(getFinalDestination(entry));
        if (
            entryHasHomeTravelOverrideForAllPersons(entry) &&
            !destination.includes("자택")
        ) {
            destination = "자택";
        }
        return [origin, destination].join("→");
    };

    const mergeContinuousTravelEntries = (
        entries: InvoiceTimesheetEntry[]
    ): InvoiceTimesheetEntry[] => {
        const sortedEntries = [...entries].sort((a, b) => {
            const aStart = getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
            const bStart = getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;

            if (aStart !== bStart) {
                return aStart - bStart;
            }

            const aEnd = getEntryEndTime(a) ?? Number.MAX_SAFE_INTEGER;
            const bEnd = getEntryEndTime(b) ?? Number.MAX_SAFE_INTEGER;
            return aEnd - bEnd;
        });

        const merged: InvoiceTimesheetEntry[] = [];
        const latestMergedIndexByKey = new Map<string, number>();

        sortedEntries.forEach((entry) => {
            if (entry.descType !== "이동") {
                merged.push({ ...entry });
                return;
            }

            const mergeKey = getTravelMergeKey(entry);
            const lastMergedIndex = latestMergedIndexByKey.get(mergeKey);
            const lastEntry =
                lastMergedIndex !== undefined ? merged[lastMergedIndex] : null;
            const lastEnd = lastEntry ? getEntryEndTime(lastEntry) : null;
            const currentStart = getEntryStartTime(entry);

            /**
             * 자택이 걸린 구간은 출발지·도착지가 같을 때만 병합한다.
             *
             * - 같은 구간이 자정에서 잘린 경우(23:00~24:00 + 00:00~01:00)는 원래 하나의
             *   이동이므로 반드시 합쳐야 고정시간이 조각마다 중복 적용되지 않는다.
             * - 반대로 `자택→태성재` + `태성재→강동동 공장`처럼 서로 다른 구간을 합치면
             *   `자택→자택` 같은 덩어리가 되어 어느 구간이 자택과 출장지를 직접
             *   잇는지 판단할 수 없게 된다.
             * - syncHomeTravelMidnightSpilloverEntries 가 만든 다음날 조각
             *   (clientHomeTravelSpilloverOf)은 합치지 않는다. 합친 뒤 당일 24:00으로
             *   자르면 타임시트에서 다음날 00~01 행이 사라진다.
             */
            if (entry.clientHomeTravelSpilloverOf != null) {
                merged.push({ ...entry });
                latestMergedIndexByKey.set(mergeKey, merged.length - 1);
                return;
            }

            const journeyKey = getTravelJourneyKey(entry);
            const sameJourney =
                lastEntry !== null &&
                getTravelJourneyKey(lastEntry) === journeyKey;
            const touchesHome =
                hasHomeInTravel(entry) ||
                (lastEntry ? hasHomeInTravel(lastEntry) : false);

            if (
                lastEntry &&
                lastEntry.clientHomeTravelSpilloverOf == null &&
                (!touchesHome || sameJourney) &&
                lastEntry.descType === "이동" &&
                lastEnd !== null &&
                currentStart !== null &&
                lastEnd === currentStart
            ) {
                const firstMoveFrom =
                    lastEntry.moveFrom?.trim() || entry.moveFrom?.trim() || "";
                const lastMoveTo =
                    entry.moveTo?.trim() || lastEntry.moveTo?.trim() || "";
                const firstDetails = (lastEntry.details ?? "").trim();
                const lastDetails = (entry.details ?? "").trim();

                lastEntry.dateTo = entry.dateTo;
                lastEntry.timeTo = entry.timeTo;
                lastEntry.moveFrom = firstMoveFrom || lastEntry.moveFrom;
                lastEntry.moveTo = lastMoveTo || lastEntry.moveTo;
                lastEntry.details =
                    firstDetails && firstDetails === lastDetails
                        ? // 자정에서 잘린 같은 구간: 경유지가 살아있는 원문을 그대로 둔다.
                          firstDetails
                        : firstMoveFrom && lastMoveTo
                          ? `${firstMoveFrom}→${lastMoveTo} 이동.`
                          : [firstDetails, lastDetails]
                                .filter(Boolean)
                                .join(" / ");
                lastEntry.sourceEntryIds = Array.from(
                    new Set([...lastEntry.sourceEntryIds, ...entry.sourceEntryIds])
                );
                return;
            }

            merged.push({ ...entry });
            latestMergedIndexByKey.set(mergeKey, merged.length - 1);
        });

        return merged;
    };


    const hasHomeInTravel = (entry: InvoiceTimesheetEntry): boolean => {
        const details = entry.details ?? "";
        return (
            details.includes("자택") ||
            entry.moveFrom === "자택" ||
            entry.moveTo === "자택"
        );
    };

    const getLatestTravelChargeOverrideForEntries = (
        entries: InvoiceTimesheetEntry[],
        person: string
    ): TravelChargeOverrideValue | null => {
        let latestOverride: TravelChargeOverrideValue | null = null;

        entries.forEach((entry) => {
            const overrideIds = new Set<number>(
                entry.sourceEntryIds.length > 0 ? entry.sourceEntryIds : [entry.id]
            );
            /** spillover 조각은 부모 엔트리에 자택/숙소 배지가 붙어 있다. */
            if (entry.clientHomeTravelSpilloverOf != null) {
                overrideIds.add(entry.clientHomeTravelSpilloverOf);
            }

            overrideIds.forEach((entryId) => {
                const override = getTravelChargeOverride(entryId, person);
                if (!override) {
                    return;
                }

                if (!latestOverride || override.updatedAt > latestOverride.updatedAt) {
                    latestOverride = override;
                }
            });
        });

        return latestOverride;
    };

    const getFinalDestination = (entry: InvoiceTimesheetEntry): string => {
        const moveTo = entry.moveTo?.trim();
        if (moveTo) {
            return moveTo;
        }

        const parsed = parseTravelRoutePlaces(entry.details ?? "");
        if (parsed) {
            return parsed.destination;
        }

        return (entry.details ?? "").replace(/\s*이동\.?\s*$/, "").trim();
    };

    const getTravelEntryOrigin = (entry: InvoiceTimesheetEntry): string => {
        const moveFrom = entry.moveFrom?.trim();
        if (moveFrom) {
            return moveFrom;
        }

        const parsed = parseTravelRoutePlaces(entry.details ?? "");
        if (parsed) {
            return parsed.origin;
        }

        return (entry.details ?? "").replace(/\s*이동\.?\s*$/, "").trim();
    };

    const normalizeLocationName = (value: string | null | undefined): string => {
        if (!value) return "";

        const normalized = value.trim();
        if (!normalized) return "";

        if (normalized === "HHI") return "HD중공업(해양)";
        if (normalized === "HMD") return "HD미포";
        if (normalized === "HSHI") return "HD삼호";

        return normalized;
    };

    const isDestinationWorkPlace = (entry: InvoiceTimesheetEntry): boolean => {
        const destination = normalizeLocationName(getFinalDestination(entry));
        const workPlace = normalizeLocationName(getPrimaryLocation(entry.location));

        if (!destination || !workPlace) {
            return false;
        }

        return destination === workPlace;
    };

    

    const getEntryStartTime = (entry: InvoiceTimesheetEntry): number | null => {
        if (!entry.dateFrom || !entry.timeFrom) {
            return null;
        }

        const time = toDateSafe(entry.dateFrom, entry.timeFrom).getTime();
        return Number.isNaN(time) ? null : time;
    };

    const getEntryEndTime = (entry: InvoiceTimesheetEntry): number | null => {
        if (!entry.dateTo || !entry.timeTo) {
            return null;
        }

        const time = toDateSafe(entry.dateTo, entry.timeTo).getTime();
        return Number.isNaN(time) ? null : time;
    };

    const calculateRawTravelHours = (entry: InvoiceTimesheetEntry): number => {
        if (
            entry.descType !== "이동" ||
            !entry.dateFrom ||
            !entry.dateTo ||
            !entry.timeFrom ||
            !entry.timeTo
        ) {
            return 0;
        }

        if (isGangdongHomeLeg(entry)) {
            return 0;
        }

        const start = toDateSafe(entry.dateFrom, entry.timeFrom);
        const end = toDateSafe(entry.dateTo, entry.timeTo);

        if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
            return 0;
        }

        const hours = Math.floor((end.getTime() - start.getTime()) / 60000) / 60;
        if (
            !entry.gangdongHomeLegTrimmed &&
            getGangdongViaHomeDirection(entry) !== null
        ) {
            return Math.max(0, hours - GANGDONG_HOME_LEG_HOURS);
        }
        return hours;
    };

    const calculateTravelHours = (entry: InvoiceTimesheetEntry): number => {
        if (
            entry.descType !== "이동" ||
            !entry.dateFrom ||
            !entry.dateTo ||
            !entry.timeFrom ||
            !entry.timeTo
        ) {
            return 0;
        }

        if (isGangdongHomeTravel(entry)) {
            return calculateRawTravelHours(entry);
        }

        const fixedHours = getHomeTravelHours(entry.location);
        if (
            fixedHours &&
            hasHomeInTravel(entry) &&
            !entry.fixedHomeTravelWindowApplied &&
            entry.clientHomeTravelSpilloverOf == null
        ) {
            return fixedHours;
        }

        const start = toDateSafe(entry.dateFrom, entry.timeFrom);
        const end = toDateSafe(entry.dateTo, entry.timeTo);

        if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
            return 0;
        }

        return (
            Math.floor((end.getTime() - start.getTime()) / 60000) / 60
        );
    };

    const getOverlapMinutes = (
        rangeStart: Date,
        rangeEnd: Date,
        targetStart: Date,
        targetEnd: Date
    ): number => {
        const overlapStart = rangeStart > targetStart ? rangeStart : targetStart;
        const overlapEnd = rangeEnd < targetEnd ? rangeEnd : targetEnd;

        if (overlapEnd <= overlapStart) {
            return 0;
        }

        return Math.floor((overlapEnd.getTime() - overlapStart.getTime()) / 60000);
    };

    const classifyWorkingHours = (
        entry: InvoiceTimesheetEntry
    ): { normalHours: number; afterHours: number; totalHours: number } => {
        if (
            !entry.dateFrom ||
            !entry.dateTo ||
            !entry.timeFrom ||
            !entry.timeTo
        ) {
            return { normalHours: 0, afterHours: 0, totalHours: 0 };
        }

        const start = toDateSafe(entry.dateFrom, entry.timeFrom);
        const end = toDateSafe(entry.dateTo, entry.timeTo);
        if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
            return { normalHours: 0, afterHours: 0, totalHours: 0 };
        }

        const totalMinutes = Math.floor((end.getTime() - start.getTime()) / 60000);

        if (entry.descType === "이동") {
            const travelHours = totalMinutes / 60;
            return {
                normalHours: 0,
                afterHours: 0,
                totalHours: travelHours,
            };
        }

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
            entry.descType === "대기" || (entry.descType === "작업" && !entry.lunch_worked);

        if (shouldDeductLunch) {
            normalMinutes -= getOverlapMinutes(start, end, lunchStart, lunchEnd);
        }

        normalMinutes = Math.max(0, normalMinutes);
        const afterMinutes = Math.max(0, totalMinutes - rawNormalMinutes);

        return {
            normalHours: normalMinutes / 60,
            afterHours: afterMinutes / 60,
            totalHours: (normalMinutes + afterMinutes) / 60,
        };
    };

    /** Meals 구간 계산용: 행에 묶인 엔트리 중 대기(descType 대기) 시간 합계 */
    const getWaitingHoursFromRowSourceEntries = (row: TimesheetRow): number => {
        const total = row.sourceEntries.reduce((sum, entry) => {
            if (entry.descType !== "대기") {
                return sum;
            }
            const asInvoice = {
                ...entry,
                lunch_worked: entry.lunchWorked,
                sourceEntryIds: [entry.id],
                location: entry.location ?? null,
                workLogId: entry.workLogId,
            } as InvoiceTimesheetEntry;
            return sum + classifyWorkingHours(asInvoice).totalHours;
        }, 0);
        return Math.round(total * 10) / 10;
    };

    /**
     * Meals 계산용 작업 시간: 실제 시각 구간만 합산(올림 청구·수동 청구 시수 미반영).
     * 행의 weekdayNormal 등은 청구 올림 값일 수 있음.
     */
    const getNaturalWorkHoursSumFromRow = (row: TimesheetRow): number => {
        let sum = 0;
        for (const entry of row.sourceEntries) {
            if (entry.descType !== "작업") {
                continue;
            }
            const asInvoice = {
                ...entry,
                lunch_worked: entry.lunchWorked,
                sourceEntryIds: [entry.id],
                location: entry.location ?? null,
                workLogId: entry.workLogId,
            } as InvoiceTimesheetEntry;
            const classified = classifyWorkingHours(asInvoice);
            sum += classified.normalHours + classified.afterHours;
        }
        return Math.round(sum * 10) / 10;
    };

    // 요일 계산 함수
    const getDayOfWeek = (dateString: string): string => {
        const date = new Date(`${dateString}T00:00:00`);
        const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        return days[date.getDay()];
    };

    // 날짜 포맷팅 함수 (DD.MMM)
    const formatDate = (dateString: string): string => {
        const date = new Date(`${dateString}T00:00:00`);
        const day = String(date.getDate()).padStart(2, "0");
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const month = months[date.getMonth()];
        return `${day}.${month}`;
    };

    const shiftDateByDays = (dateString: string, days: number): string => {
        const date = new Date(`${dateString}T00:00:00`);
        date.setDate(date.getDate() + days);

        const yyyy = date.getFullYear();
        const mm = String(date.getMonth() + 1).padStart(2, "0");
        const dd = String(date.getDate()).padStart(2, "0");

        return `${yyyy}-${mm}-${dd}`;
    };

    const loadHolidayDates = async (
        targetDates: string[]
    ): Promise<Set<string>> => {
        if (targetDates.length === 0) {
            const empty = new Set<string>();
            setHolidayDateSet(empty);
            return empty;
        }

        try {
            const merged = await fetchHolidayDateSet(targetDates);
            setHolidayDateSet(merged);
            return merged;
        } catch (error) {
            console.error("휴일 데이터 로드 실패:", error);
            const empty = new Set<string>();
            setHolidayDateSet(empty);
            return empty;
        }
    };

    useEffect(() => {
        if (forceFullTimesheetRebuildRef.current) {
            return;
        }
        workLogDataListForTimesheetRef.current = workLogDataList;
    }, [workLogDataList]);

    // 보고서 데이터 로드 (다중 선택 지원)
    useEffect(() => {
        const requestId = ++workLogDataLoadRequestRef.current;
        const isStaleRequest = () =>
            requestId !== workLogDataLoadRequestRef.current;

        const loadWorkLogData = async () => {
            const isDraftMode = Boolean(invoiceDraftIdParam);
            const workLogIdsParamEffective =
                loadedWorkLogIdsParamRef.current ?? workLogIdsParam ?? "";
            if (!isDraftMode && !workLogIdsParamEffective) {
                return;
            }
            if (!isDraftMode) {
                loadedDraftBaselinePayloadRef.current = null;
            }

            const workLogIdsKeyFromState = workLogDataList
                .map((data) => data.workLog.id)
                .join(",");

            const workLogIds = isDraftMode
                ? []
                : workLogIdsParamEffective
                      .split(",")
                      .map((id) => Number(id.trim()))
                      .filter((id) => !isNaN(id));
            if (!isDraftMode && workLogIds.length === 0) {
                return;
            }

            const shouldReuseLoadedData =
                !isDraftMode &&
                workLogDataList.length > 0 &&
                loadedWorkLogIdsParamRef.current != null &&
                (loadedWorkLogIdsParamRef.current === workLogIdsParam ||
                    loadedWorkLogIdsParamRef.current === workLogIdsKeyFromState);

            /** 드래프트: 보고서는 이미 있고 타임시트만 로컬 상태 변경으로 재계산 — 로딩 스피너·드래프트 ID 초기화 없음 */
            const isDraftTimesheetRecomputeOnly =
                isDraftMode && workLogDataList.length > 0;

            const patch = incrementalWorkLogPatchRef.current;
            let incrementalRemovedIds: number[] = [];
            let addedChunksFromPatch: WorkLogFullData[] = [];
            let isIncrementalPatch = false;
            let forceFullTimesheetRebuild = forceFullTimesheetRebuildRef.current;

            if (patch) {
                incrementalWorkLogPatchRef.current = null;
                isIncrementalPatch = true;
                incrementalRemovedIds = patch.removedWorkLogIds;
                addedChunksFromPatch = patch.addedChunks;
                if (addedChunksFromPatch.length > 0) {
                    forceFullTimesheetRebuild = true;
                }

                if (incrementalRemovedIds.length > 0) {
                    const removedSet = new Set(incrementalRemovedIds);
                    setTimesheetRows((prev) =>
                        prev.filter(
                            (row) =>
                                !row.sourceEntries.some((entry) =>
                                    removedSet.has(entry.workLogId)
                                )
                        )
                    );
                }
            }

            const workLogsForTimesheetBuild =
                workLogDataListForTimesheetRef.current.length > 0
                    ? workLogDataListForTimesheetRef.current
                    : workLogDataList;

            const isIncrementalTimesheetRebuild =
                forceFullTimesheetRebuild && workLogsForTimesheetBuild.length > 0;
            const isRemoveOnlyPatch =
                isIncrementalPatch && addedChunksFromPatch.length === 0;
            const isNonDestructiveWorkLogUpdate =
                isIncrementalTimesheetRebuild || isRemoveOnlyPatch;

            if (
                !isNonDestructiveWorkLogUpdate &&
                !shouldReuseLoadedData &&
                !isDraftTimesheetRecomputeOnly
            ) {
                setLoading(true);
                if (!isDraftMode) {
                    setInvoiceDraftId(null);
                    setInvoiceDraftCreatedBy(null);
                    setInvoiceDraftTitle("");
                }
            }
            try {
                let validData: WorkLogFullData[];
                let holidaySetForTimesheet: Set<string>;
                let timesheetOutputMode: "append" | "replace" = "replace";

                if (isRemoveOnlyPatch) {
                    const rawEntriesForHolidayRemove: InvoiceTimesheetEntry[] =
                        workLogDataList.flatMap((data) =>
                            data.entries.map((entry) => ({
                                ...entry,
                                workLogId: data.workLog.id,
                                location: data.workLog.location,
                                sourceEntryIds: [entry.id],
                            }))
                        );
                    const allEntriesForHolidayRemove =
                        mergeContinuousTravelEntries(rawEntriesForHolidayRemove);
                    holidaySetForTimesheet = await loadHolidayDates(
                        allEntriesForHolidayRemove.flatMap((entry) =>
                            enumerateDateRange(entry.dateFrom, entry.dateTo)
                        )
                    );
                    if (isStaleRequest()) return;
                    setHolidayDateSet(holidaySetForTimesheet);
                    return;
                }

                if (isIncrementalTimesheetRebuild) {
                    timesheetOutputMode = "replace";
                    validData = workLogsForTimesheetBuild;
                    const rawEntriesForHolidayRebuild: InvoiceTimesheetEntry[] =
                        validData.flatMap((data) =>
                            data.entries.map((entry) => ({
                                ...entry,
                                workLogId: data.workLog.id,
                                location: data.workLog.location,
                                sourceEntryIds: [entry.id],
                            }))
                        );
                    const allEntriesForHolidayRebuild =
                        mergeContinuousTravelEntries(rawEntriesForHolidayRebuild);
                    holidaySetForTimesheet = await loadHolidayDates(
                        allEntriesForHolidayRebuild.flatMap((entry) =>
                            enumerateDateRange(entry.dateFrom, entry.dateTo)
                        )
                    );
                    if (isStaleRequest()) return;
                    setHolidayDateSet(holidaySetForTimesheet);
                } else if (isDraftMode) {
                    if (workLogDataList.length === 0) {
                        return;
                    }
                    validData = workLogDataList;
                    const rawEntriesForHolidayDraft: InvoiceTimesheetEntry[] =
                        validData.flatMap((data) =>
                            data.entries.map((entry) => ({
                                ...entry,
                                workLogId: data.workLog.id,
                                location: data.workLog.location,
                                sourceEntryIds: [entry.id],
                            }))
                        );
                    const allEntriesForHolidayDraft =
                        mergeContinuousTravelEntries(rawEntriesForHolidayDraft);

                    holidaySetForTimesheet = await loadHolidayDates(
                        allEntriesForHolidayDraft.flatMap((entry) =>
                            enumerateDateRange(entry.dateFrom, entry.dateTo)
                        )
                    );
                } else if (shouldReuseLoadedData && !forceFullTimesheetRebuild) {
                    validData = workLogsForTimesheetBuild;
                    holidaySetForTimesheet = new Set(holidayDateSet);
                } else {
                    const dataPromises = workLogIds.map((id) => getWorkLogById(id));
                    const results = await Promise.all(dataPromises);
                    if (isStaleRequest()) return;

                    validData = [];
                    for (const data of results) {
                        if (!data) {
                            showError("일부 보고서를 찾을 수 없습니다.");
                            continue;
                        }

                        validData.push(data);
                    }

                    if (validData.length === 0) {
                        showError("유효한 보고서가 없습니다.");
                        return;
                    }

                    originalEntryPersonsByIdRef.current = Object.fromEntries(
                        validData.flatMap((data) =>
                            data.entries.map((entry) => [
                                entry.id,
                                [...(entry.persons ?? [])],
                            ] as const)
                        )
                    );
                    timesheetEntryEditBaselineByIdRef.current =
                        buildTimesheetEntryEditBaselineMap(validData, {});
                    initialWorkLogSnapshotRef.current = JSON.parse(
                        JSON.stringify(validData)
                    ) as WorkLogFullData[];
                    if (isStaleRequest()) return;
                    workLogDataListForTimesheetRef.current = validData;
                    setWorkLogDataList(validData);
                    invoiceUndoPastRef.current = [];
                    invoiceUndoFutureRef.current = [];
                    setInvoiceUndoRedoCounts({ past: 0, future: 0 });
                    setInvoiceSkilledFitterByTimesheetRowKey({});
                    setInvoiceSkilledFitterOptOutByTimesheetRowKey({});
                    setInvoiceWorkItemOverride(null);
                    setInvoiceWorkPlaceOverride(null);
                    setInvoiceHullNoOverride(null);
                    setInvoiceEngineTypeOverride(null);
                    setInvoiceWorkPeriodPlaceOverride(null);
                    setInvoicePoNumberOverride(null);
                    setInvoiceInvoiceNumberOverride(null);
                    setInvoiceInlineEditField(null);

                    const rawEntriesForHoliday: InvoiceTimesheetEntry[] = validData.flatMap(
                        (data) =>
                            data.entries.map((entry) => ({
                                ...entry,
                                workLogId: data.workLog.id,
                                location: data.workLog.location,
                                sourceEntryIds: [entry.id],
                            }))
                    );
                    const allEntriesForHoliday =
                        mergeContinuousTravelEntries(rawEntriesForHoliday);

                    holidaySetForTimesheet = await loadHolidayDates(
                        allEntriesForHoliday.flatMap((entry) =>
                            enumerateDateRange(entry.dateFrom, entry.dateTo)
                        )
                    );
                    loadedWorkLogIdsParamRef.current = workLogIds.join(",");
                }

                if (isStaleRequest()) return;

                // 타임시트 데이터 계산
                const rawEntries: InvoiceTimesheetEntry[] = validData.flatMap(data =>
                    data.entries.map(entry => ({
                        ...entry,
                        workLogId: data.workLog.id,
                        location: data.workLog.location,
                        sourceEntryIds: [entry.id],
                    }))
                );
                const rawEntryById = new Map(
                    rawEntries.map((entry) => [entry.id, entry] as const)
                );
                const allEntries = mergeContinuousTravelEntries(rawEntries);
                const getMergedTravelHoursWithManualOverride = (
                    entry: InvoiceTimesheetEntry,
                    useFixedHomeWindow = true
                ): { hours: number; hasManualOverride: boolean } => {
                    const sourceIds =
                        entry.sourceEntryIds.length > 0
                            ? entry.sourceEntryIds
                            : [entry.id];
                    let hasManualOverride = false;
                    let hours = 0;
                    const fixedWindowHours =
                        (useFixedHomeWindow || entry.gangdongHomeLegTrimmed) &&
                        entry.fixedHomeTravelWindowApplied
                        ? calculateRawTravelHours(entry)
                        : null;

                    sourceIds.forEach((sourceEntryId) => {
                        const manual = entryManualBillableHours[sourceEntryId];
                        if (manual !== undefined) {
                            hasManualOverride = true;
                            hours += manual;
                            return;
                        }

                        const rawSourceEntry = rawEntryById.get(sourceEntryId);
                        hours += rawSourceEntry
                            ? calculateRawTravelHours(rawSourceEntry)
                            : calculateRawTravelHours(entry);
                    });

                    if (fixedWindowHours !== null && !hasManualOverride) {
                        hours = fixedWindowHours;
                    }

                    return {
                        hours: roundHours(hours),
                        hasManualOverride,
                    };
                };

                /** 수동 청구시간이 하나라도 있으면 출장지·override 고정시간보다 우선 */
                const entriesHaveManualBillableTravel = (
                    entries: InvoiceTimesheetEntry[]
                ): boolean =>
                    entries.some((e) => {
                        const ids =
                            e.sourceEntryIds && e.sourceEntryIds.length > 0
                                ? e.sourceEntryIds
                                : [e.id];
                        return ids.some(
                            (id) => entryManualBillableHours[id] !== undefined
                        );
                    });

                // 날짜별로 그룹화
                const entriesByDate = new Map<string, InvoiceTimesheetEntry[]>();
                const getSourceEntryIdsForSegment = (
                    parentEntry: InvoiceTimesheetEntry,
                    segmentStartMs: number,
                    segmentEndMs: number
                ): number[] => {
                    const sourceIds =
                        parentEntry.sourceEntryIds.length > 0
                            ? parentEntry.sourceEntryIds
                            : [parentEntry.id];
                    /**
                     * 자택 고정 청구시간은 병합된 이동 체인의 표시/청구 구간만
                     * 보정한다. 보정 구간과 겹치는 원본만 남기면 실제 이동 체인의
                     * 일부가 Date Group 상세에서 누락되므로 원본 연결은 모두 유지한다.
                     */
                    if (parentEntry.fixedHomeTravelWindowApplied) {
                        return sourceIds;
                    }
                    const overlapped = sourceIds.filter((sourceEntryId) => {
                        const rawSource = rawEntryById.get(sourceEntryId);
                        if (!rawSource) {
                            return false;
                        }
                        const adjustedSource = {
                            ...rawSource,
                            ...getAdjustedTravelDateTimes(rawSource),
                        } as InvoiceTimesheetEntry;
                        const sourceStart = getEntryStartTime(adjustedSource);
                        const sourceEnd = getEntryEndTime(adjustedSource);
                        if (sourceStart === null || sourceEnd === null) {
                            return false;
                        }
                        return sourceEnd > segmentStartMs && sourceStart < segmentEndMs;
                    });
                    return overlapped.length > 0 ? overlapped : sourceIds;
                };
                allEntries.forEach(entry => {
                    if (!entry.dateFrom) return;
                    const viaRawStartMs = getGangdongViaHomeDirection(entry)
                        ? getEntryStartTime(entry)
                        : null;
                    const viaRawEndMs =
                        viaRawStartMs !== null ? getEntryEndTime(entry) : null;
                    const adjustedEntry = {
                        ...entry,
                        ...getAdjustedTravelDateTimes(entry),
                        ...(viaRawStartMs !== null && viaRawEndMs !== null
                            ? {
                                  gangdongViaRawStartMs: viaRawStartMs,
                                  gangdongViaRawEndMs: viaRawEndMs,
                              }
                            : {}),
                    };
                    if (!adjustedEntry.dateFrom || !adjustedEntry.dateTo) return;
                    
                    // 날짜가 넘어가는 경우 분할
                    if (adjustedEntry.dateFrom === adjustedEntry.dateTo) {
                        const startTime = getEntryStartTime(adjustedEntry);
                        const endTime = getEntryEndTime(adjustedEntry);
                        if (
                            startTime === null ||
                            endTime === null ||
                            endTime <= startTime
                        ) {
                            return;
                        }

                        const date = adjustedEntry.dateFrom;
                        if (!entriesByDate.has(date)) {
                            entriesByDate.set(date, []);
                        }
                        entriesByDate.get(date)!.push({
                            ...adjustedEntry,
                            sourceEntryIds: getSourceEntryIdsForSegment(
                                adjustedEntry,
                                startTime,
                                endTime
                            ),
                        });
                    } else {
                        // 여러 날짜에 걸치는 경우 각 날짜별로 분할
                        const startDate = new Date(`${adjustedEntry.dateFrom}T00:00:00`);
                        const endDate = new Date(`${adjustedEntry.dateTo}T00:00:00`);
                        let currentDate = new Date(startDate);

                        while (currentDate <= endDate) {
                            const dateStr = formatDateKey(currentDate);
                            if (!entriesByDate.has(dateStr)) {
                                entriesByDate.set(dateStr, []);
                            }

                            let timeFrom = adjustedEntry.timeFrom || "00:00";
                            let timeTo = adjustedEntry.timeTo || "24:00";

                            if (
                                dateStr === adjustedEntry.dateFrom &&
                                dateStr !== adjustedEntry.dateTo
                            ) {
                                timeTo = "24:00";
                            } else if (
                                dateStr === adjustedEntry.dateTo &&
                                dateStr !== adjustedEntry.dateFrom
                            ) {
                                timeFrom = "00:00";
                            } else if (
                                dateStr !== adjustedEntry.dateFrom &&
                                dateStr !== adjustedEntry.dateTo
                            ) {
                                timeFrom = "00:00";
                                timeTo = "24:00";
                            }

                            const segmentedEntry: InvoiceTimesheetEntry = {
                                ...adjustedEntry,
                                dateFrom: dateStr,
                                dateTo: dateStr,
                                timeFrom,
                                timeTo,
                            };
                            const segmentStart = getEntryStartTime(segmentedEntry);
                            const segmentEnd = getEntryEndTime(segmentedEntry);

                            if (
                                segmentStart === null ||
                                segmentEnd === null ||
                                segmentEnd <= segmentStart
                            ) {
                                currentDate.setDate(currentDate.getDate() + 1);
                                continue;
                            }

                            entriesByDate.get(dateStr)!.push({
                                ...segmentedEntry,
                                sourceEntryIds: getSourceEntryIdsForSegment(
                                    adjustedEntry,
                                    segmentStart,
                                    segmentEnd
                                ),
                            });

                            currentDate.setDate(currentDate.getDate() + 1);
                        }
                    }
                });

                // 날짜별로 타임시트 행 생성
                const rows: TimesheetRow[] = [];
                const sortedDates = Array.from(entriesByDate.keys()).sort();
                const chronologicalEntries = Array.from(entriesByDate.values())
                    .flat()
                    .sort((a, b) => {
                        const aStart =
                            getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
                        const bStart =
                            getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
                        if (aStart !== bStart) return aStart - bStart;
                        const aEnd =
                            getEntryEndTime(a) ?? Number.MAX_SAFE_INTEGER;
                        const bEnd =
                            getEntryEndTime(b) ?? Number.MAX_SAFE_INTEGER;
                        return aEnd - bEnd;
                    });
                const workEntries = chronologicalEntries.filter(
                    (entry) => entry.descType === "작업"
                );
                const workDates = Array.from(
                    new Set(workEntries.map((entry) => entry.dateFrom))
                ).sort();
                const inferWorkPlaceFromTravelSegments = (
                    leadingTravelEntries: InvoiceTimesheetEntry[],
                    trailingTravelEntries: InvoiceTimesheetEntry[]
                ) => {
                    const lastLeadingTravelEntry =
                        leadingTravelEntries[leadingTravelEntries.length - 1];
                    const leadingDestination = lastLeadingTravelEntry
                        ? normalizeLocationName(
                              getFinalDestination(lastLeadingTravelEntry)
                          )
                        : "";
                    if (leadingDestination && leadingDestination !== "자택") {
                        return leadingDestination;
                    }

                    const firstTrailingTravelEntry = trailingTravelEntries[0];
                    const trailingOrigin = firstTrailingTravelEntry
                        ? normalizeLocationName(
                              getTravelEntryOrigin(firstTrailingTravelEntry)
                          )
                        : "";
                    if (trailingOrigin && trailingOrigin !== "자택") {
                        return trailingOrigin;
                    }

                    return "";
                };

                const collectInferredWorkPlacesForPerson = (
                    entries: InvoiceTimesheetEntry[],
                    person: string
                ) => {
                    const personEntries = [...entries]
                        .filter((entry) => (entry.persons ?? []).includes(person))
                        .sort((a, b) => {
                            const aStart =
                                getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
                            const bStart =
                                getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
                            if (aStart !== bStart) return aStart - bStart;
                            const aEnd =
                                getEntryEndTime(a) ?? Number.MAX_SAFE_INTEGER;
                            const bEnd =
                                getEntryEndTime(b) ?? Number.MAX_SAFE_INTEGER;
                            return aEnd - bEnd;
                        });

                    const inferredPlaces = new Set<string>();
                    let index = 0;
                    let leadingTravelEntries: InvoiceTimesheetEntry[] = [];

                    while (
                        index < personEntries.length &&
                        personEntries[index].descType === "이동"
                    ) {
                        leadingTravelEntries.push(personEntries[index]);
                        index += 1;
                    }

                    while (index < personEntries.length) {
                        const anchorEntries: InvoiceTimesheetEntry[] = [];
                        while (
                            index < personEntries.length &&
                            personEntries[index].descType !== "이동"
                        ) {
                            anchorEntries.push(personEntries[index]);
                            index += 1;
                        }

                        if (anchorEntries.length === 0) {
                            break;
                        }

                        const trailingTravelEntries: InvoiceTimesheetEntry[] = [];
                        while (
                            index < personEntries.length &&
                            personEntries[index].descType === "이동"
                        ) {
                            trailingTravelEntries.push(personEntries[index]);
                            index += 1;
                        }

                        const inferredPlace = inferWorkPlaceFromTravelSegments(
                            leadingTravelEntries,
                            trailingTravelEntries
                        );
                        if (inferredPlace) {
                            inferredPlaces.add(inferredPlace);
                        }

                        leadingTravelEntries = trailingTravelEntries;
                    }

                    return inferredPlaces;
                };

                const workLocationsByDate = new Map<
                    string,
                    Map<string, Set<string>>
                >();
                workDates.forEach((date) => {
                    const dayEntries = entriesByDate.get(date) ?? [];
                    const persons = Array.from(
                        new Set(dayEntries.flatMap((entry) => entry.persons ?? []))
                    );
                    const locationsByPerson = new Map<string, Set<string>>();

                    persons.forEach((person) => {
                        const inferredPlaces = collectInferredWorkPlacesForPerson(
                            dayEntries,
                            person
                        );
                        if (inferredPlaces.size > 0) {
                            locationsByPerson.set(person, inferredPlaces);
                        }
                    });

                    workLocationsByDate.set(date, locationsByPerson);
                });
                const roundHours = (value: number): number =>
                    Math.round(value * 10) / 10;
                const formatHoursValue = (value: number): string => {
                    const rounded = roundHours(value);
                    return Number.isInteger(rounded)
                        ? String(rounded)
                        : String(rounded);
                };
                const buildTravelDisplay = (
                    moveHours: number,
                    waitingHours: number
                ): string => {
                    const roundedMove = roundHours(moveHours);
                    const roundedWaiting = roundHours(waitingHours);

                    if (roundedMove > 0 && roundedWaiting > 0) {
                        return `${formatHoursValue(roundedMove)}+${formatHoursValue(roundedWaiting)}`;
                    }

                    if (roundedMove > 0) {
                        return formatHoursValue(roundedMove);
                    }

                    if (roundedWaiting > 0) {
                        return formatHoursValue(roundedWaiting);
                    }

                    return "";
                };

                /**
                 * 자정으로 잘린 자택↔출장지 이동에 고정시간을 여정 단위로 나눠 담는다.
                 * 날짜별 조각만 보면 고정시간(2h)이 통째로 다시 붙어 Travel=3 같은 오류가 난다.
                 */
                const allocateFixedHomeTravelHoursByEntryId = (
                    travelEntries: InvoiceTimesheetEntry[]
                ): Map<number, number> => {
                    const allocationByEntryId = new Map<number, number>();
                    const sorted = [...travelEntries].sort((a, b) => {
                        const aStart =
                            getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
                        const bStart =
                            getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
                        if (aStart !== bStart) {
                            return aStart - bStart;
                        }
                        return a.id - b.id;
                    });

                    const journeys: InvoiceTimesheetEntry[][] = [];
                    sorted.forEach((entry) => {
                        const current = journeys[journeys.length - 1];
                        const previous = current?.[current.length - 1];
                        const previousEnd = previous
                            ? getEntryEndTime(previous)
                            : null;
                        const currentStart = getEntryStartTime(entry);
                        const spilloverContinuation =
                            previous != null &&
                            entry.clientHomeTravelSpilloverOf != null &&
                            (entry.clientHomeTravelSpilloverOf === previous.id ||
                                previous.sourceEntryIds.includes(
                                    entry.clientHomeTravelSpilloverOf
                                ));
                        const sameJourney =
                            previous != null &&
                            getTravelJourneyKey(previous) ===
                                getTravelJourneyKey(entry);

                        if (
                            current &&
                            previous &&
                            previousEnd !== null &&
                            currentStart !== null &&
                            previousEnd === currentStart &&
                            (sameJourney || spilloverContinuation)
                        ) {
                            current.push(entry);
                            return;
                        }
                        journeys.push([entry]);
                    });

                    journeys.forEach((journey) => {
                        const fixedHours =
                            getHomeTravelHours(journey[0].location) ?? 0;
                        const hasHomeSpillover = journey.some(
                            (item) => item.clientHomeTravelSpilloverOf != null
                        );
                        const hasHomeBadgeJourney = journey.some(
                            (item) =>
                                hasHomeInTravel(item) ||
                                entryHasHomeTravelOverrideForAllPersons(item)
                        );
                        /**
                         * 자택 spillover가 붙은 여정은 강동동 경유여도 출장지 고정시간으로
                         * 조각 배분한다. 안 그러면 spillover가 raw 그대로라 전날 2h +
                         * 다음날 2h로 중복 청구된다(우상윤 자택 배지 등).
                         */
                        const isCommute =
                            fixedHours > 0 &&
                            (hasHomeSpillover ||
                                !journey.some(isGangdongHomeTravel)) &&
                            (isHomeWorkSiteCommute(journey[0]) ||
                                hasHomeBadgeJourney ||
                                hasHomeSpillover);

                        if (!isCommute) {
                            journey.forEach((item) => {
                                allocationByEntryId.set(
                                    item.id,
                                    roundHours(calculateRawTravelHours(item))
                                );
                            });
                            return;
                        }

                        const departsFromHome =
                            normalizeLocationName(
                                getTravelEntryOrigin(journey[0])
                            ) === "자택";
                        const fillOrder = departsFromHome
                            ? [...journey].reverse()
                            : journey;
                        let remaining = roundHours(fixedHours);
                        fillOrder.forEach((item, index) => {
                            const rawHours = roundHours(
                                calculateRawTravelHours(item)
                            );
                            const isLast = index === fillOrder.length - 1;
                            const allocated = isLast
                                ? remaining
                                : Math.min(Math.max(rawHours, 0), remaining);
                            allocationByEntryId.set(
                                item.id,
                                roundHours(Math.max(0, allocated))
                            );
                            remaining = roundHours(
                                Math.max(0, remaining - allocated)
                            );
                        });
                    });

                    return allocationByEntryId;
                };

                const homeTravelHoursAllocationByEntryId =
                    allocateFixedHomeTravelHoursByEntryId(
                        chronologicalEntries.filter(
                            (entry) => entry.descType === "이동"
                        )
                    );

                /** 자택↔강동동 공장 단독 이동은 청구 0시간이라 청구 구간(From/To)에서도 뺀다. */
                const getBillableTravelWindowEntries = (
                    entries: InvoiceTimesheetEntry[]
                ): InvoiceTimesheetEntry[] => {
                    const billable = entries.filter(
                        (entry) => !isGangdongHomeLeg(entry)
                    );
                    return billable.length > 0 ? billable : entries;
                };

                /**
                 * 원본 구간 기준 From/To 계산용. 강동동 공장 경유로 이미 잘라낸 구간은
                 * 원본(자택 출발 시각)으로 되돌리지 않고 잘라낸 구간을 그대로 쓴다.
                 */
                const getRawTravelWindowEntries = (
                    windowEntries: InvoiceTimesheetEntry[]
                ): InvoiceTimesheetEntry[] => {
                    const seen = new Set<number>();
                    const result: InvoiceTimesheetEntry[] = [];
                    windowEntries.forEach((entry) => {
                        if (entry.gangdongHomeLegTrimmed) {
                            result.push(entry);
                            return;
                        }
                        entry.sourceEntryIds.forEach((entryId) => {
                            if (seen.has(entryId)) {
                                return;
                            }
                            seen.add(entryId);
                            const raw = rawEntryById.get(entryId);
                            if (raw) {
                                result.push(raw);
                            }
                        });
                    });
                    return getBillableTravelWindowEntries(result);
                };

                const sumAllocatedTravelHoursForEntries = (
                    entries: InvoiceTimesheetEntry[]
                ): number =>
                    roundHours(
                        entries.reduce((sum, entry) => {
                            const allocated =
                                homeTravelHoursAllocationByEntryId.get(entry.id);
                            if (allocated !== undefined) {
                                return sum + allocated;
                            }
                            /**
                             * spillover는 맵에 없으면 0(전날에서 이미 청구)으로 본다.
                             * raw로 폴백하면 사이드패널 0 / 타임시트 2 불일치가 난다.
                             */
                            if (entry.clientHomeTravelSpilloverOf != null) {
                                return sum;
                            }
                            /**
                             * sourceEntryIds 전체를 합치면 자정 병합 엔트리가
                             * 전날+다음날 청구를 하루 행에 몰아 넣는다.
                             * 당일 구간 길이만 쓴다.
                             */
                            return sum + calculateRawTravelHours(entry);
                        }, 0)
                    );

                /**
                 * 자택 배지일 때 출장지 고정시간을 쓰는 인원(우상윤)용 배분.
                 * 자정에서 나뉜 같은 이동(22:00~24:00 + 00:00~02:00)에 고정시간을
                 * 여정 단위로 한 번만 나눠 담는다. 조각마다 고정시간을 붙이면 다음날에도
                 * 2h가 다시 청구된다. 강동동 경유 차감 전 원본 길이로 채운다.
                 */
                const siteFixedAllocationCache = new Map<
                    string,
                    Map<string, number>
                >();
                const getSiteFixedSegmentKey = (entry: InvoiceTimesheetEntry) =>
                    `${entry.id}:${entry.dateFrom}`;
                /** 날짜 분할 조각은 같은 id를 공유하므로 당일 범위로 자른 원본 창을 쓴다. */
                const getSiteFixedSegmentWindow = (
                    entry: InvoiceTimesheetEntry
                ): { start: number; end: number } | null => {
                    const dayStart = toDateSafe(entry.dateFrom, "00:00").getTime();
                    const dayEnd = toDateSafe(entry.dateFrom, "24:00").getTime();
                    let start: number | null = null;
                    let end: number | null = null;
                    const sourceIds =
                        entry.sourceEntryIds.length > 0
                            ? entry.sourceEntryIds
                            : [entry.id];
                    for (const sourceEntryId of sourceIds) {
                        const raw = rawEntryById.get(sourceEntryId);
                        if (!raw) {
                            continue;
                        }
                        const rawStart = getEntryStartTime(raw);
                        const rawEnd = getEntryEndTime(raw);
                        if (rawStart === null || rawEnd === null) {
                            continue;
                        }
                        if (rawEnd <= dayStart || rawStart >= dayEnd) {
                            continue;
                        }
                        start = start === null ? rawStart : Math.min(start, rawStart);
                        end = end === null ? rawEnd : Math.max(end, rawEnd);
                    }
                    if (start === null || end === null) {
                        start =
                            entry.gangdongViaRawStartMs ?? getEntryStartTime(entry);
                        end = entry.gangdongViaRawEndMs ?? getEntryEndTime(entry);
                    }
                    if (start === null || end === null) {
                        return null;
                    }
                    const clippedStart = Math.max(start, dayStart);
                    const clippedEnd = Math.min(end, dayEnd);
                    return clippedEnd > clippedStart
                        ? { start: clippedStart, end: clippedEnd }
                        : null;
                };
                const getSiteFixedHomeAllocationForPerson = (
                    person: string
                ): Map<string, number> => {
                    const cached = siteFixedAllocationCache.get(person);
                    if (cached) {
                        return cached;
                    }
                    const allocation = new Map<string, number>();
                    const personTravel = chronologicalEntries.filter(
                        (entry) =>
                            entry.descType === "이동" &&
                            (entry.persons ?? []).includes(person)
                    );
                    const getOriginalRawHours = (entry: InvoiceTimesheetEntry) => {
                        const window = getSiteFixedSegmentWindow(entry);
                        return window
                            ? (window.end - window.start) / (1000 * 60 * 60)
                            : 0;
                    };
                    const journeys: InvoiceTimesheetEntry[][] = [];
                    personTravel.forEach((entry) => {
                        const current = journeys[journeys.length - 1];
                        const previous = current?.[current.length - 1];
                        const previousWindow = previous
                            ? getSiteFixedSegmentWindow(previous)
                            : null;
                        const currentWindow = getSiteFixedSegmentWindow(entry);
                        const isSameSplitEntry =
                            previous != null && previous.id === entry.id;
                        const isContiguous =
                            previousWindow != null &&
                            currentWindow != null &&
                            previousWindow.end === currentWindow.start;
                        if (
                            current &&
                            previous &&
                            (isSameSplitEntry ||
                                (isContiguous &&
                                    getTravelJourneyKey(previous) ===
                                        getTravelJourneyKey(entry)))
                        ) {
                            current.push(entry);
                            return;
                        }
                        journeys.push([entry]);
                    });
                    journeys.forEach((journey) => {
                        const fixedHours =
                            getHomeTravelHours(journey[0].location) ?? 0;
                        if (fixedHours <= 0) {
                            return;
                        }
                        const departsFromHome =
                            normalizeLocationName(
                                getTravelEntryOrigin(journey[0])
                            ) === "자택";
                        const fillOrder = departsFromHome
                            ? [...journey].reverse()
                            : journey;
                        let remaining = roundHours(fixedHours);
                        fillOrder.forEach((item, index) => {
                            const isLast = index === fillOrder.length - 1;
                            const allocated = isLast
                                ? remaining
                                : Math.min(
                                      Math.max(roundHours(getOriginalRawHours(item)), 0),
                                      remaining
                                  );
                            allocation.set(
                                getSiteFixedSegmentKey(item),
                                roundHours(Math.max(0, allocated))
                            );
                            remaining = roundHours(Math.max(0, remaining - allocated));
                        });
                    });
                    siteFixedAllocationCache.set(person, allocation);
                    return allocation;
                };
                const sumSiteFixedHomeHoursForPerson = (
                    entries: InvoiceTimesheetEntry[],
                    person: string,
                    fallbackHours: number
                ): number => {
                    const allocation = getSiteFixedHomeAllocationForPerson(person);
                    let found = false;
                    const total = entries.reduce((sum, entry) => {
                        const allocated = allocation.get(
                            getSiteFixedSegmentKey(entry)
                        );
                        if (allocated === undefined) {
                            return sum;
                        }
                        found = true;
                        return sum + allocated;
                    }, 0);
                    return found ? roundHours(total) : fallbackHours;
                };

                /**
                 * 날짜별 구간은 기본 자택↔강동동 공장 시간으로 잘려 있다.
                 * 그 시간이 다른 인원은 원래 구간에서 본인 시간만큼 다시 잘라
                 * 당일 구간과 겹치는 부분만 남긴다. 남는 게 없으면 null.
                 */
                const applyPersonGangdongHomeLeg = (
                    entry: InvoiceTimesheetEntry,
                    person: string
                ): InvoiceTimesheetEntry | null => {
                    const legHours = getGangdongHomeLegHours(person);
                    const direction = getGangdongViaHomeDirection(entry);
                    const rawStartMs = entry.gangdongViaRawStartMs;
                    const rawEndMs = entry.gangdongViaRawEndMs;
                    const segmentStartMs = getEntryStartTime(entry);
                    const segmentEndMs = getEntryEndTime(entry);
                    if (
                        legHours === GANGDONG_HOME_LEG_HOURS ||
                        !direction ||
                        rawStartMs === undefined ||
                        rawEndMs === undefined ||
                        segmentStartMs === null ||
                        segmentEndMs === null
                    ) {
                        return entry;
                    }

                    const legMs = legHours * 60 * 60 * 1000;
                    const windowStartMs =
                        direction === "departure" ? rawStartMs + legMs : rawStartMs;
                    const windowEndMs =
                        direction === "arrival" ? rawEndMs - legMs : rawEndMs;
                    const startMs = Math.max(segmentStartMs, windowStartMs);
                    const endMs = Math.min(segmentEndMs, windowEndMs);
                    if (endMs <= startMs) {
                        return null;
                    }

                    return {
                        ...entry,
                        timeFrom:
                            startMs === segmentStartMs
                                ? entry.timeFrom
                                : formatTimeHHMM(new Date(startMs)),
                        timeTo:
                            endMs === segmentEndMs
                                ? entry.timeTo
                                : formatTimeHHMM(new Date(endMs)),
                        fixedHomeTravelWindowApplied: true,
                        gangdongHomeLegTrimmed: true,
                    };
                };

                const getDayEntriesForPerson = (
                    entries: InvoiceTimesheetEntry[],
                    person: string
                ): InvoiceTimesheetEntry[] =>
                    entries.flatMap((entry) => {
                        if (!(entry.persons ?? []).includes(person)) {
                            return [];
                        }
                        const personEntry = applyPersonGangdongHomeLeg(entry, person);
                        return personEntry ? [personEntry] : [];
                    });

                sortedDates.forEach((date) => {
                    const dayEntries = entriesByDate.get(date)!;
                    if (dayEntries.length === 0) return;

                    const sortedDayEntries = [...dayEntries].sort((a, b) => {
                        const aStart =
                            getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
                        const bStart =
                            getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
                        if (aStart !== bStart) return aStart - bStart;
                        const aEnd =
                            getEntryEndTime(a) ?? Number.MAX_SAFE_INTEGER;
                        const bEnd =
                            getEntryEndTime(b) ?? Number.MAX_SAFE_INTEGER;
                        return aEnd - bEnd;
                    });
                    const dayWorkEntries = sortedDayEntries.filter(
                        (entry) => entry.descType === "작업"
                    );
                    const dayWaitEntries = sortedDayEntries.filter(
                        (entry) => entry.descType === "대기"
                    );
                    // state(holidayDateSet)는 아직 갱신 전일 수 있으므로 방금 로드한 Set 사용
                    const isWeekendDay =
                        isWeekend(date) || holidaySetForTimesheet.has(date);

                    const splitTravelOnlyEntriesByGap = (
                        travelEntries: InvoiceTimesheetEntry[],
                        minimumGapHours: number
                    ) => {
                        if (travelEntries.length <= 1) {
                            return travelEntries.length === 0 ? [] : [travelEntries];
                        }

                        const sortedEntries = [...travelEntries].sort((a, b) => {
                            const aStart =
                                getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
                            const bStart =
                                getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
                            if (aStart !== bStart) {
                                return aStart - bStart;
                            }
                            const aEnd =
                                getEntryEndTime(a) ?? Number.MAX_SAFE_INTEGER;
                            const bEnd =
                                getEntryEndTime(b) ?? Number.MAX_SAFE_INTEGER;
                            return aEnd - bEnd;
                        });

                        const groups: InvoiceTimesheetEntry[][] = [];
                        let currentGroup: InvoiceTimesheetEntry[] = [];
                        const minimumGapMs = minimumGapHours * 60 * 60 * 1000;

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

                    const summarizeTravelOnlyEntriesForPerson = (
                        person: string,
                        entries: InvoiceTimesheetEntry[]
                    ) => {
                        if (entries.length === 0) {
                            return {
                                hours: 0,
                                start: null as string | null,
                                end: null as string | null,
                            };
                        }

                        const lastEntry = entries[entries.length - 1];
                        const fixedHours = getHomeTravelHours(lastEntry.location) ?? 0;
                        const windowEntries = getBillableTravelWindowEntries(entries);
                        const earliest =
                            windowEntries
                                .map((entry) => entry.timeFrom)
                                .filter((value): value is string => Boolean(value))
                                .sort()[0] ?? null;
                        const latest =
                            windowEntries
                                .map((entry) => entry.timeTo)
                                .filter((value): value is string => Boolean(value))
                                .sort();
                        const latestValue =
                            latest.length > 0 ? latest[latest.length - 1] : null;
                        const rawWindowEntries =
                            getRawTravelWindowEntries(windowEntries);
                        const rawEarliest =
                            rawWindowEntries
                                .map((entry) => entry.timeFrom)
                                .filter((value): value is string => Boolean(value))
                                .sort()[0] ?? earliest;
                        const rawLatestValues = rawWindowEntries
                            .map((entry) => entry.timeTo)
                            .filter((value): value is string => Boolean(value))
                            .sort();
                        const rawLatest =
                            rawLatestValues.length > 0
                                ? rawLatestValues[rawLatestValues.length - 1]
                                : latestValue;

                        if (entriesHaveManualBillableTravel(entries)) {
                            const mixedHours = entries.reduce(
                                (acc, entry) => {
                                    const result =
                                        getMergedTravelHoursWithManualOverride(
                                            entry,
                                            false
                                        );
                                    return {
                                        hours: acc.hours + result.hours,
                                        hasManualOverride:
                                            acc.hasManualOverride ||
                                            result.hasManualOverride,
                                    };
                                },
                                { hours: 0, hasManualOverride: false }
                            );
                            return {
                                hours: roundHours(mixedHours.hours),
                                start: rawEarliest,
                                end: rawLatest,
                            };
                        }

                        const override = getLatestTravelChargeOverrideForEntries(
                            entries,
                            person
                        );

                        if (override?.target === "lodging") {
                            return {
                                hours: 1,
                                start: earliest,
                                end: latestValue,
                            };
                        }

                        const hasHomeBadgeForPerson =
                            override?.target === "home" ||
                            (override == null &&
                                entries.some(
                                    (entry) =>
                                        hasHomeInTravel(entry) ||
                                        personHasHomeTravelOverride(
                                            entry,
                                            person
                                        ) ||
                                        resolveMoveEndpointBadge(
                                            entry.moveFrom,
                                            entry.moveTo
                                        )?.target === "home"
                                ));
                        const useSiteFixedOnHomeBadge =
                            personUsesSiteFixedHoursWithHomeBadge(person) &&
                            hasHomeBadgeForPerson &&
                            fixedHours > 0;
                        const usesHomeFixedCharge =
                            (override?.target === "home" && fixedHours > 0) ||
                            useSiteFixedOnHomeBadge ||
                            (fixedHours > 0 &&
                                !entries.some(isGangdongHomeTravel) &&
                                entries.some(
                                    (entry) =>
                                        isHomeWorkSiteCommute(entry) ||
                                        hasHomeInTravel(entry) ||
                                        personHasHomeTravelOverride(
                                            entry,
                                            person
                                        ) ||
                                        entry.clientHomeTravelSpilloverOf != null
                                ));

                        if (usesHomeFixedCharge) {
                            const onlySpilloverPieces = entries.every(
                                (entry) => entry.clientHomeTravelSpilloverOf != null
                            );
                            /**
                             * 자택 배지 고정시간(우상윤 포함)은 24:00 종료여도 고정시간을 쓴다.
                             * spillover 전용 행만 조각 시간을 쓴다.
                             */
                            const hours = useSiteFixedOnHomeBadge
                                ? sumSiteFixedHomeHoursForPerson(
                                      entries,
                                      person,
                                      fixedHours
                                  )
                                : override?.target === "home" &&
                                    fixedHours > 0 &&
                                    !onlySpilloverPieces
                                  ? fixedHours
                                  : sumAllocatedTravelHoursForEntries(entries);
                            const destination = getFinalDestination(lastEntry);
                            const returnsHome =
                                normalizeLocationName(destination) === "자택" ||
                                windowEntries.some(
                                    (entry) =>
                                        personHasHomeTravelOverride(
                                            entry,
                                            person
                                        ) || hasHomeInTravel(entry)
                                );
                            const windowStart = earliest ?? rawEarliest;
                            const windowEnd =
                                onlySpilloverPieces
                                    ? latestValue ?? rawLatest
                                    : returnsHome && windowStart
                                      ? shiftTimeByHours(
                                            date,
                                            windowStart,
                                            hours
                                        )
                                      : latestValue ?? rawLatest;
                            return {
                                hours,
                                start: windowStart,
                                end: windowEnd,
                            };
                        }

                        const mixedHours = entries.reduce(
                            (acc, entry) => {
                                const result =
                                    getMergedTravelHoursWithManualOverride(
                                        entry,
                                        false
                                    );
                                return {
                                    hours: acc.hours + result.hours,
                                    hasManualOverride:
                                        acc.hasManualOverride ||
                                        result.hasManualOverride,
                                };
                            },
                            { hours: 0, hasManualOverride: false }
                        );

                        return {
                            hours: roundHours(mixedHours.hours),
                            start: rawEarliest,
                            end: rawLatest,
                        };
                    };

                    const buildPureTravelRow = (
                        person: string,
                        entries: InvoiceTimesheetEntry[]
                    ): TimesheetRow | null => {
                        const travel = summarizeTravelOnlyEntriesForPerson(
                            person,
                            entries
                        );

                        if (travel.hours <= 0 || !travel.start || !travel.end) {
                            return null;
                        }

                        const sourceEntries = Array.from(
                            new Set(entries.flatMap((entry) => entry.sourceEntryIds))
                        )
                            .map((entryId) => rawEntryById.get(entryId))
                            .filter(
                                (
                                    entry
                                ): entry is InvoiceTimesheetEntry => Boolean(entry)
                            )
                            .sort((a, b) => {
                                const aStart =
                                    new Date(
                                        `${a.dateFrom}T${a.timeFrom ?? "00:00"}`
                                    ).getTime();
                                const bStart =
                                    new Date(
                                        `${b.dateFrom}T${b.timeFrom ?? "00:00"}`
                                    ).getTime();
                                return aStart - bStart;
                            })
                            .map((entry) => ({
                                id: entry.id,
                                workLogId: entry.workLogId,
                                dateFrom: entry.dateFrom,
                                timeFrom: entry.timeFrom ?? "",
                                dateTo: entry.dateTo,
                                timeTo: entry.timeTo ?? "",
                                descType: entry.descType,
                                details: entry.details,
                                persons: entry.persons,
                                note: entry.note,
                                moveFrom: entry.moveFrom,
                                moveTo: entry.moveTo,
                                moveVia: entry.moveVia,
                                location: entry.location,
                                lunchWorked: entry.lunch_worked,
                                clientDuplicated: entry.clientDuplicated === true,
                                clientHomeTravelSpilloverOf:
                                    entry.clientHomeTravelSpilloverOf ?? null,
                            }));

                        return {
                            rowId: `${date}-${person}-${travel.start}-${travel.end}`,
                            date,
                            day: getDayOfWeek(date),
                            dateFormatted: formatDate(date),
                            timeFrom: travel.start.split(":")[0],
                            timeTo: travel.end.split(":")[0],
                            totalHours: roundHours(travel.hours),
                            timesheetTotalHoursDisplay: roundHours(travel.hours),
                            weekdayNormal: 0,
                            weekdayAfter: 0,
                            weekendNormal: 0,
                            weekendAfter: 0,
                            travelWeekday: isWeekendDay ? 0 : travel.hours,
                            travelWeekend: isWeekendDay ? travel.hours : 0,
                            travelWeekdayDisplay: isWeekendDay
                                ? ""
                                : buildTravelDisplay(travel.hours, 0),
                            travelWeekendDisplay: isWeekendDay
                                ? buildTravelDisplay(travel.hours, 0)
                                : "",
                            description: person,
                            sourceEntries,
                            chargeWindowStart: travel.start,
                            chargeWindowEnd: travel.end,
                        };
                    };

                    if (dayWorkEntries.length === 0 && dayWaitEntries.length === 0) {
                        const allDayPersons = Array.from(
                            new Set(
                                sortedDayEntries.flatMap((entry) => entry.persons ?? [])
                            )
                        ).sort();

                        allDayPersons.forEach((person) => {
                            const personTravelEntries = getDayEntriesForPerson(
                                sortedDayEntries,
                                person
                            ).filter((entry) => entry.descType === "이동");

                            splitTravelOnlyEntriesByGap(personTravelEntries, 2).forEach(
                                (travelEntries) => {
                                    const row = buildPureTravelRow(
                                        person,
                                        travelEntries
                                    );
                                    if (row) {
                                        rows.push(row);
                                    }
                                }
                            );
                        });
                        return;
                    }

                    const anchorEntriesForDayBounds =
                        dayWorkEntries.length > 0 ? dayWorkEntries : dayWaitEntries;
                    const firstAnchorStart = Math.min(
                        ...anchorEntriesForDayBounds
                            .map((entry) => getEntryStartTime(entry))
                            .filter((value): value is number => value !== null)
                    );
                    const lastAnchorEnd = Math.max(
                        ...anchorEntriesForDayBounds
                            .map((entry) => getEntryEndTime(entry))
                            .filter((value): value is number => value !== null)
                    );
                    const firstWorkTime = formatTimeHHMM(new Date(firstAnchorStart));
                    const lastWorkTime = formatTimeHHMM(new Date(lastAnchorEnd));

                    const waitPersonsThisDate = new Set<string>();
                    sortedDayEntries.forEach((entry) => {
                        if (entry.descType !== "대기") {
                            return;
                        }
                        entry.persons?.forEach((person) =>
                            waitPersonsThisDate.add(person)
                        );
                    });
                    /** 작업/대기 엔트리에만 적힌 인원도 포함 (이동 구간으로 출퇴근지가 비어 있어도 타임시트 비고에 표시) */
                    const personsOnWorkOrWaitEntries = Array.from(
                        new Set(
                            sortedDayEntries
                                .filter(
                                    (entry) =>
                                        entry.descType === "작업" ||
                                        entry.descType === "대기"
                                )
                                .flatMap((entry) => entry.persons ?? [])
                        )
                    );
                    const currentWorkPersons = Array.from(
                        new Set([
                            ...Array.from(
                                workLocationsByDate.get(date)?.keys() ?? []
                            ),
                            ...waitPersonsThisDate,
                            ...personsOnWorkOrWaitEntries,
                        ])
                    ).sort();
                    const previousDate = shiftDateByDays(date, -1);
                    const nextDate = shiftDateByDays(date, 1);
                    const previousWorkLocations =
                        workLocationsByDate.get(previousDate) ??
                        new Map<string, Set<string>>();
                    const nextWorkLocations =
                        workLocationsByDate.get(nextDate) ??
                        new Map<string, Set<string>>();
                    const hasNextCalendarWorkDate = workLocationsByDate.has(nextDate);

                    const doesWorkContextMatchBlockLocation = (
                        person: string,
                        beforeTravelEntries: InvoiceTimesheetEntry[],
                        afterTravelEntries: InvoiceTimesheetEntry[],
                        workContext: Map<string, Set<string>>
                    ) => {
                        const workPlaces = workContext.get(person);
                        if (!workPlaces || workPlaces.size === 0) {
                            return false;
                        }

                        const blockWorkPlace = inferWorkPlaceFromTravelSegments(
                            beforeTravelEntries,
                            afterTravelEntries
                        );
                        if (!blockWorkPlace) {
                            return false;
                        }

                        return workPlaces.has(blockWorkPlace);
                    };

                    const getWorkingMetricsForEntries = (
                        entries: InvoiceTimesheetEntry[]
                    ) => {
                        let normal = 0;
                        let after = 0;

                        entries.forEach((entry) => {
                            if (entry.descType !== "작업") {
                                return;
                            }

                            const splitManual =
                                entryManualBillableSplitHours[entry.id];
                            const manual = entryManualBillableHours[entry.id];
                            const splitIsPureRounded =
                                Boolean(splitManual) &&
                                isManualRoundedBillableFourOrEight(manual) &&
                                isPureRoundedBillableSplit(splitManual!, manual);

                            if (splitManual && !splitIsPureRounded) {
                                normal +=
                                    splitManual.weekdayNormal +
                                    splitManual.weekendNormal;
                                after +=
                                    splitManual.weekdayAfter +
                                    splitManual.weekendAfter;
                                return;
                            }

                            if (manual !== undefined) {
                                if (isManualRoundedBillableFourOrEight(manual)) {
                                    const raw = rawEntryById.get(entry.id) ?? entry;
                                    const applyYmd = getRoundedBillableApplyYmd(
                                        raw.dateFrom,
                                        raw.dateTo,
                                        (ymd) =>
                                            isWeekend(ymd) ||
                                            holidaySetForTimesheet.has(ymd)
                                    );
                                    if (applyYmd && applyYmd !== date) {
                                        return;
                                    }
                                }
                                normal += manual;
                                return;
                            }

                            const classified = classifyWorkingHours(entry);
                            normal += classified.normalHours;
                            after += classified.afterHours;
                        });

                        return {
                            normal: roundHours(normal),
                            after: roundHours(after),
                            total: roundHours(normal + after),
                        };
                    };

                    const getRoundedManualWorkForEntries = (
                        entries: InvoiceTimesheetEntry[]
                    ): { hours: number; actualStart: string | null } => {
                        let hours = 0;
                        let actualStart: string | null = null;
                        for (const entry of entries) {
                            if (entry.descType !== "작업") {
                                continue;
                            }
                            const manual = entryManualBillableHours[entry.id];
                            if (!isManualRoundedBillableFourOrEight(manual)) {
                                continue;
                            }
                            const split = entryManualBillableSplitHours[entry.id];
                            // 의도적인 N/A 분할(예: N=6 A=2)이 있으면 올림청구 창을 쓰지 않는다.
                            if (
                                split &&
                                !isPureRoundedBillableSplit(split, manual)
                            ) {
                                continue;
                            }
                            const raw = rawEntryById.get(entry.id) ?? entry;
                            const applyYmd = getRoundedBillableApplyYmd(
                                raw.dateFrom,
                                raw.dateTo,
                                (ymd) =>
                                    isWeekend(ymd) ||
                                    holidaySetForTimesheet.has(ymd)
                            );
                            if (applyYmd !== date) {
                                continue;
                            }
                            hours += manual;
                            if (
                                entry.timeFrom &&
                                (!actualStart || entry.timeFrom < actualStart)
                            ) {
                                actualStart = entry.timeFrom;
                            }
                        }
                        return {
                            hours: roundHours(hours),
                            actualStart,
                        };
                    };

                    const getManualWorkSplitForEntries = (
                        entries: InvoiceTimesheetEntry[]
                    ): ManualBillableSplitHours | null => {
                        let found = false;
                        const result: ManualBillableSplitHours = {
                            weekdayNormal: 0,
                            weekdayAfter: 0,
                            weekendNormal: 0,
                            weekendAfter: 0,
                        };

                        entries.forEach((entry) => {
                            if (entry.descType !== "작업") {
                                return;
                            }
                            const split = entryManualBillableSplitHours[entry.id];
                            if (!split) {
                                return;
                            }
                            const manual = entryManualBillableHours[entry.id];
                            // 올림청구(4/8)가 N=4/N=8 분할로도 들어간 경우 분할은 무시하고
                            // 올림청구 경로만 쓴다(8+8 이중 합산 방지).
                            if (
                                isManualRoundedBillableFourOrEight(manual) &&
                                isPureRoundedBillableSplit(split, manual)
                            ) {
                                return;
                            }
                            found = true;
                            result.weekdayNormal += split.weekdayNormal;
                            result.weekdayAfter += split.weekdayAfter;
                            result.weekendNormal += split.weekendNormal;
                            result.weekendAfter += split.weekendAfter;
                        });

                        if (!found) {
                            return null;
                        }

                        return {
                            weekdayNormal: roundHours(result.weekdayNormal),
                            weekdayAfter: roundHours(result.weekdayAfter),
                            weekendNormal: roundHours(result.weekendNormal),
                            weekendAfter: roundHours(result.weekendAfter),
                        };
                    };

                    /** 올림 청구(4h/8h) 시 타임시트 분할 열 표시용 — 항상 자동 N+A 분류 */
                    const getWorkingMetricsForEntriesDisplay = (
                        entries: InvoiceTimesheetEntry[]
                    ) => {
                        let normal = 0;
                        let after = 0;

                        entries.forEach((entry) => {
                            if (entry.descType !== "작업") {
                                return;
                            }

                            const classified = classifyWorkingHours(entry);
                            normal += classified.normalHours;
                            after += classified.afterHours;
                        });

                        return {
                            normal: roundHours(normal),
                            after: roundHours(after),
                            total: roundHours(normal + after),
                        };
                    };

                    const getWaitingHoursForEntries = (
                        entries: InvoiceTimesheetEntry[]
                    ) => {
                        let total = 0;

                        entries.forEach((entry) => {
                            if (entry.descType !== "대기") {
                                return;
                            }

                            const manual = entryManualBillableHours[entry.id];
                            if (manual !== undefined) {
                                total += manual;
                                return;
                            }

                            total += classifyWorkingHours(entry).totalHours;
                        });

                        return roundHours(total);
                    };

                    const getBlockSpanForEntries = (
                        entries: InvoiceTimesheetEntry[]
                    ) => {
                        let earliest: string | null = null;
                        let latest: string | null = null;

                        entries.forEach((entry) => {
                            if (
                                entry.timeFrom &&
                                (!earliest || entry.timeFrom < earliest)
                            ) {
                                earliest = entry.timeFrom;
                            }

                            if (
                                entry.timeTo &&
                                (!latest || entry.timeTo > latest)
                            ) {
                                latest = entry.timeTo;
                            }
                        });

                        return {
                            earliest: earliest ?? firstWorkTime,
                            latest: latest ?? lastWorkTime,
                        };
                    };

                    const summarizeTravelEntries = (
                        entries: InvoiceTimesheetEntry[],
                        fallbackLabel: string,
                        useFixedHomeHours: boolean,
                        person?: string
                    ) => {
                        if (entries.length === 0) {
                            return {
                                kind: "none",
                                hours: 0,
                                start: null as string | null,
                                end: null as string | null,
                                label: "",
                            };
                        }

                        const lastEntry = entries[entries.length - 1];
                        const fixedHours =
                            getHomeTravelHours(lastEntry.location) ?? 0;
                        const windowEntries = getBillableTravelWindowEntries(entries);
                        const earliest =
                            windowEntries
                                .map((entry) => entry.timeFrom)
                                .filter((value): value is string => Boolean(value))
                                .sort()[0] ?? null;
                        const latest =
                            windowEntries
                                .map((entry) => entry.timeTo)
                                .filter((value): value is string => Boolean(value))
                                .sort();
                        const latestValue =
                            latest.length > 0 ? latest[latest.length - 1] : null;
                        const rawWindowEntries =
                            getRawTravelWindowEntries(windowEntries);
                        const rawEarliest =
                            rawWindowEntries
                                .map((entry) => entry.timeFrom)
                                .filter((value): value is string => Boolean(value))
                                .sort()[0] ?? earliest;
                        const rawLatestValues = rawWindowEntries
                            .map((entry) => entry.timeTo)
                            .filter((value): value is string => Boolean(value))
                            .sort();
                        const rawLatest =
                            rawLatestValues.length > 0
                                ? rawLatestValues[rawLatestValues.length - 1]
                                : latestValue;
                        const hasAdjustedFixedHomeWindow = entries.some(
                            (entry) => entry.fixedHomeTravelWindowApplied
                        );
                        /**
                         * 자택 고정 청구시간으로 이미 좁혀진 이동 체인은 원본 구간이 아니라
                         * 보정된 구간을 그대로 쓴다. 자정 분할된 조각마다 원본 시간을 다시
                         * 집계하면 고정시간이 중복 청구된다.
                         */
                        const useAdjustedTravelWindow =
                            useFixedHomeHours || hasAdjustedFixedHomeWindow;
                        const manualOrAutoMixedHours = (() => {
                            let hasManualOverride = false;
                            let sum = 0;
                            for (const e of entries) {
                                const result =
                                    getMergedTravelHoursWithManualOverride(e);
                                hasManualOverride =
                                    hasManualOverride || result.hasManualOverride;
                                sum += result.hours;
                            }
                            return hasManualOverride ? roundHours(sum) : null;
                        })();

                        if (manualOrAutoMixedHours !== null) {
                            const destination = getFinalDestination(lastEntry);
                            const windowStart = useAdjustedTravelWindow
                                ? earliest
                                : rawEarliest;
                            const windowEnd = useAdjustedTravelWindow
                                ? latestValue
                                : rawLatest;
                            /**
                             * 수동 청구시간은 자택 고정시간 상한을 덮어쓴다.
                             * 이때 구간 길이도 수동 청구시간에 맞춰야 타임시트 From/To가
                             * 어긋나지 않는다. 청구 구간은 항상 작업지에 붙은 쪽에 둔다.
                             * (자택으로 복귀 → 출발 시각 기준, 자택에서 출발 → 도착 시각 기준)
                             */
                            const manualWindow = (() => {
                                if (
                                    !hasAdjustedFixedHomeWindow ||
                                    !windowStart ||
                                    !windowEnd
                                ) {
                                    return { start: windowStart, end: windowEnd };
                                }

                                const returnsHome =
                                    normalizeLocationName(destination) === "자택";

                                return returnsHome
                                    ? {
                                          start: windowStart,
                                          end: shiftTimeByHours(
                                              date,
                                              windowStart,
                                              manualOrAutoMixedHours
                                          ),
                                      }
                                    : {
                                          start: shiftTimeByHours(
                                              date,
                                              windowEnd,
                                              -manualOrAutoMixedHours
                                          ),
                                          end: windowEnd,
                                      };
                            })();

                            return {
                                kind: fallbackLabel,
                                hours: manualOrAutoMixedHours,
                                start: manualWindow.start,
                                end: manualWindow.end,
                                label: destination || fallbackLabel,
                            };
                        }

                        const override =
                            person !== undefined
                                ? getLatestTravelChargeOverrideForEntries(
                                      entries,
                                      person
                                  )
                                : null;

                        if (override?.target === "lodging") {
                            return {
                                kind: "continued",
                                hours: 1,
                                start: earliest,
                                end: latestValue,
                                label: fallbackLabel,
                            };
                        }

                        const destination = getFinalDestination(lastEntry);
                        const personHasHomeOnEntries =
                            person !== undefined &&
                            entries.some((entry) =>
                                personHasHomeTravelOverride(entry, person)
                            );
                        const hasHomeBadgeForPerson =
                            override?.target === "home" ||
                            (override == null &&
                                person !== undefined &&
                                entries.some(
                                    (entry) =>
                                        hasHomeInTravel(entry) ||
                                        personHasHomeTravelOverride(
                                            entry,
                                            person
                                        ) ||
                                        resolveMoveEndpointBadge(
                                            entry.moveFrom,
                                            entry.moveTo
                                        )?.target === "home"
                                ));
                        const useSiteFixedOnHomeBadge =
                            person !== undefined &&
                            personUsesSiteFixedHoursWithHomeBadge(person) &&
                            hasHomeBadgeForPerson &&
                            fixedHours > 0;
                        const usesHomeFixedCharge =
                            (override?.target === "home" && fixedHours > 0) ||
                            useSiteFixedOnHomeBadge ||
                            (useFixedHomeHours &&
                                fixedHours > 0 &&
                                !entries.some(isGangdongHomeTravel) &&
                                entries.some(
                                    (entry) =>
                                        isHomeWorkSiteCommute(entry) ||
                                        hasHomeInTravel(entry) ||
                                        (person !== undefined
                                            ? personHasHomeTravelOverride(
                                                  entry,
                                                  person
                                              )
                                            : entryHasHomeTravelOverrideForAllPersons(
                                                  entry
                                              )) ||
                                        entry.fixedHomeTravelWindowApplied ||
                                        entry.clientHomeTravelSpilloverOf != null
                                ));

                        if (usesHomeFixedCharge) {
                            const onlySpilloverPieces = entries.every(
                                (entry) => entry.clientHomeTravelSpilloverOf != null
                            );
                            /**
                             * 자택 배지 고정시간(우상윤 포함)은 24:00 종료여도 고정시간을 쓴다.
                             * spillover 전용 행만 조각 시간을 쓴다.
                             */
                            const hours = useSiteFixedOnHomeBadge
                                ? sumSiteFixedHomeHoursForPerson(
                                      entries,
                                      person ?? "",
                                      fixedHours
                                  )
                                : override?.target === "home" &&
                                    fixedHours > 0 &&
                                    !onlySpilloverPieces
                                  ? fixedHours
                                  : sumAllocatedTravelHoursForEntries(entries);
                            const returnsHome =
                                normalizeLocationName(destination) === "자택" ||
                                personHasHomeOnEntries ||
                                entries.some((entry) => hasHomeInTravel(entry));
                            const windowStart = useAdjustedTravelWindow
                                ? earliest
                                : rawEarliest;
                            const windowEnd = onlySpilloverPieces
                                ? useAdjustedTravelWindow
                                    ? latestValue
                                    : rawLatest
                                : returnsHome && windowStart
                                  ? shiftTimeByHours(date, windowStart, hours)
                                  : useAdjustedTravelWindow
                                    ? latestValue
                                    : rawLatest;
                            return {
                                kind:
                                    override?.target === "home" ||
                                    entries.some((entry) => hasHomeInTravel(entry))
                                        ? `${fallbackLabel}-home`
                                        : fallbackLabel,
                                hours,
                                start: windowStart,
                                end: windowEnd,
                                label: destination || fallbackLabel,
                            };
                        }

                        /**
                         * 자택 고정시간은 이미 getAdjustedTravelDateTimes 에서 구간별
                         * 상한으로 반영돼 있다. 여기서 체인 전체를 고정시간 하나로
                         * 덮어쓰면 자택과 무관한 구간의 실제 이동시간까지 사라진다.
                         */
                        const hours = entries.reduce(
                            (sum, entry) =>
                                sum +
                                (useFixedHomeHours ||
                                entry.fixedHomeTravelWindowApplied
                                    ? calculateRawTravelHours(entry)
                                    : getMergedTravelHoursWithManualOverride(
                                          entry,
                                          false
                                      ).hours),
                            0
                        );

                        return {
                            kind: fallbackLabel,
                            hours: roundHours(hours),
                            start: useAdjustedTravelWindow
                                ? earliest
                                : rawEarliest,
                            end: useAdjustedTravelWindow
                                ? latestValue
                                : rawLatest,
                            label: destination || "최종 철수",
                        };
                    };

                    const getPersonBlocks = (person: string) => {
                        const personEntries = getDayEntriesForPerson(
                            sortedDayEntries,
                            person
                        );
                        type PersonBlock = {
                            workEntries: InvoiceTimesheetEntry[];
                            beforeTravelEntries: InvoiceTimesheetEntry[];
                            afterTravelEntries: InvoiceTimesheetEntry[];
                        };
                        const blocks: PersonBlock[] = [];

                        let currentBlock: PersonBlock | null = null;
                        let interBlockTravelEntries: InvoiceTimesheetEntry[] = [];

                        personEntries.forEach((entry) => {
                            if (entry.descType === "이동") {
                                interBlockTravelEntries.push(entry);
                                return;
                            }

                            if (
                                currentBlock &&
                                interBlockTravelEntries.length === 0
                            ) {
                                currentBlock.workEntries.push(entry);
                                return;
                            }

                            if (!currentBlock) {
                                currentBlock = {
                                    workEntries: [entry],
                                    beforeTravelEntries:
                                        interBlockTravelEntries.slice(),
                                    afterTravelEntries: [],
                                };
                                interBlockTravelEntries = [];
                                return;
                            }

                            const beforeTravelEntriesForNext =
                                interBlockTravelEntries.filter((travelEntry) =>
                                    isDestinationWorkPlace(travelEntry)
                                );
                            const currentAfterTravelEntries =
                                interBlockTravelEntries.filter(
                                    (travelEntry) =>
                                        !isDestinationWorkPlace(travelEntry)
                                );

                            currentBlock.afterTravelEntries =
                                currentAfterTravelEntries;
                            blocks.push(currentBlock);

                            currentBlock = {
                                workEntries: [entry],
                                beforeTravelEntries: beforeTravelEntriesForNext,
                                afterTravelEntries: [],
                            };
                            interBlockTravelEntries = [];
                        });

                        if (currentBlock) {
                            const finalizedSource = currentBlock as PersonBlock;
                            const finalizedBlock = {
                                workEntries: finalizedSource.workEntries,
                                beforeTravelEntries:
                                    finalizedSource.beforeTravelEntries,
                                afterTravelEntries:
                                    interBlockTravelEntries.slice(),
                            };
                            blocks.push(finalizedBlock);
                        }

                        return blocks;
                    };

                    /** 자택 출발 고정시간: 구간 끝은 작업 시작이 아니라 이동 엔트리들의 마지막 도착(To). */
                    const getBeforeTravelChainEndAnchor = (
                        entries: InvoiceTimesheetEntry[],
                        fallbackDate: string,
                        fallbackTime: string
                    ): { anchorDate: string; anchorTime: string } => {
                        let maxEndMs = -1;
                        let anchorDate = fallbackDate;
                        let anchorTime = fallbackTime;
                        for (const e of entries) {
                            const endMs = getEntryEndTime(e);
                            if (endMs !== null && endMs > maxEndMs) {
                                maxEndMs = endMs;
                                anchorDate = e.dateTo ?? fallbackDate;
                                anchorTime = e.timeTo ?? fallbackTime;
                            }
                        }
                        return { anchorDate, anchorTime };
                    };

                    const getInitialBeforeTravelChargeEndAnchor = (
                        entries: InvoiceTimesheetEntry[],
                        blockStartTime: string
                    ): { anchorDate: string; anchorTime: string } => {
                        const travelEndAnchor = getBeforeTravelChainEndAnchor(
                            entries,
                            date,
                            blockStartTime
                        );
                        if (dayWorkEntries.length === 0) {
                            return travelEndAnchor;
                        }

                        const travelEndMs = toDateSafe(
                            travelEndAnchor.anchorDate,
                            travelEndAnchor.anchorTime
                        ).getTime();
                        const workStartMs = toDateSafe(
                            date,
                            blockStartTime
                        ).getTime();

                        if (
                            Number.isNaN(travelEndMs) ||
                            Number.isNaN(workStartMs) ||
                            workStartMs - travelEndMs >= 3 * 60 * 60 * 1000
                        ) {
                            return travelEndAnchor;
                        }

                        return { anchorDate: date, anchorTime: blockStartTime };
                    };

                    /** 자택 도착 방향 고정시간: 구간 시작은 작업 종료가 아니라 이동 엔트리들의 첫 출발(From). end = From + 고정시간. */
                    const getAfterTravelChainStartAnchor = (
                        entries: InvoiceTimesheetEntry[],
                        fallbackDate: string,
                        fallbackTime: string
                    ): { anchorDate: string; anchorTime: string } => {
                        let minStartMs = Number.MAX_SAFE_INTEGER;
                        let anchorDate = fallbackDate;
                        let anchorTime = fallbackTime;
                        for (const e of entries) {
                            const startMs = getEntryStartTime(e);
                            if (startMs !== null && startMs < minStartMs) {
                                minStartMs = startMs;
                                anchorDate = e.dateFrom ?? fallbackDate;
                                anchorTime = e.timeFrom ?? fallbackTime;
                            }
                        }
                        return { anchorDate, anchorTime };
                    };

                    const getBeforeTravelSummary = (
                        person: string,
                        blockIndex: number,
                        beforeTravelEntries: InvoiceTimesheetEntry[],
                        afterTravelEntries: InvoiceTimesheetEntry[],
                        blockStartTime: string
                    ) => {
                        if (beforeTravelEntries.length === 0) {
                            return {
                                kind: "none",
                                hours: 0,
                                start: null as string | null,
                                end: null as string | null,
                                label: "",
                            };
                        }

                        if (entriesHaveManualBillableTravel(beforeTravelEntries)) {
                            if (blockIndex === 0) {
                                return summarizeTravelEntries(
                                    beforeTravelEntries,
                                    "최초투입",
                                    false,
                                    person
                                );
                            }
                            return summarizeTravelEntries(
                                beforeTravelEntries,
                                "이동",
                                true,
                                person
                            );
                        }

                        const override = getLatestTravelChargeOverrideForEntries(
                            beforeTravelEntries,
                            person
                        );
                        const overrideFixedHours =
                            getHomeTravelHours(beforeTravelEntries[0].location) ?? 0;
                        const beforeHasHomeBadge =
                            override?.target === "home" ||
                            (override == null &&
                                beforeTravelEntries.some(
                                    (entry) =>
                                        hasHomeInTravel(entry) ||
                                        personHasHomeTravelOverride(
                                            entry,
                                            person
                                        ) ||
                                        resolveMoveEndpointBadge(
                                            entry.moveFrom,
                                            entry.moveTo
                                        )?.target === "home"
                                ));
                        const beforeUseSiteFixedOnHomeBadge =
                            personUsesSiteFixedHoursWithHomeBadge(person) &&
                            beforeHasHomeBadge &&
                            overrideFixedHours > 0;

                        if (override?.target === "lodging") {
                            const { anchorDate, anchorTime } =
                                blockIndex === 0
                                    ? getInitialBeforeTravelChargeEndAnchor(
                                          beforeTravelEntries,
                                          blockStartTime
                                      )
                                    : { anchorDate: date, anchorTime: blockStartTime };
                            return {
                                kind: "continued",
                                hours: 1,
                                start: shiftTimeByHours(anchorDate, anchorTime, -1),
                                end: anchorTime,
                                label: blockIndex === 0 ? "최초투입" : "이동",
                            };
                        }

                        if (
                            (override?.target === "home" ||
                                beforeUseSiteFixedOnHomeBadge) &&
                            overrideFixedHours > 0
                        ) {
                            const onlySpilloverPieces = beforeTravelEntries.every(
                                (entry) => entry.clientHomeTravelSpilloverOf != null
                            );
                            /**
                             * spillover 배분이 0이면 그대로 0이어야 한다.
                             * `|| raw`를 쓰면 0이 raw(2h)로 덮여 타임시트만 2가 된다.
                             */
                            const chargeHours = onlySpilloverPieces
                                ? sumAllocatedTravelHoursForEntries(
                                      beforeTravelEntries
                                  )
                                : beforeUseSiteFixedOnHomeBadge
                                  ? sumSiteFixedHomeHoursForPerson(
                                        beforeTravelEntries,
                                        person,
                                        overrideFixedHours
                                    )
                                  : overrideFixedHours;
                            const { anchorDate, anchorTime } =
                                blockIndex === 0
                                    ? getInitialBeforeTravelChargeEndAnchor(
                                          beforeTravelEntries,
                                          blockStartTime
                                      )
                                    : getBeforeTravelChainEndAnchor(
                                          beforeTravelEntries,
                                          date,
                                          blockStartTime
                                      );
                            return {
                                kind: blockIndex === 0 ? "initial-home" : "이동-home",
                                hours: chargeHours,
                                start: shiftTimeByHours(
                                    anchorDate,
                                    anchorTime,
                                    -chargeHours
                                ),
                                end: anchorTime,
                                label: blockIndex === 0 ? "최초투입" : "이동",
                            };
                        }

                        if (blockIndex === 0) {
                            const hasHome = beforeTravelEntries.some(
                                (entry) =>
                                    hasHomeInTravel(entry) ||
                                    personHasHomeTravelOverride(entry, person)
                            );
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
                                    getHomeTravelHours(
                                        beforeTravelEntries[0].location
                                    ) ?? 0;

                                if (hasHome && fixedHours > 0) {
                                    /**
                                     * 고정시간 상한은 자택이 맞닿은 구간에만 이미
                                     * 반영돼 있으므로, 보정된 구간들의 합이 곧 청구시간이다.
                                     */
                                    const chargeHours = roundHours(
                                        beforeTravelEntries.reduce(
                                            (sum, entry) =>
                                                sum +
                                                calculateRawTravelHours(entry),
                                            0
                                        )
                                    );
                                    const { anchorDate, anchorTime } =
                                        getInitialBeforeTravelChargeEndAnchor(
                                            beforeTravelEntries,
                                            blockStartTime
                                        );
                                    return {
                                        kind: "initial-home",
                                        hours: chargeHours,
                                        start: shiftTimeByHours(
                                            anchorDate,
                                            anchorTime,
                                            -chargeHours
                                        ),
                                        end: anchorTime,
                                        label: "최초투입",
                                    };
                                }

                                return summarizeTravelEntries(
                                    beforeTravelEntries,
                                    "최초투입",
                                    false,
                                    person
                                );
                            }

                            const { anchorDate, anchorTime } =
                                getInitialBeforeTravelChargeEndAnchor(
                                    beforeTravelEntries,
                                    blockStartTime
                                );
                            return {
                                kind: "continued",
                                hours: 1,
                                start: shiftTimeByHours(anchorDate, anchorTime, -1),
                                end: anchorTime,
                                label: "작업지속",
                            };
                        }

                        return summarizeTravelEntries(
                            beforeTravelEntries,
                            "이동",
                            true,
                            person
                        );
                    };

                    const getAfterTravelSummary = (
                        person: string,
                        blockIndex: number,
                        totalBlocks: number,
                        beforeTravelEntries: InvoiceTimesheetEntry[],
                        afterTravelEntries: InvoiceTimesheetEntry[],
                        blockEndTime: string
                    ) => {
                        if (afterTravelEntries.length === 0) {
                            return {
                                kind: "none",
                                hours: 0,
                                start: null as string | null,
                                end: null as string | null,
                                label: "",
                            };
                        }

                        if (entriesHaveManualBillableTravel(afterTravelEntries)) {
                            if (blockIndex < totalBlocks - 1) {
                                return summarizeTravelEntries(
                                    afterTravelEntries,
                                    "이동",
                                    true,
                                    person
                                );
                            }
                            return summarizeTravelEntries(
                                afterTravelEntries,
                                "최종 철수",
                                true,
                                person
                            );
                        }

                        const override = getLatestTravelChargeOverrideForEntries(
                            afterTravelEntries,
                            person
                        );
                        const overrideFixedHours =
                            getHomeTravelHours(afterTravelEntries[0].location) ?? 0;
                        const afterHasHomeBadge =
                            override?.target === "home" ||
                            (override == null &&
                                afterTravelEntries.some(
                                    (entry) =>
                                        hasHomeInTravel(entry) ||
                                        personHasHomeTravelOverride(
                                            entry,
                                            person
                                        ) ||
                                        resolveMoveEndpointBadge(
                                            entry.moveFrom,
                                            entry.moveTo
                                        )?.target === "home"
                                ));
                        const afterUseSiteFixedOnHomeBadge =
                            personUsesSiteFixedHoursWithHomeBadge(person) &&
                            afterHasHomeBadge &&
                            overrideFixedHours > 0;

                        if (override?.target === "lodging") {
                            return {
                                kind: "continued",
                                hours: 1,
                                start: blockEndTime,
                                end: shiftTimeByHours(date, blockEndTime, 1),
                                label: blockIndex < totalBlocks - 1 ? "이동" : "최종 철수",
                            };
                        }

                        if (
                            (override?.target === "home" ||
                                afterUseSiteFixedOnHomeBadge) &&
                            overrideFixedHours > 0
                        ) {
                            /**
                             * 출장지 고정시간(우상윤 자택 배지 포함)은 구간이 24:00에
                             * 끝나도 고정시간을 쓴다. midnight 조각이라고 raw/배분만
                             * 쓰면 22:00~24:00이 1h로 줄어 이동이 1시간 모자란다.
                             * spillover 전용 행만 조각 시간을 쓴다.
                             */
                            const onlySpilloverPieces = afterTravelEntries.every(
                                (entry) => entry.clientHomeTravelSpilloverOf != null
                            );
                            /**
                             * spillover 배분이 0이면 그대로 0이어야 한다.
                             * `|| raw`를 쓰면 0이 raw(2h)로 덮여 타임시트만 2가 된다.
                             */
                            const chargeHours = onlySpilloverPieces
                                ? sumAllocatedTravelHoursForEntries(
                                      afterTravelEntries
                                  )
                                : afterUseSiteFixedOnHomeBadge
                                  ? sumSiteFixedHomeHoursForPerson(
                                        afterTravelEntries,
                                        person,
                                        overrideFixedHours
                                    )
                                  : overrideFixedHours;
                            const { anchorDate, anchorTime } =
                                getAfterTravelChainStartAnchor(
                                    afterTravelEntries,
                                    date,
                                    blockEndTime
                                );
                            const rawEnd = shiftTimeByHours(
                                anchorDate,
                                anchorTime,
                                chargeHours
                            );
                            /**
                             * 자정을 넘는 고정시간(예: 23:00+2h → 01:00)은 당일 행에
                             * end=01:00을 넣으면 문자열 정렬로 Time To가 23으로 깨진다.
                             * 당일은 24:00까지, 나머지 시간은 다음날 조각(spillover)이 담당.
                             */
                            const crossesMidnight =
                                anchorDate === date &&
                                rawEnd !== "24:00" &&
                                rawEnd < anchorTime;
                            const hoursUntilMidnight = (() => {
                                const startMs = toDateSafe(
                                    anchorDate,
                                    anchorTime
                                ).getTime();
                                const midnightMs =
                                    toDateSafe(date, "24:00").getTime();
                                if (
                                    Number.isNaN(startMs) ||
                                    Number.isNaN(midnightMs) ||
                                    midnightMs <= startMs
                                ) {
                                    return chargeHours;
                                }
                                return roundHours(
                                    (midnightMs - startMs) / (60 * 60 * 1000)
                                );
                            })();
                            return {
                                kind:
                                    blockIndex < totalBlocks - 1
                                        ? "이동-home"
                                        : "최종 철수-home",
                                hours: crossesMidnight
                                    ? hoursUntilMidnight
                                    : Math.min(chargeHours, hoursUntilMidnight),
                                start: anchorTime,
                                end:
                                    crossesMidnight ||
                                    chargeHours > hoursUntilMidnight
                                        ? "24:00"
                                        : rawEnd,
                                label:
                                    blockIndex < totalBlocks - 1
                                        ? "이동"
                                        : "최종 철수",
                            };
                        }

                        const clipAfterTravelToSameDay = <
                            T extends {
                                hours: number;
                                start: string | null;
                                end: string | null;
                            },
                        >(
                            summary: T
                        ): T => {
                            if (
                                !summary.start ||
                                summary.hours <= 0 ||
                                summary.start === "00:00"
                            ) {
                                return summary;
                            }
                            const startMs = toDateSafe(
                                date,
                                summary.start
                            ).getTime();
                            const midnightMs = toDateSafe(date, "24:00").getTime();
                            if (
                                Number.isNaN(startMs) ||
                                Number.isNaN(midnightMs) ||
                                midnightMs <= startMs
                            ) {
                                return summary;
                            }
                            const hoursUntilMidnight = roundHours(
                                (midnightMs - startMs) / (60 * 60 * 1000)
                            );
                            if (summary.hours <= hoursUntilMidnight) {
                                return summary;
                            }
                            return {
                                ...summary,
                                hours: hoursUntilMidnight,
                                end: "24:00",
                            };
                        };

                        if (blockIndex < totalBlocks - 1) {
                            return clipAfterTravelToSameDay(
                                summarizeTravelEntries(
                                    afterTravelEntries,
                                    "이동",
                                    true,
                                    person
                                )
                            );
                        }

                        const afterHasHome = afterTravelEntries.some(
                            (entry) =>
                                hasHomeInTravel(entry) ||
                                personHasHomeTravelOverride(entry, person)
                        );
                        /**
                         * 자택 이동은 작업지속(1h) 제외 → 아래 summarize(소요-1/고정시간).
                         */
                        if (
                            hasNextCalendarWorkDate &&
                            !afterHasHome &&
                            doesWorkContextMatchBlockLocation(
                                person,
                                beforeTravelEntries,
                                afterTravelEntries,
                                nextWorkLocations
                            )
                        ) {
                            const start = afterTravelEntries[0].timeFrom ?? blockEndTime;
                            return {
                                kind: "continued",
                                hours: 1,
                                start,
                                end: shiftTimeByHours(date, start, 1),
                                label: "작업지속",
                            };
                        }

                        return clipAfterTravelToSameDay(
                            summarizeTravelEntries(
                                afterTravelEntries,
                                "최종 철수",
                                true,
                                person
                            )
                        );
                    };

                    type PersonDayRow = {
                        person: string;
                        rowKey: string;
                        priority: number;
                        sourceEntryIds: number[];
                        timeFrom: string;
                        timeTo: string;
                        totalHours: number;
                        weekdayNormal: number;
                        weekdayAfter: number;
                        weekendNormal: number;
                        weekendAfter: number;
                        travelWeekday: number;
                        travelWeekend: number;
                        travelWeekdayDisplay: string;
                        travelWeekendDisplay: string;
                        label: string;
                        chargeWindowStart?: string;
                        chargeWindowEnd?: string;
                        timesheetChargeDisplay?: {
                            weekdayNormal: number;
                            weekdayAfter: number;
                            weekendNormal: number;
                            weekendAfter: number;
                        };
                        timesheetTotalHoursDisplay?: number;
                    };

                    const splitFirstBlockLeadingTravelEntries = (
                        beforeTravelEntries: InvoiceTimesheetEntry[]
                    ) => {
                        const firstInboundTravelIndex = beforeTravelEntries.findIndex(
                            (entry) => isDestinationWorkPlace(entry)
                        );

                        if (firstInboundTravelIndex <= 0) {
                            return {
                                detachedLeadingEntries:
                                    [] as InvoiceTimesheetEntry[],
                                effectiveBeforeTravelEntries: beforeTravelEntries,
                            };
                        }

                        return {
                            detachedLeadingEntries: beforeTravelEntries.slice(
                                0,
                                firstInboundTravelIndex
                            ),
                            effectiveBeforeTravelEntries:
                                beforeTravelEntries.slice(firstInboundTravelIndex),
                        };
                    };

                    const splitTravelEntriesByGap = (
                        travelEntries: InvoiceTimesheetEntry[],
                        minimumGapHours: number
                    ) => {
                        if (travelEntries.length <= 1) {
                            return travelEntries.length === 0 ? [] : [travelEntries];
                        }

                        const sortedEntries = [...travelEntries].sort((a, b) => {
                            const aStart =
                                getEntryStartTime(a) ?? Number.MAX_SAFE_INTEGER;
                            const bStart =
                                getEntryStartTime(b) ?? Number.MAX_SAFE_INTEGER;
                            if (aStart !== bStart) {
                                return aStart - bStart;
                            }
                            const aEnd =
                                getEntryEndTime(a) ?? Number.MAX_SAFE_INTEGER;
                            const bEnd =
                                getEntryEndTime(b) ?? Number.MAX_SAFE_INTEGER;
                            return aEnd - bEnd;
                        });

                        const groups: InvoiceTimesheetEntry[][] = [];
                        let currentGroup: InvoiceTimesheetEntry[] = [];
                        const minimumGapMs = minimumGapHours * 60 * 60 * 1000;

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

                    const buildTravelOnlyRow = (
                        person: string,
                        entries: InvoiceTimesheetEntry[],
                        useFixedHomeHours = false
                    ): PersonDayRow | null => {
                        const moveEntries = entries.filter(
                            (entry) => entry.descType === "이동"
                        );
                        const travel = summarizeTravelEntries(
                            moveEntries,
                            "최종 철수",
                            useFixedHomeHours,
                            person
                        );

                        if (
                            moveEntries.length === 0 ||
                            travel.hours <= 0 ||
                            !travel.start ||
                            !travel.end
                        ) {
                            return null;
                        }

                        return {
                            person,
                            rowKey: [
                                "travel-only",
                                travel.kind,
                                travel.hours,
                                travel.start,
                                travel.end,
                            ].join("|"),
                            priority: -1,
                            sourceEntryIds: Array.from(
                                new Set(entries.flatMap((entry) => entry.sourceEntryIds))
                            ),
                            timeFrom: travel.start.split(":")[0],
                            timeTo: travel.end.split(":")[0],
                            totalHours: roundHours(travel.hours),
                            timesheetTotalHoursDisplay: roundHours(travel.hours),
                            weekdayNormal: 0,
                            weekdayAfter: 0,
                            weekendNormal: 0,
                            weekendAfter: 0,
                            travelWeekday: isWeekendDay ? 0 : travel.hours,
                            travelWeekend: isWeekendDay ? travel.hours : 0,
                            travelWeekdayDisplay: isWeekendDay
                                ? ""
                                : buildTravelDisplay(travel.hours, 0),
                            travelWeekendDisplay: isWeekendDay
                                ? buildTravelDisplay(travel.hours, 0)
                                : "",
                            label: "",
                            chargeWindowStart: travel.start,
                            chargeWindowEnd: travel.end,
                        };
                    };

                    const currentWorkPersonSet = new Set(currentWorkPersons);
                    const allDayPersons = Array.from(
                        new Set(
                            sortedDayEntries.flatMap((entry) => entry.persons ?? [])
                        )
                    ).sort();

                    const travelOnlyRows: PersonDayRow[] = allDayPersons.flatMap(
                        (person) => {
                            if (currentWorkPersonSet.has(person)) {
                                return [];
                            }

                            const personEntries = getDayEntriesForPerson(
                                sortedDayEntries,
                                person
                            );

                            const row = buildTravelOnlyRow(person, personEntries);
                            return row ? [row] : [];
                        }
                    );

                    const personRows: PersonDayRow[] = [
                        ...travelOnlyRows,
                        ...currentWorkPersons.flatMap((person) => {
                            const blocks = getPersonBlocks(person);
                            const firstBlock = blocks[0] ?? null;
                            const firstBlockLeadingTravel =
                                firstBlock === null
                                    ? {
                                          detachedLeadingEntries:
                                              [] as InvoiceTimesheetEntry[],
                                          effectiveBeforeTravelEntries:
                                              [] as InvoiceTimesheetEntry[],
                                      }
                                    : splitFirstBlockLeadingTravelEntries(
                                          firstBlock.beforeTravelEntries
                                      );
                            const detachedLeadingTravelRow =
                                firstBlockLeadingTravel.detachedLeadingEntries
                                    .length > 0
                                    ? buildTravelOnlyRow(
                                          person,
                                          firstBlockLeadingTravel.detachedLeadingEntries,
                                          true
                                      )
                                    : null;

                            return [
                                ...(detachedLeadingTravelRow
                                    ? [detachedLeadingTravelRow]
                                    : []),
                                ...blocks.flatMap((block, blockIndex) => {
                                    const afterTravelGroups =
                                        blockIndex === blocks.length - 1
                                            ? splitTravelEntriesByGap(
                                                  block.afterTravelEntries,
                                                  2
                                              )
                                            : [block.afterTravelEntries];
                                    const effectiveAfterTravelEntries =
                                        afterTravelGroups[0] ?? [];
                                    const detachedTrailingTravelRows =
                                        afterTravelGroups
                                            .slice(1)
                                            .map((entries) =>
                                                buildTravelOnlyRow(
                                                    person,
                                                    entries,
                                                    true
                                                )
                                            )
                                            .filter(
                                                (row): row is PersonDayRow =>
                                                    Boolean(row)
                                            );
                                    const effectiveBeforeTravelEntries =
                                        blockIndex === 0
                                            ? firstBlockLeadingTravel
                                                  .effectiveBeforeTravelEntries
                                            : block.beforeTravelEntries;
                                const working = getWorkingMetricsForEntries(
                                    block.workEntries
                                );
                                const workingDisplay =
                                    getWorkingMetricsForEntriesDisplay(
                                        block.workEntries
                                    );
                                const manualWorkSplit =
                                    getManualWorkSplitForEntries(block.workEntries);
                                const roundedManualWork =
                                    getRoundedManualWorkForEntries(
                                        block.workEntries
                                    );
                                const roundedManualWorkHours =
                                    roundedManualWork.hours;
                                const hasRoundedManualWorkInBlock =
                                    roundedManualWorkHours > 0;
                                const nonRoundedNormalHours = roundHours(
                                    Math.max(
                                        0,
                                        working.normal - roundedManualWorkHours
                                    )
                                );
                                const waitingHours = getWaitingHoursForEntries(
                                    block.workEntries
                                );
                                const blockSpan = getBlockSpanForEntries(
                                    block.workEntries
                                );
                                const beforeTravel = getBeforeTravelSummary(
                                    person,
                                    blockIndex,
                                    effectiveBeforeTravelEntries,
                                    effectiveAfterTravelEntries,
                                    blockSpan.earliest
                                );
                                const afterTravel = getAfterTravelSummary(
                                    person,
                                    blockIndex,
                                    blocks.length,
                                    effectiveBeforeTravelEntries,
                                    effectiveAfterTravelEntries,
                                    blockSpan.latest
                                );

                                const gangdongFactory = normalizeLocationName(
                                    "강동동 공장"
                                );
                                const lastBeforeTravelEntry =
                                    effectiveBeforeTravelEntries.length > 0
                                        ? effectiveBeforeTravelEntries[
                                              effectiveBeforeTravelEntries.length - 1
                                          ]
                                        : null;
                                const firstAfterTravelEntry =
                                    effectiveAfterTravelEntries.length > 0
                                        ? effectiveAfterTravelEntries[0]
                                        : null;
                                const factoryWrapsWorkBlock =
                                    lastBeforeTravelEntry &&
                                    firstAfterTravelEntry &&
                                    normalizeLocationName(
                                        getFinalDestination(lastBeforeTravelEntry)
                                    ) === gangdongFactory &&
                                    normalizeLocationName(
                                        getTravelEntryOrigin(firstAfterTravelEntry)
                                    ) === gangdongFactory;

                                const beforeTravelHasManualBillable =
                                    entriesHaveManualBillableTravel(
                                        effectiveBeforeTravelEntries
                                    );
                                const afterTravelHasManualBillable =
                                    entriesHaveManualBillableTravel(
                                        effectiveAfterTravelEntries
                                    );
                                const beforeMoveHours =
                                    factoryWrapsWorkBlock &&
                                    !beforeTravelHasManualBillable
                                        ? 0
                                        : beforeTravel.hours;
                                const afterMoveHours =
                                    factoryWrapsWorkBlock &&
                                    !afterTravelHasManualBillable
                                        ? 0
                                        : afterTravel.hours;

                                const travelHours = roundHours(
                                    beforeMoveHours +
                                        afterMoveHours +
                                        waitingHours
                                );
                                const moveTravelHours = roundHours(
                                    beforeMoveHours + afterMoveHours
                                );
                                const timeFrom =
                                    [
                                        beforeTravel.start,
                                        blockSpan.earliest,
                                        afterTravel.start,
                                    ]
                                        .filter(
                                            (value): value is string =>
                                                Boolean(value)
                                        )
                                        .sort()[0] ?? blockSpan.earliest;
                                const timeTo =
                                    (() => {
                                        const candidates = [
                                            blockSpan.latest,
                                            beforeTravel.end,
                                            afterTravel.end,
                                        ]
                                            .filter(
                                                (value): value is string =>
                                                    Boolean(value)
                                            )
                                            .sort();

                                        return candidates.length > 0
                                            ? candidates[candidates.length - 1]
                                            : blockSpan.latest;
                                    })();
                                const chargedStartCandidates = [
                                    beforeMoveHours > 0 ? beforeTravel.start : null,
                                    working.total > 0 || waitingHours > 0
                                        ? blockSpan.earliest
                                        : null,
                                    afterMoveHours > 0 ? afterTravel.start : null,
                                ].filter(
                                    (value): value is string => Boolean(value)
                                );
                                const chargedEndCandidates = [
                                    beforeMoveHours > 0 ? beforeTravel.end : null,
                                    working.total > 0 || waitingHours > 0
                                        ? blockSpan.latest
                                        : null,
                                    afterMoveHours > 0 ? afterTravel.end : null,
                                ].filter(
                                    (value): value is string => Boolean(value)
                                );
                                const roundedWorkWindow =
                                    roundedManualWorkHours === 4
                                        ? getFourHourRoundedWorkWindow(
                                              date,
                                              roundedManualWork.actualStart ??
                                                  blockSpan.earliest
                                          )
                                        : roundedManualWorkHours === 8
                                          ? {
                                                start: "08:00",
                                                end: "17:00",
                                            }
                                          : null;
                                /**
                                 * 4h 올림청구는 실제 시작 시각을 기준으로 08~17시 안에서
                                 * 점심(12~13시)을 제외해 4시간을 확보한다. 17시를 넘으면
                                 * 작업창을 앞으로 당긴다. 8h는 08~17시로 고정한다.
                                 * 작업 전·후 이동은 숙소 1h 또는 출장지별 자택 고정시간 등
                                 * 위에서 계산한 청구 이동시간을 작업창 앞뒤에 붙인다.
                                 */
                                const chargeWindowStart = roundedWorkWindow
                                    ? shiftTimeByHours(
                                          date,
                                          roundedWorkWindow.start,
                                          -beforeMoveHours
                                      )
                                    : chargedStartCandidates.sort()[0] ?? timeFrom;
                                const chargeWindowEnd = roundedWorkWindow
                                    ? shiftTimeByHours(
                                          date,
                                          roundedWorkWindow.end,
                                          afterMoveHours
                                      )
                                    : chargedEndCandidates.sort()[
                                          chargedEndCandidates.length - 1
                                      ] ?? timeTo;
                                const label =
                                    afterTravel.kind.startsWith("final")
                                        ? afterTravel.label
                                        : beforeTravel.kind.startsWith("initial")
                                          ? beforeTravel.label
                                          : "";
                                const priority =
                                    blockIndex === 0
                                        ? 0
                                        : afterTravel.kind.startsWith("final")
                                          ? 2
                                          : 1;

                                    const blockRow: PersonDayRow = {
                                        person,
                                        rowKey: [
                                            blockIndex,
                                            beforeTravel.kind,
                                            beforeMoveHours,
                                            afterTravel.kind,
                                            afterMoveHours,
                                            working.normal,
                                            working.after,
                                            timeFrom,
                                            timeTo,
                                        ].join("|"),
                                        priority,
                                        sourceEntryIds: Array.from(
                                            new Set(
                                                [
                                                    ...effectiveBeforeTravelEntries,
                                                    ...block.workEntries,
                                                    ...effectiveAfterTravelEntries,
                                                ].flatMap(
                                                    (entry) => entry.sourceEntryIds
                                                )
                                            )
                                        ),
                                        timeFrom: timeFrom.split(":")[0],
                                        timeTo: timeTo.split(":")[0],
                                        totalHours: roundHours(
                                            working.total + travelHours
                                        ),
                                        timesheetTotalHoursDisplay: roundHours(
                                            (manualWorkSplit ||
                                            hasRoundedManualWorkInBlock
                                                ? working.total
                                                : workingDisplay.total) + travelHours
                                        ),
                                        weekdayNormal: roundHours(
                                            (manualWorkSplit
                                                ? manualWorkSplit.weekdayNormal
                                                : isWeekendDay
                                                  ? 0
                                                  : nonRoundedNormalHours) +
                                                (isWeekendDay
                                                    ? 0
                                                    : roundedManualWorkHours)
                                        ),
                                        weekdayAfter: manualWorkSplit
                                            ? manualWorkSplit.weekdayAfter
                                            : isWeekendDay
                                              ? 0
                                              : working.after,
                                        weekendNormal: roundHours(
                                            (manualWorkSplit
                                                ? manualWorkSplit.weekendNormal
                                                : isWeekendDay
                                                  ? nonRoundedNormalHours
                                                  : 0) +
                                                (isWeekendDay
                                                    ? roundedManualWorkHours
                                                    : 0)
                                        ),
                                        weekendAfter: manualWorkSplit
                                            ? manualWorkSplit.weekendAfter
                                            : isWeekendDay
                                              ? working.after
                                              : 0,
                                        travelWeekday: isWeekendDay ? 0 : travelHours,
                                        travelWeekend: isWeekendDay ? travelHours : 0,
                                        travelWeekdayDisplay: isWeekendDay
                                            ? ""
                                            : buildTravelDisplay(
                                                  moveTravelHours,
                                                  waitingHours
                                              ),
                                        travelWeekendDisplay: isWeekendDay
                                            ? buildTravelDisplay(
                                                  moveTravelHours,
                                                  waitingHours
                                              )
                                            : "",
                                        label,
                                        chargeWindowStart,
                                        chargeWindowEnd,
                                        timesheetChargeDisplay: undefined,
                                    };

                                    return [blockRow, ...detachedTrailingTravelRows];
                                }),
                            ];
                        }),
                    ];

                    const groupedRows = new Map<
                        string,
                        {
                            row: PersonDayRow;
                            persons: string[];
                            sourceEntryIds: Set<number>;
                        }
                    >();
                    personRows.forEach((personRow) => {
                        if (!groupedRows.has(personRow.rowKey)) {
                            groupedRows.set(personRow.rowKey, {
                                row: personRow,
                                persons: [],
                                sourceEntryIds: new Set<number>(),
                            });
                        }
                        groupedRows.get(personRow.rowKey)!.persons.push(
                            personRow.person
                        );
                        personRow.sourceEntryIds.forEach((entryId) => {
                            groupedRows.get(personRow.rowKey)!.sourceEntryIds.add(
                                entryId
                            );
                        });
                    });

                    const orderedRows = Array.from(groupedRows.values()).sort(
                        (a, b) => {
                            if (a.row.timeFrom !== b.row.timeFrom) {
                                return a.row.timeFrom.localeCompare(
                                    b.row.timeFrom
                                );
                            }
                            if (a.row.priority !== b.row.priority) {
                                return a.row.priority - b.row.priority;
                            }
                            if (a.persons.length !== b.persons.length) {
                                return b.persons.length - a.persons.length;
                            }
                            return a.row.timeTo.localeCompare(b.row.timeTo);
                        }
                    );

                    orderedRows.forEach((group, index) => {
                        const description = group.persons.join(", ");

                        rows.push({
                            rowId: `${date}-${index}`,
                            date,
                            day: getDayOfWeek(date),
                            dateFormatted: formatDate(date),
                            timeFrom: group.row.timeFrom,
                            timeTo: group.row.timeTo,
                            totalHours: group.row.totalHours,
                            weekdayNormal: group.row.weekdayNormal,
                            weekdayAfter: group.row.weekdayAfter,
                            weekendNormal: group.row.weekendNormal,
                            weekendAfter: group.row.weekendAfter,
                            travelWeekday: group.row.travelWeekday,
                            travelWeekend: group.row.travelWeekend,
                            travelWeekdayDisplay: group.row.travelWeekdayDisplay,
                            travelWeekendDisplay: group.row.travelWeekendDisplay,
                            description,
                            hideDayDate: index > 0,
                            sourceEntries: Array.from(group.sourceEntryIds)
                                .map((entryId) => rawEntryById.get(entryId))
                                .filter(
                                    (
                                        entry
                                    ): entry is InvoiceTimesheetEntry => Boolean(entry)
                                )
                                .sort((a, b) => {
                                    const aStart =
                                        new Date(
                                            `${a.dateFrom}T${a.timeFrom ?? "00:00"}`
                                        ).getTime();
                                    const bStart =
                                        new Date(
                                            `${b.dateFrom}T${b.timeFrom ?? "00:00"}`
                                        ).getTime();
                                    return aStart - bStart;
                                })
                                .map((entry) => ({
                                    id: entry.id,
                                    workLogId: entry.workLogId,
                                    dateFrom: entry.dateFrom,
                                    timeFrom: entry.timeFrom ?? "",
                                    dateTo: entry.dateTo,
                                    timeTo: entry.timeTo ?? "",
                                    descType: entry.descType,
                                    details: entry.details,
                                    persons: entry.persons,
                                    note: entry.note,
                                    moveFrom: entry.moveFrom,
                                    moveTo: entry.moveTo,
                                    moveVia: entry.moveVia,
                                    location: entry.location,
                                    lunchWorked: entry.lunch_worked,
                                    clientDuplicated:
                                        entry.clientDuplicated === true,
                                    clientHomeTravelSpilloverOf:
                                        entry.clientHomeTravelSpilloverOf ?? null,
                                })),
                            chargeWindowStart: group.row.chargeWindowStart,
                            chargeWindowEnd: group.row.chargeWindowEnd,
                            timesheetChargeDisplay:
                                group.row.timesheetChargeDisplay,
                            timesheetTotalHoursDisplay:
                                group.row.timesheetTotalHoursDisplay,
                        });
                    });
                });

                const finalTimesheetRows = mergeConsecutiveTimesheetRowsSamePersonnel(
                    mergeAdjacentTimesheetRowsByVisibleTimeAndCharge(
                        applyChargedTimeWindowToTimesheetRows(rows)
                    )
                );
                if (isStaleRequest()) return;

                if (isIncrementalTimesheetRebuild) {
                    forceFullTimesheetRebuildRef.current = false;
                }

                if (timesheetOutputMode === "append") {
                    setTimesheetRows((prev) =>
                        sortTimesheetRows([...prev, ...finalTimesheetRows])
                    );
                } else {
                    setTimesheetRows(finalTimesheetRows);
                    const isPristineInvoiceState =
                        invoiceUndoPastRef.current.length === 0 &&
                        Object.keys(travelChargeOverrides).length === 0 &&
                        Object.keys(entryManualBillableHours).length === 0 &&
                        Object.keys(entryManualBillableSplitHours).length === 0 &&
                        deletedTimesheetEntries.length === 0 &&
                        Object.keys(invoiceSkilledFitterByTimesheetRowKeyRef.current)
                            .length === 0 &&
                        Object.keys(
                            invoiceSkilledFitterOptOutByTimesheetRowKeyRef.current
                        ).length === 0;
                    if (isIncrementalTimesheetRebuild) {
                        /**
                         * 보고서 추가 재빌드: 기존 행의 초기 스냅샷은 유지해
                         * 파란 수정 표시(올림청구·시간 변경 등)가 풀리지 않게 한다.
                         * 새로 생긴 identity만 현재 표시값을 baseline으로 추가한다.
                         */
                        const prev =
                            initialTimesheetRowValueByIdentityRef.current;
                        const next: typeof prev = { ...prev };
                        const liveKeys = new Set<string>();
                        for (const row of finalTimesheetRows) {
                            const key = getTimesheetRowIdentityKey(row);
                            liveKeys.add(key);
                            if (next[key] === undefined) {
                                next[key] =
                                    getTimesheetRowDisplayedValueSnapshot(row);
                            }
                        }
                        for (const key of Object.keys(next)) {
                            if (!liveKeys.has(key)) {
                                delete next[key];
                            }
                        }
                        initialTimesheetRowValueByIdentityRef.current = next;
                    } else {
                        const shouldInitializeInitialSnapshot =
                            (!isDraftMode && !shouldReuseLoadedData) ||
                            isPristineInvoiceState;
                        if (shouldInitializeInitialSnapshot) {
                            initialTimesheetRowValueByIdentityRef.current =
                                Object.fromEntries(
                                    finalTimesheetRows.map((row) => [
                                        getTimesheetRowIdentityKey(row),
                                        getTimesheetRowDisplayedValueSnapshot(
                                            row
                                        ),
                                    ])
                                );
                        }
                    }
                }
            } catch (error) {
                console.error("보고서 데이터 로드 실패:", error);
                showError("보고서 데이터를 불러오는 중 오류가 발생했습니다.");
            } finally {
                if (
                    !isNonDestructiveWorkLogUpdate &&
                    !shouldReuseLoadedData
                ) {
                    setLoading(false);
                }
            }
        };

        loadWorkLogData();

        return () => {
            workLogDataLoadRequestRef.current += 1;
        };
    }, [
        invoiceDraftIdParam,
        workLogIdsParam,
        showError,
        travelChargeOverrides,
        workLogDataList,
        entryManualBillableHours,
        entryManualBillableSplitHours,
        deletedTimesheetEntries,
    ]);

    const handleMenuClick = () => {
        setSidebarOpen(!sidebarOpen);
    };

    const handleSidebarClose = () => {
        setSidebarOpen(false);
    };

    // 출장지 매핑 함수
    const mapWorkPlace = (location: string | null): string => {
        if (!location) return "";
        
        // 첫 번째 출장지 추출
        const firstLocation = location.split(",")[0].trim();
        
        // 매핑 규칙 적용
        if (firstLocation === "HD중공업(해양)") {
            return "HHI";
        } else if (firstLocation === "HD미포") {
            return "HMD";
        } else if (firstLocation === "HD삼호") {
            return "HSHI";
        }
        
        // 나머지는 원본 값 그대로 반환
        return firstLocation;
    };

    const vesselBase = workLogDataList[0]?.workLog.vessel || "";
    const shipNameDisplay =
        invoiceHullNoOverride !== null ? invoiceHullNoOverride : vesselBase;
    const workPlaceBase = mapWorkPlace(
        workLogDataList[0]?.workLog.location || null
    );
    const workPlaceDisplay =
        invoiceWorkPlaceOverride !== null
            ? invoiceWorkPlaceOverride
            : workPlaceBase;
    const primaryOrderGroup = useMemo(
        () =>
            resolvePrimaryWorkLogOrderGroup(
                workLogDataList.map((data) => data.workLog)
            ),
        [workLogDataList]
    );
    const workOrderFromDisplay = useMemo(
        () => resolveInvoiceWorkOrderFromDisplay(primaryOrderGroup),
        [primaryOrderGroup]
    );
    const invoiceRecipientDisplay = useMemo(
        () => resolveInvoiceRecipientInfo(primaryOrderGroup),
        [primaryOrderGroup]
    );
    const engineTypeBase = workLogDataList[0]?.workLog.engine || "";
    const engineTypeDisplay =
        invoiceEngineTypeOverride !== null
            ? invoiceEngineTypeOverride
            : engineTypeBase;
    const poNumberDisplay = invoicePoNumberOverride ?? "";
    const invoiceNumberDisplay = invoiceInvoiceNumberOverride ?? "";
    /** Hull no. ↔ 잡디/타임시트 SHIP NAME 동일 값 */
    const hullNoDisplay = shipNameDisplay;
    const workItemDisplay = useMemo(
        () =>
            resolveInvoiceWorkItemDisplay(
                invoiceWorkItemOverride,
                workLogDataList
            ),
        [invoiceWorkItemOverride, workLogDataList]
    );
    /** PDF 메뉴 목록: 짧을 때는 기존과 동일, 항목이 많으면 max-height만 완만히 증가 */
    const invoicePdfMenuListMaxHeight = useMemo(() => {
        const n = workLogDataList.length;
        if (n <= 10) {
            return "min(60vh, 22rem)";
        }
        const extraRem = Math.min((n - 10) * 0.52, 11);
        return `min(78vh, ${22 + extraRem}rem)`;
    }, [workLogDataList.length]);
    const formatBoundaryTime = (value: string) => {
        if (!value) return "";
        return value.includes(":")
            ? value
            : `${String(value).padStart(2, "0")}:00`;
    };
    const formatDateParts = (dateString: string) => {
        const date = new Date(`${dateString}T00:00:00`);
        return {
            day: String(date.getDate()).padStart(2, "0"),
            month: MONTH_LABELS[date.getMonth()],
            year: String(date.getFullYear()),
        };
    };
    const formatDateWithYear = (dateString: string) => {
        const { day, month, year } = formatDateParts(dateString);
        return `${day}.${month}.${year}`;
    };
    const formatDateObjectWithYear = (date: Date) => {
        const day = String(date.getDate()).padStart(2, "0");
        const month = MONTH_LABELS[date.getMonth()];
        const year = String(date.getFullYear());
        return `${day}.${month}.${year}`;
    };
    const formatWorkPeriodAndPlace = (
        startDate: string,
        endDate: string,
        place: string
    ) => {
        if (!startDate || !endDate) {
            return place ? `at ${place}` : "";
        }

        const start = formatDateParts(startDate);
        const end = formatDateParts(endDate);
        let periodLabel = "";

        if (startDate === endDate) {
            periodLabel = `${start.day}.${start.month}.${start.year}`;
        } else if (start.year === end.year && start.month === end.month) {
            periodLabel = `${start.day}~${end.day}.${end.month}.${end.year}`;
        } else if (start.year === end.year) {
            periodLabel = `${start.day}.${start.month}~${end.day}.${end.month}.${end.year}`;
        } else {
            periodLabel = `${start.day}.${start.month}.${start.year}~${end.day}.${end.month}.${end.year}`;
        }

        return place ? `${periodLabel} at ${place}` : periodLabel;
    };
    const getInitialOrigin = (entry: TimesheetSourceEntryData): string => {
        const moveFrom = entry.moveFrom?.trim();
        if (moveFrom) {
            return moveFrom;
        }

        const parsed = parseTravelRoutePlaces(entry.details ?? "");
        if (parsed) {
            return parsed.origin;
        }

        return (entry.details ?? "").replace(/\s*이동\.?\s*$/, "").trim();
    };
    const resolvePlaceToCity = (place: string, workLocation?: string | null) => {
        const normalizedPlace = normalizeLocationName(place);
        const resolvedPlace =
            normalizedPlace === "숙소"
                ? normalizeLocationName(getPrimaryLocation(workLocation ?? null))
                : normalizedPlace;

        if (
            [
                "자택",
                "강동동 공장",
                "PNC",
                "PNIT",
                "HPNT",
                "BNCT",
                "HJNC",
            ].includes(resolvedPlace)
        ) {
            return "Busan";
        }

        if (
            ["HD중공업(해양)", "HD미포", "HHI", "HMD"].includes(resolvedPlace)
        ) {
            return "Ulsan";
        }

        if (["HD삼호", "HSHI"].includes(resolvedPlace)) {
            return "Mokpo";
        }

        if (["한화오션", "삼성중공업"].includes(resolvedPlace)) {
            return "Geoje";
        }

        return "";
    };
    const pickPriorityCity = (cities: string[]) => {
        const uniqueCities = Array.from(new Set(cities.filter(Boolean)));
        if (uniqueCities.includes("Busan")) {
            return "Busan";
        }

        return uniqueCities[0] ?? "";
    };
    const getTravelOverrideBoundaryPlace = (
        entry: TimesheetSourceEntryData,
        mode: "departure" | "return"
    ): string | null => {
        if (entry.descType !== "이동") {
            return null;
        }

        const origin = normalizeLocationName(getInitialOrigin(entry));
        const destination = normalizeLocationName(
            getFinalDestination({
                ...entry,
                sourceEntryIds: [entry.id],
            } as InvoiceTimesheetEntry)
        );
        const direction =
            destination === "자택"
                ? "return"
                : origin === "자택"
                  ? "departure"
                  : destination === "숙소"
                    ? "return"
                    : origin === "숙소"
                      ? "departure"
                      : null;

        if (direction !== mode) {
            return null;
        }

        const targets = (entry.persons ?? [])
            .map((person) => getTravelChargeOverride(entry.id, person)?.target)
            .filter(Boolean);
        if (targets.includes("home")) {
            return "자택";
        }
        if (targets.includes("lodging")) {
            return "숙소";
        }

        return null;
    };
    const getRowBoundaryCity = (
        row: TimesheetRow,
        mode: "departure" | "return"
    ) => {
        if (row.sourceEntries.length === 0) {
            return "";
        }

        const sourceEntriesWithAdjustedTimes = row.sourceEntries.map((entry) => {
            const adjusted = getAdjustedTravelDateTimes(entry as InvoiceTimesheetEntry);
            return {
                entry,
                start: adjusted.dateFrom && adjusted.timeFrom
                    ? toDateSafe(adjusted.dateFrom, adjusted.timeFrom)
                    : null,
                end: adjusted.dateTo && adjusted.timeTo
                    ? toDateSafe(adjusted.dateTo, adjusted.timeTo)
                    : null,
            };
        });

        const boundaryTime =
            mode === "departure"
                ? sourceEntriesWithAdjustedTimes
                      .map((item) => item.start?.getTime() ?? Number.MAX_SAFE_INTEGER)
                      .reduce((min, value) => Math.min(min, value), Number.MAX_SAFE_INTEGER)
                : sourceEntriesWithAdjustedTimes
                      .map((item) => item.end?.getTime() ?? 0)
                      .reduce((max, value) => Math.max(max, value), 0);

        const boundaryEntries = sourceEntriesWithAdjustedTimes
            .filter((item) =>
                mode === "departure"
                    ? item.start?.getTime() === boundaryTime
                    : item.end?.getTime() === boundaryTime
            )
            .map((item) => item.entry);

        const cities = boundaryEntries
            .map((entry) => {
                const overridePlace = getTravelOverrideBoundaryPlace(entry, mode);
                const place =
                    overridePlace ??
                    (mode === "departure"
                        ? entry.descType === "이동"
                            ? getInitialOrigin(entry)
                            : getPrimaryLocation(entry.location ?? null)
                        : entry.descType === "이동"
                          ? getFinalDestination(entry as InvoiceTimesheetEntry)
                          : getPrimaryLocation(entry.location ?? null));

                return resolvePlaceToCity(place, entry.location);
            })
            .filter(Boolean);

        return pickPriorityCity(cities);
    };
    const invoiceDateDisplay = formatDateObjectWithYear(new Date());
    const sortedTimesheetDates = Array.from(
        new Set(timesheetRows.map((row) => row.date).filter(Boolean))
    ).sort();
    const invoiceWorkPeriodBase = formatWorkPeriodAndPlace(
        sortedTimesheetDates[0] ?? "",
        sortedTimesheetDates[sortedTimesheetDates.length - 1] ?? "",
        workPlaceDisplay
    );
    const invoiceWorkPeriodDisplay =
        invoiceWorkPeriodPlaceOverride !== null
            ? invoiceWorkPeriodPlaceOverride
            : invoiceWorkPeriodBase;
    const formatHourQuantity = (value: number) => {
        const rounded = Math.round(value * 10) / 10;
        return Number.isInteger(rounded) ? String(rounded) : String(rounded);
    };
    const shouldShowInvoiceManpowerHourRow = (value: number) =>
        Math.round(value * 10) / 10 !== 0;
    const formatInvoiceManpowerKrwWithCommas = (value: number) =>
        Math.round(value).toLocaleString("ko-KR");
    const formatInvoiceManpowerLineTotalKrw = (
        hours: number,
        unitKrw: number
    ) =>
        formatInvoiceManpowerKrwWithCommas(
            Math.round((Math.round(hours * 10) / 10) * unitKrw)
        );
    const invoiceLineItemsSpacerCellClass =
        "px-4 py-2 text-sm leading-5 border-b border-gray-300";
    const renderInvoiceLineItemsSpacerRow = () => (
        <tr aria-hidden="true">
            <td className={invoiceLineItemsSpacerCellClass}>
                <span
                    className="block h-5 overflow-hidden opacity-0"
                    aria-hidden="true"
                >
                    &nbsp;
                </span>
            </td>
            <td
                className={`${invoiceLineItemsSpacerCellClass} border-l border-gray-300 text-center`}
            >
                <span
                    className="block h-5 overflow-hidden opacity-0"
                    aria-hidden="true"
                >
                    &nbsp;
                </span>
            </td>
            <td
                className={`${invoiceLineItemsSpacerCellClass} border-l border-gray-300 text-center`}
            >
                <span
                    className="block h-5 overflow-hidden opacity-0"
                    aria-hidden="true"
                >
                    &nbsp;
                </span>
            </td>
            <td
                className={`${invoiceLineItemsSpacerCellClass} border-l border-gray-300 text-right`}
            >
                <span
                    className="block h-5 overflow-hidden opacity-0"
                    aria-hidden="true"
                >
                    &nbsp;
                </span>
            </td>
            <td
                className={`${invoiceLineItemsSpacerCellClass} border-l border-gray-300 text-right`}
            >
                <span
                    className="block h-5 overflow-hidden opacity-0"
                    aria-hidden="true"
                >
                    &nbsp;
                </span>
            </td>
        </tr>
    );
    /** R&D는 항상 행(그룹) 단위. 노말은 "날짜별 보기"(`date:` 키)일 때만 행 단위 — 인원별 보기는 날짜 합산 유지 */
    const usesRowScopedMealGroups = (
        sectionTitle: string,
        sectionKey: string | undefined
    ) =>
        sectionTitle === "R&D TIMESHEET" ||
        (sectionTitle.startsWith("NORMAL TIMESHEET") &&
            sectionKey?.startsWith("date:"));

    const getMealGroupKey = (
        sectionTitle: string,
        sectionKey: string | undefined,
        row: TimesheetRow
    ) =>
        usesRowScopedMealGroups(sectionTitle, sectionKey)
            ? `${sectionTitle}::row::${row.rowId}`
            : `${sectionTitle}::date::${row.date}`;
    const getMealGroupRows = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow
    ) =>
        rows.filter(
            (candidate) =>
                getMealGroupKey(sectionTitle, sectionKey, candidate) ===
                getMealGroupKey(sectionTitle, sectionKey, row)
        );

    /** 숙박은 달력 날짜당 1회만 집계·표시 (야간 작업으로 같은 날 행이 여러 개여도 중복 없음) */
    const getLodgingGroupKey = (sectionTitle: string, row: TimesheetRow) =>
        `${sectionTitle}::lodging::date::${row.date}`;
    const getLodgingGroupRows = (rows: TimesheetRow[], row: TimesheetRow) =>
        rows.filter((candidate) => candidate.date === row.date);
    const isFirstRowForLodgingGroup = (rows: TimesheetRow[], row: TimesheetRow) =>
        getLodgingGroupRows(rows, row)[0]?.rowId === row.rowId;
    const findDateScopedLodgingAdjustmentEntry = (
        sectionTitle: string,
        date: string
    ): MealCountAdjustmentEntry | undefined => {
        const lodgingKey = `${sectionTitle}::lodging::date::${date}`;
        const direct = lodgingCountAdjustmentsBySectionDate[lodgingKey];
        if (direct) {
            return direct;
        }
        if (sectionTitle.includes("NORMAL TIMESHEET")) {
            return lodgingCountAdjustmentsBySectionDate[
                `${sectionTitle}::date::${date}`
            ];
        }
        return undefined;
    };

    /**
     * 같은 rowId는 R&D / NORMAL(날짜별 보기)에서 각각 다른 state 키로 저장됨.
     * 서로 다른 표에서 같은 행의 조정을 맞추기 위한 보조 lookup.
     */
    const findRowScopedMealAdjustmentEntry = (
        rowId: string
    ): MealCountAdjustmentEntry | undefined => {
        const suffix = `::row::${rowId}`;
        let normal: MealCountAdjustmentEntry | undefined;
        let rnd: MealCountAdjustmentEntry | undefined;
        for (const [key, value] of Object.entries(mealCountAdjustmentsBySectionDate)) {
            if (!key.endsWith(suffix)) {
                continue;
            }
            if (key.startsWith("R&D TIMESHEET")) {
                rnd = value;
            } else if (key.includes("NORMAL TIMESHEET")) {
                normal = value;
            }
        }
        return normal ?? rnd;
    };
    /** 작업+대기 합산 시간으로 1/2/3끼 구간 (4h 이하 1, 4h 초과 8h 미만 2, 8h 이상 3) */
    const getMealsPerPersonFromWorkAndWaitingHours = (hours: number) => {
        const rounded = Math.round(hours * 10) / 10;
        if (rounded <= 0) {
            return 0;
        }
        if (rounded <= 4) {
            return 1;
        }
        if (rounded < 8) {
            return 2;
        }
        return 3;
    };
    const getSectionMealGroupData = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow
    ) => {
        const groupRows = getMealGroupRows(sectionTitle, sectionKey, rows, row);
        const workHoursOnly = groupRows.reduce(
            (sum, candidateRow) =>
                sum + getNaturalWorkHoursSumFromRow(candidateRow),
            0
        );
        const waitingHours = groupRows.reduce(
            (sum, candidateRow) =>
                sum + getWaitingHoursFromRowSourceEntries(candidateRow),
            0
        );
        const mealBasisHours =
            Math.round((workHoursOnly + waitingHours) * 10) / 10;
        const peopleCount = getUniquePersonsFromRows(groupRows).length;
        const baseMealsPerPerson =
            getMealsPerPersonFromWorkAndWaitingHours(mealBasisHours);
        const mealGroupKey = getMealGroupKey(sectionTitle, sectionKey, row);
        let mealAdjustment: MealCountAdjustmentEntry | undefined =
            mealCountAdjustmentsBySectionDate[mealGroupKey];

        if (
            mealAdjustment === undefined &&
            usesRowScopedMealGroups(sectionTitle, sectionKey)
        ) {
            mealAdjustment = findRowScopedMealAdjustmentEntry(row.rowId);
        }

        if (mealAdjustment === undefined && sectionTitle === "R&D TIMESHEET") {
            mealAdjustment =
                resolveNormalPersonDateScopedMealAdjustmentRef.current(row);
        }

        if (
            mealAdjustment === undefined &&
            sectionTitle.startsWith("NORMAL TIMESHEET") &&
            !usesRowScopedMealGroups(sectionTitle, sectionKey)
        ) {
            mealAdjustment = findRowScopedMealAdjustmentEntry(row.rowId);
        }

        const mealDelta = mealAdjustment?.delta ?? 0;
        const mealsPerPerson = Math.max(baseMealsPerPerson + mealDelta, 0);

        return {
            peopleCount,
            workHours: mealBasisHours,
            baseMealsPerPerson,
            mealsPerPerson,
            totalMeals: peopleCount * mealsPerPerson,
            isMealAdjusted: mealDelta !== 0,
            mealAdjustLastDirection: mealAdjustment?.lastDirection ?? null,
        };
    };
    const adjustSectionMealGroupMeals = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow,
        delta: number
    ) => {
        setMealCountAdjustmentsBySectionDate((previous) => {
            const key = getMealGroupKey(sectionTitle, sectionKey, row);
            const currentDelta = previous[key]?.delta ?? 0;
            const baseMealsPerPerson = getSectionMealGroupData(
                sectionTitle,
                sectionKey,
                rows,
                row
            ).baseMealsPerPerson;
            const nextMealsPerPerson = Math.max(baseMealsPerPerson + currentDelta + delta, 0);
            const nextDelta = nextMealsPerPerson - baseMealsPerPerson;
            const lastDirection = delta > 0 ? ("up" as const) : ("down" as const);

            if (nextDelta === 0) {
                const { [key]: _removed, ...rest } = previous;
                return rest;
            }

            return {
                ...previous,
                [key]: { delta: nextDelta, lastDirection },
            };
        });
    };
    const getSectionLodgingGroupData = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow
    ) => {
        const lodgingGroupKey = getLodgingGroupKey(sectionTitle, row);
        const baseLodgingCount = countLodgingArrivalPersonsForMealGroup(
            sectionTitle,
            sectionKey,
            rows,
            row
        );
        let lodgingAdjustment: MealCountAdjustmentEntry | undefined =
            lodgingCountAdjustmentsBySectionDate[lodgingGroupKey];

        if (lodgingAdjustment === undefined) {
            lodgingAdjustment = findDateScopedLodgingAdjustmentEntry(
                sectionTitle,
                row.date
            );
        }

        if (lodgingAdjustment === undefined && sectionTitle === "R&D TIMESHEET") {
            lodgingAdjustment =
                resolveNormalPersonDateScopedLodgingAdjustmentRef.current(row);
        }

        const lodgingDelta = lodgingAdjustment?.delta ?? 0;
        const lodgingCount = Math.max(baseLodgingCount + lodgingDelta, 0);

        return {
            baseLodgingCount,
            lodgingCount,
            isLodgingAdjusted: lodgingDelta !== 0,
            lodgingAdjustLastDirection: lodgingAdjustment?.lastDirection ?? null,
        };
    };
    const adjustSectionMealGroupLodging = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow,
        delta: number
    ) => {
        setLodgingCountAdjustmentsBySectionDate((previous) => {
            const key = getLodgingGroupKey(sectionTitle, row);
            const currentDelta = previous[key]?.delta ?? 0;
            const baseLodgingCount = countLodgingArrivalPersonsForMealGroup(
                sectionTitle,
                sectionKey,
                rows,
                row
            );
            const nextLodgingCount = Math.max(
                baseLodgingCount + currentDelta + delta,
                0
            );
            const nextDelta = nextLodgingCount - baseLodgingCount;
            const lastDirection = delta > 0 ? ("up" as const) : ("down" as const);

            if (nextDelta === 0) {
                const { [key]: _removed, ...rest } = previous;
                return rest;
            }

            return {
                ...previous,
                [key]: { delta: nextDelta, lastDirection },
            };
        });
    };
    const getSectionMealsTotal = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[]
    ) =>
        rows.reduce((groupLeadRows, row) => {
            const key = getMealGroupKey(sectionTitle, sectionKey, row);
            if (
                groupLeadRows.some(
                    (candidate) =>
                        getMealGroupKey(sectionTitle, sectionKey, candidate) === key
                )
            ) {
                return groupLeadRows;
            }
            return [...groupLeadRows, row];
        }, [] as TimesheetRow[]).reduce(
            (sum, row) =>
                sum +
                getSectionMealGroupData(sectionTitle, sectionKey, rows, row).totalMeals,
            0
        );
    const mealsCellSplitShell = (left: ReactNode, right: ReactNode) => (
        <div className="flex min-h-[18px] w-full items-stretch">
            <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center border-r border-gray-200 px-0.5">
                {left}
            </div>
            <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center px-0.5">
                {right}
            </div>
        </div>
    );

    const renderMealLodgingAdjustStepper = (
        displayLabel: string,
        isAdjusted: boolean,
        onIncrease: (event: React.MouseEvent<HTMLButtonElement>) => void,
        onDecrease: (event: React.MouseEvent<HTMLButtonElement>) => void,
        increaseAriaLabel: string,
        decreaseAriaLabel: string,
        mutedWhenZero = false
    ) => (
        <div className="relative flex min-h-[18px] w-full items-center justify-center pr-3">
            <span
                className={`block text-center font-semibold leading-none tabular-nums ${
                    isAdjusted
                        ? getTimesheetChangedValueTextClass(true, displayLabel)
                        : mutedWhenZero && displayLabel.replace(/[▲▼]/g, "") === "0"
                          ? "text-gray-400"
                          : "text-gray-900"
                }`}
            >
                {displayLabel}
            </span>
            <div className="absolute right-0 top-1/2 flex -translate-y-1/2 flex-col items-center gap-0">
                <button
                    type="button"
                    className="flex h-2.5 w-2.5 items-center justify-center rounded-none bg-transparent p-0 text-gray-500 hover:text-gray-700"
                    onClick={onIncrease}
                    aria-label={increaseAriaLabel}
                >
                    <svg
                        viewBox="0 0 16 16"
                        width="7"
                        height="7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                    >
                        <path d="M4 10l4-4 4 4" />
                    </svg>
                </button>
                <button
                    type="button"
                    className="flex h-2.5 w-2.5 items-center justify-center rounded-none bg-transparent p-0 text-gray-500 hover:text-gray-700"
                    onClick={onDecrease}
                    aria-label={decreaseAriaLabel}
                >
                    <svg
                        viewBox="0 0 16 16"
                        width="7"
                        height="7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                    >
                        <path d="M4 6l4 4 4-4" />
                    </svg>
                </button>
            </div>
        </div>
    );

    /** Meals 칸에 실제로 표시되는 끼니 수(묶음 첫 행만 값이 있음) */
    const getDisplayedRowTotalMeals = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow
    ) => {
        const isFirstRowForMealGroup =
            getMealGroupRows(sectionTitle, sectionKey, rows, row)[0]?.rowId ===
            row.rowId;
        return isFirstRowForMealGroup
            ? getSectionMealGroupData(sectionTitle, sectionKey, rows, row)
                  .totalMeals
            : 0;
    };

    /**
     * Meals가 1 이상이고 (Time to − Time from) === totalHours 이면
     * Time to +1h (24시면 Time from −1h).
     */
    const applyMealsClockBumpToTimeRange = (
        timeFrom: string,
        timeTo: string,
        totalHours: number,
        mealsCount: number
    ): { timeFrom: string; timeTo: string } => {
        const original = { timeFrom, timeTo };
        if (mealsCount < 1) {
            return original;
        }
        const fromHour = Number.parseInt((timeFrom ?? "").trim(), 10);
        const toHour = Number.parseInt((timeTo ?? "").trim(), 10);
        if (!Number.isFinite(fromHour) || !Number.isFinite(toHour)) {
            return original;
        }
        if (Math.abs(toHour - fromHour - totalHours) > 0.01) {
            return original;
        }
        const pad = (hour: number) => String(hour).padStart(2, "0");
        if (toHour >= 24) {
            if (fromHour <= 0) {
                return original;
            }
            return { timeFrom: pad(fromHour - 1), timeTo };
        }
        return { timeFrom, timeTo: pad(toHour + 1) };
    };

    /**
     * Meals가 있는 행은 Time to − Time from 이 Total Hours보다 커야 한다.
     * 같으면 Time to +1h, Time to가 24시면 대신 Time from −1h.
     */
    const getTimesheetRowDisplayTimeRange = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow
    ): { timeFrom: string; timeTo: string } =>
        applyMealsClockBumpToTimeRange(
            row.timeFrom,
            row.timeTo,
            getTimesheetRowTotalHoursForGrid(row),
            getDisplayedRowTotalMeals(sectionTitle, sectionKey, rows, row)
        );

    const renderMealsCell = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[],
        row: TimesheetRow,
        _sizeClassName: string
    ) => {
        const isFirstRowForMealGroup =
            getMealGroupRows(sectionTitle, sectionKey, rows, row)[0]?.rowId ===
            row.rowId;
        const isLodgingGroupLeadRow = isFirstRowForLodgingGroup(rows, row);
        const cellClassName = `relative px-0 py-0 text-center align-middle ${getTimesheetRowStateClass(
            sectionTitle,
            row
        )}`;

        const lodgingEmpty = (
            <span className="select-none text-gray-300" aria-hidden="true">
                —
            </span>
        );

        if (!isFirstRowForMealGroup && !isLodgingGroupLeadRow) {
            return (
                <td
                    className={cellClassName}
                    {...getTimesheetInteractiveCellProps(sectionTitle, row)}
                >
                    {mealsCellSplitShell(null, lodgingEmpty)}
                </td>
            );
        }

        const lodgingData = isLodgingGroupLeadRow
            ? getSectionLodgingGroupData(sectionTitle, sectionKey, rows, row)
            : null;
        const lodgingLabel =
            lodgingData === null
                ? ""
                : String(lodgingData.lodgingCount) +
                  (lodgingData.isLodgingAdjusted &&
                  lodgingData.lodgingAdjustLastDirection === "up"
                      ? "▲"
                      : lodgingData.isLodgingAdjusted &&
                          lodgingData.lodgingAdjustLastDirection === "down"
                        ? "▼"
                        : "");

        const mealsData = isFirstRowForMealGroup
            ? getSectionMealGroupData(sectionTitle, sectionKey, rows, row)
            : null;
        const mealsLabel =
            mealsData === null
                ? ""
                : mealsData.totalMeals +
                  (mealsData.isMealAdjusted && mealsData.mealAdjustLastDirection === "up"
                      ? "▲"
                      : mealsData.isMealAdjusted &&
                          mealsData.mealAdjustLastDirection === "down"
                        ? "▼"
                        : "");

        return (
            <td
                className={cellClassName}
                {...getTimesheetInteractiveCellProps(sectionTitle, row)}
            >
                {mealsCellSplitShell(
                    isFirstRowForMealGroup ? (
                        renderMealLodgingAdjustStepper(
                            String(mealsLabel),
                            mealsData!.isMealAdjusted,
                            (event) => {
                                event.stopPropagation();
                                adjustSectionMealGroupMeals(
                                    sectionTitle,
                                    sectionKey,
                                    rows,
                                    row,
                                    1
                                );
                            },
                            (event) => {
                                event.stopPropagation();
                                adjustSectionMealGroupMeals(
                                    sectionTitle,
                                    sectionKey,
                                    rows,
                                    row,
                                    -1
                                );
                            },
                            "increase meals",
                            "decrease meals"
                        )
                    ) : null,
                    isLodgingGroupLeadRow ? (
                        renderMealLodgingAdjustStepper(
                            lodgingLabel,
                            lodgingData!.isLodgingAdjusted,
                            (event) => {
                                event.stopPropagation();
                                adjustSectionMealGroupLodging(
                                    sectionTitle,
                                    sectionKey,
                                    rows,
                                    row,
                                    1
                                );
                            },
                            (event) => {
                                event.stopPropagation();
                                adjustSectionMealGroupLodging(
                                    sectionTitle,
                                    sectionKey,
                                    rows,
                                    row,
                                    -1
                                );
                            },
                            "increase lodging",
                            "decrease lodging",
                            true
                        )
                    ) : (
                        lodgingEmpty
                    )
                )}
            </td>
        );
    };

    const effectiveInvoiceSkilledByDate = useMemo(
        () =>
            buildEffectiveSkilledByDateForInvoice(
                timesheetRows,
                selectedSkilledFitters,
                toDateSafe
            ),
        [timesheetRows, selectedSkilledFitters, toDateSafe]
    );

    const isSkilledFitterForTimesheetRow = useCallback(
        (row: TimesheetRow, person: string) => {
            const key = getTimesheetRowSkilledIdentityKey(row);
            const optOut = invoiceSkilledFitterOptOutByTimesheetRowKey[key];
            if (optOut?.includes(person)) {
                return false;
            }
            const designatedOnRow =
                invoiceSkilledFitterByTimesheetRowKey[key] ?? [];
            if (designatedOnRow.includes(person)) {
                return true;
            }
            /**
             * 같은 날 다른 행에 이 인원이 수동 지정돼 있어도, 이 행 인원에 포함되면
             * 날짜 알고리즘 폴백을 그대로 쓴다. (수동 중복 지정 허용)
             * 다만 이 행에 다른 인원만 수동 지정된 경우에는 그 목록만 스킬드로 본다.
             */
            if (designatedOnRow.length > 0) {
                return false;
            }
            return effectiveInvoiceSkilledByDate.get(row.date)?.has(person) ?? false;
        },
        [
            invoiceSkilledFitterByTimesheetRowKey,
            invoiceSkilledFitterOptOutByTimesheetRowKey,
            effectiveInvoiceSkilledByDate,
        ]
    );

    const createEmptyInvoiceHourSummary = () => ({
        weekdayNormal: 0,
        weekdayAfter: 0,
        weekendNormal: 0,
        weekendAfter: 0,
        travelWeekday: 0,
        travelWeekend: 0,
    });
    const getInvoiceManpowerSummaries = () => {
        const skilledAllocatedWorkKeys = new Set<string>();
        const skilledAllocatedTravelKeys = new Set<string>();
        const CARRY_SKILLED_TRAVEL_MAX_GAP_MS = 6 * 60 * 60 * 1000;

        const buildManpowerBillingBlockKey = (row: TimesheetRow) => {
            const sourceEntryKey = row.sourceEntries
                .map((entry) => entry.id)
                .sort((a, b) => a - b)
                .join(",");
            return [
                row.date,
                row.timeFrom,
                row.timeTo,
                sourceEntryKey,
            ].join("|");
        };
        const parseHourFromRowTime = (value: string) => {
            const n = Number.parseInt((value ?? "").trim(), 10);
            if (Number.isNaN(n)) {
                return 0;
            }
            return Math.max(0, Math.min(n, 24));
        };
        const getRowRangeDateTimes = (row: TimesheetRow) => {
            const start = new Date(`${row.date}T00:00:00`);
            start.setHours(parseHourFromRowTime(row.timeFrom), 0, 0, 0);
            const end = new Date(`${row.date}T00:00:00`);
            const endHour = parseHourFromRowTime(row.timeTo);
            if (endHour === 24) {
                end.setDate(end.getDate() + 1);
                end.setHours(0, 0, 0, 0);
            } else {
                end.setHours(endHour, 0, 0, 0);
            }
            return { start, end };
        };
        const rowsForSummary = [...timesheetRows].sort((a, b) => {
            const aStart = getRowRangeDateTimes(a).start.getTime();
            const bStart = getRowRangeDateTimes(b).start.getTime();
            if (aStart !== bStart) {
                return aStart - bStart;
            }
            const aEnd = getRowRangeDateTimes(a).end.getTime();
            const bEnd = getRowRangeDateTimes(b).end.getTime();
            if (aEnd !== bEnd) {
                return aEnd - bEnd;
            }
            return a.rowId.localeCompare(b.rowId);
        });
        const hasManualBillableTravelForPerson = (
            row: TimesheetRow,
            person: string
        ) =>
            row.sourceEntries.some(
                (entry) =>
                    entry.descType === "이동" &&
                    (entry.persons ?? []).includes(person) &&
                    entryManualBillableHours[entry.id] !== undefined
            );
        /** 해당 일에 작업 엔트리가 하나라도 있는지 */
        const dateHasWorkEntry = new Map<string, boolean>();
        /** 해당 일 타임시트에 잡디에서 선택된 Skilled fitter가 한 명이라도 있는지 */
        const dateHasJobSkilledFitter = new Map<string, boolean>();
        for (const r of rowsForSummary) {
            const d = r.date;
            if (r.sourceEntries.some((e) => e.descType === "작업")) {
                dateHasWorkEntry.set(d, true);
            }
            for (const person of getRowPersons(r)) {
                if (isSkilledFitterForTimesheetRow(r, person)) {
                    dateHasJobSkilledFitter.set(d, true);
                }
            }
        }

        let activeSkilledCarry = false;
        let previousRowEndAt: Date | null = null;
        return rowsForSummary.reduce(
            (summary, row) => {
                const rowPeople = getRowPersons(row);
                if (rowPeople.length === 0) {
                    return summary;
                }
                const hasWorkEntry = row.sourceEntries.some(
                    (entry) => entry.descType === "작업"
                );
                const rowRange = getRowRangeDateTimes(row);
                const gapMs =
                    previousRowEndAt === null
                        ? Number.POSITIVE_INFINITY
                        : rowRange.start.getTime() - previousRowEndAt.getTime();
                const isContinuousWithPrevious =
                    previousRowEndAt !== null &&
                    gapMs >= 0 &&
                    gapMs <= CARRY_SKILLED_TRAVEL_MAX_GAP_MS;
                const lodgingSettledPeople =
                    getLodgingSettledPersonNamesForRow(row);
                const travelBillablePeople = rowPeople.filter(
                    (person) =>
                        !lodgingSettledPeople.has(person) ||
                        hasManualBillableTravelForPerson(row, person)
                );
                const blockKey = buildManpowerBillingBlockKey(row);
                const workSkilledAlreadyAllocated =
                    skilledAllocatedWorkKeys.has(blockKey);
                const travelSkilledAlreadyAllocated =
                    skilledAllocatedTravelKeys.has(blockKey);
                const workSkilledPeopleCount = rowPeople.filter((person) =>
                    isSkilledFitterForTimesheetRow(row, person)
                ).length;
                const travelSkilledPeopleCount = travelBillablePeople.filter(
                    (person) => isSkilledFitterForTimesheetRow(row, person)
                ).length;
                const workSkilled = workSkilledAlreadyAllocated
                    ? 0
                    : workSkilledPeopleCount;
                if (hasWorkEntry) {
                    activeSkilledCarry = workSkilled > 0;
                } else if (!isContinuousWithPrevious) {
                    activeSkilledCarry = false;
                }
                const hasTravelHours =
                    row.travelWeekday > 0 || row.travelWeekend > 0;
                const isTravelOnlyRow = !hasWorkEntry;
                /** 이동만 있는 날: 잡 디스크립션 스킬드가 타임시트 이동 행에 있으면 이동 시간도 스킬드 청구 */
                const jobSkilledOnPureTravelCount =
                    isTravelOnlyRow && hasTravelHours
                        ? travelBillablePeople.filter(
                              (person) =>
                                  SKILLED_FITTER_SET.has(person) &&
                                  selectedSkilledFitters.includes(person)
                          ).length
                        : 0;
                let travelSkilled = travelSkilledAlreadyAllocated
                    ? 0
                    : Math.max(travelSkilledPeopleCount, jobSkilledOnPureTravelCount);
                const dayHasWork = dateHasWorkEntry.get(row.date) ?? false;
                const dayHasSkilled = dateHasJobSkilledFitter.get(row.date) ?? false;
                if (
                    travelSkilled > 0 &&
                    !dayHasWork &&
                    !dayHasSkilled &&
                    jobSkilledOnPureTravelCount === 0
                ) {
                    travelSkilled =
                        isContinuousWithPrevious && activeSkilledCarry
                            ? Math.max(travelSkilled, 1)
                            : 0;
                }
                if (workSkilled > 0) {
                    skilledAllocatedWorkKeys.add(blockKey);
                }
                if (travelSkilled > 0) {
                    skilledAllocatedTravelKeys.add(blockKey);
                }
                const workCounts = {
                    skilled: workSkilled,
                    fitter: Math.max(rowPeople.length - workSkilled, 0),
                };
                const travelCounts = {
                    skilled: travelSkilled,
                    fitter: Math.max(travelBillablePeople.length - travelSkilled, 0),
                };

                summary.skilled.weekdayNormal +=
                    row.weekdayNormal * workCounts.skilled;
                summary.skilled.weekdayAfter +=
                    row.weekdayAfter * workCounts.skilled;
                summary.skilled.weekendNormal +=
                    row.weekendNormal * workCounts.skilled;
                summary.skilled.weekendAfter +=
                    row.weekendAfter * workCounts.skilled;
                summary.skilled.travelWeekday +=
                    row.travelWeekday * travelCounts.skilled;
                summary.skilled.travelWeekend +=
                    row.travelWeekend * travelCounts.skilled;

                summary.fitter.weekdayNormal +=
                    row.weekdayNormal * workCounts.fitter;
                summary.fitter.weekdayAfter +=
                    row.weekdayAfter * workCounts.fitter;
                summary.fitter.weekendNormal +=
                    row.weekendNormal * workCounts.fitter;
                summary.fitter.weekendAfter +=
                    row.weekendAfter * workCounts.fitter;
                summary.fitter.travelWeekday +=
                    row.travelWeekday * travelCounts.fitter;
                summary.fitter.travelWeekend +=
                    row.travelWeekend * travelCounts.fitter;
                previousRowEndAt = rowRange.end;
                return summary;
            },
            {
                skilled: createEmptyInvoiceHourSummary(),
                fitter: createEmptyInvoiceHourSummary(),
            }
        );
    };

    const roundHoursForInvoice = (value: number) => Math.round(value * 10) / 10;

    /** 타임시트 분할 열에 올림(4h/8h) 배지 — 소스 작업 엔트리 기준 */
    const getInvoiceTimesheetRoundedManualBadgeLabel = (
        row: TimesheetRow
    ): "4h 청구" | "8h 청구" | null => {
        for (const e of row.sourceEntries) {
            if (e.descType !== "작업") {
                continue;
            }
            if (entryManualBillableSplitHours[e.id]) {
                continue;
            }
            const m = entryManualBillableHours[e.id];
            if (isManualRoundedBillableFourOrEight(m)) {
                return roundHoursForInvoice(m) === 4 ? "4h 청구" : "8h 청구";
            }
        }
        return null;
    };

    /** 자정 분할로 나뉜 연속 작업 행: 자동 구간(4▼/8▼) 판정 시 청구 합을 한 덩어리로 본다(사이드패널 단일 엔트리와 동일). */
    const getRowSplitChargeSumForAutoBracketBadge = (r: TimesheetRow) => {
        const tc = r.timesheetChargeDisplay;
        return tc
            ? tc.weekdayNormal +
              tc.weekdayAfter +
              tc.weekendNormal +
              tc.weekendAfter
            : r.weekdayNormal +
              r.weekdayAfter +
              r.weekendNormal +
              r.weekendAfter;
    };

    const normalizeTimesheetPersonnelKey = (description: string) =>
        description
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .sort((a, b) => a.localeCompare(b, "ko"))
            .join("\0");

    const rowHasWorkSourceEntry = (r: TimesheetRow) =>
        r.sourceEntries.some((e) => e.descType === "작업");

    const isRowRelevantForMidnightWorkBadgeLink = (r: TimesheetRow) =>
        getRowSplitChargeSumForAutoBracketBadge(r) > 0 || rowHasWorkSourceEntry(r);

    const rowEndsAtCalendarMidnight = (r: TimesheetRow) => {
        const t = (r.timeTo ?? "").trim();
        return t === "24";
    };

    const rowStartsAtMidnightHour = (r: TimesheetRow) => {
        const t = (r.timeFrom ?? "").trim();
        return t === "00" || t === "0";
    };

    const collectWorkSplitGroupIdsFromRow = (r: TimesheetRow): string[] => {
        const ids = new Set<string>();
        r.sourceEntries.forEach((e) => {
            if (e.descType === "작업" && e.splitGroupId) {
                ids.add(e.splitGroupId);
            }
        });
        return Array.from(ids);
    };

    const getMidnightSplitWorkClusterForAutoBracketBadge = (
        row: TimesheetRow
    ): TimesheetRow[] => {
        const splitIds = collectWorkSplitGroupIdsFromRow(row);
        if (splitIds.length > 0) {
            const byId = new Map<string, TimesheetRow>();
            timesheetRows.forEach((candidate) => {
                if (
                    candidate.sourceEntries.some(
                        (e) =>
                            e.descType === "작업" &&
                            e.splitGroupId &&
                            splitIds.includes(e.splitGroupId)
                    )
                ) {
                    byId.set(candidate.rowId, candidate);
                }
            });
            return Array.from(byId.values());
        }

        const personnelKey = normalizeTimesheetPersonnelKey(row.description);
        const cluster = new Map<string, TimesheetRow>([[row.rowId, row]]);

        const pickPred = (cur: TimesheetRow): TimesheetRow | null => {
            const predDate = shiftDateByDays(cur.date, -1);
            const candidates = timesheetRows.filter(
                (r) =>
                    r.date === predDate &&
                    normalizeTimesheetPersonnelKey(r.description) ===
                        personnelKey &&
                    rowEndsAtCalendarMidnight(r) &&
                    rowStartsAtMidnightHour(cur) &&
                    isRowRelevantForMidnightWorkBadgeLink(r) &&
                    isRowRelevantForMidnightWorkBadgeLink(cur)
            );
            if (candidates.length === 0) {
                return null;
            }
            candidates.sort((a, b) => b.timeFrom.localeCompare(a.timeFrom));
            return candidates[0] ?? null;
        };

        const pickSucc = (cur: TimesheetRow): TimesheetRow | null => {
            const succDate = shiftDateByDays(cur.date, 1);
            const candidates = timesheetRows.filter(
                (r) =>
                    r.date === succDate &&
                    normalizeTimesheetPersonnelKey(r.description) ===
                        personnelKey &&
                    rowEndsAtCalendarMidnight(cur) &&
                    rowStartsAtMidnightHour(r) &&
                    isRowRelevantForMidnightWorkBadgeLink(cur) &&
                    isRowRelevantForMidnightWorkBadgeLink(r)
            );
            if (candidates.length === 0) {
                return null;
            }
            candidates.sort((a, b) => a.timeFrom.localeCompare(b.timeFrom));
            return candidates[0] ?? null;
        };

        let cur: TimesheetRow | null = row;
        while (cur) {
            const pred = pickPred(cur);
            if (!pred || cluster.has(pred.rowId)) {
                break;
            }
            cluster.set(pred.rowId, pred);
            cur = pred;
        }

        cur = row;
        while (cur) {
            const succ = pickSucc(cur);
            if (!succ || cluster.has(succ.rowId)) {
                break;
            }
            cluster.set(succ.rowId, succ);
            cur = succ;
        }

        return Array.from(cluster.values());
    };

    /** 노말·애프터·주말 합으로 자동 구간 배지 (주황). 올림 청구 파란 배지가 있으면 비표시 */
    const getTimesheetSplitAutoBracketBadgeLabel = (
        row: TimesheetRow
    ): "4▼" | "8▼" | null => {
        const cluster = getMidnightSplitWorkClusterForAutoBracketBadge(row);
        const sum = cluster.reduce(
            (acc, r) => acc + getRowSplitChargeSumForAutoBracketBadge(r),
            0
        );
        const rounded = roundHoursForInvoice(sum);
        if (rounded <= 0) {
            return null;
        }
        if (rounded < 4) {
            return "4▼";
        }
        if (rounded >= 5 && rounded < 8) {
            return "8▼";
        }
        return null;
    };

    const renderSplitHoursCells = (
        row: TimesheetRow,
        sectionTitle: string,
        sizeClassName: string
    ) => {
        const changed = getTimesheetRowChangedFlags(row);
        const manualSplitBadge =
            getInvoiceTimesheetRoundedManualBadgeLabel(row);
        const autoSplitBadge = manualSplitBadge
            ? null
            : getTimesheetSplitAutoBracketBadgeLabel(row);
        const splitBracketLabel = manualSplitBadge ?? autoSplitBadge;
        const splitBadgeIsManual = manualSplitBadge !== null;
        const manualRoundedSplitHighlight = manualSplitBadge !== null;
        const tc = row.timesheetChargeDisplay;
        const wn = tc ? tc.weekdayNormal : row.weekdayNormal;
        const wa = tc ? tc.weekdayAfter : row.weekdayAfter;
        const wkn = tc ? tc.weekendNormal : row.weekendNormal;
        const wka = tc ? tc.weekendAfter : row.weekendAfter;
        const values = {
            weekdayNormal: wn > 0 ? String(wn) : "",
            weekdayAfter: wa > 0 ? String(wa) : "",
            weekendNormal: wkn > 0 ? String(wkn) : "",
            weekendAfter: wka > 0 ? String(wka) : "",
            travelWeekday:
                row.travelWeekdayDisplay ||
                (row.travelWeekday > 0 ? String(row.travelWeekday) : ""),
            travelWeekend:
                row.travelWeekendDisplay ||
                (row.travelWeekend > 0 ? String(row.travelWeekend) : ""),
        };
        const isInteractive = Object.values(values).some((value) => value !== "");
        const baseClassName = `border-r border-gray-300 text-center ${sizeClassName}`;
        const interactiveClassName = isInteractive ? "cursor-pointer" : "";
        const stateClassName = isInteractive
            ? getTimesheetRowStateClass(sectionTitle, row)
            : "";

        const getCellClassName = () =>
            `${baseClassName} ${interactiveClassName} ${stateClassName}`;

        const interactiveCellProps = isInteractive
            ? getTimesheetInteractiveCellProps(sectionTitle, row)
            : {};

        return (
            <>
                <td
                    className={`relative ${getCellClassName()}`}
                    {...interactiveCellProps}
                >
                    {splitBracketLabel !== null && values.weekdayNormal !== "" ? (
                        <span
                            className={
                                splitBadgeIsManual
                                    ? "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-blue-600 px-0.5 py-px text-[8px] font-bold leading-none text-white shadow-sm"
                                    : "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-amber-500 px-0.5 py-px text-[9px] font-bold leading-none text-white shadow-sm"
                            }
                            aria-hidden="true"
                        >
                            {splitBracketLabel}
                        </span>
                    ) : null}
                    <span
                        className={getTimesheetChangedValueTextClass(
                            (changed.weekdayNormal || manualRoundedSplitHighlight) &&
                                values.weekdayNormal !== "",
                            values.weekdayNormal
                        )}
                    >
                        {values.weekdayNormal}
                    </span>
                </td>
                <td
                    className={`relative ${getCellClassName()}`}
                    {...interactiveCellProps}
                >
                    {splitBracketLabel !== null && values.weekdayAfter !== "" ? (
                        <span
                            className={
                                splitBadgeIsManual
                                    ? "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-blue-600 px-0.5 py-px text-[8px] font-bold leading-none text-white shadow-sm"
                                    : "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-amber-500 px-0.5 py-px text-[9px] font-bold leading-none text-white shadow-sm"
                            }
                            aria-hidden="true"
                        >
                            {splitBracketLabel}
                        </span>
                    ) : null}
                    <span
                        className={getTimesheetChangedValueTextClass(
                            (changed.weekdayAfter || manualRoundedSplitHighlight) &&
                                values.weekdayAfter !== "",
                            values.weekdayAfter
                        )}
                    >
                        {values.weekdayAfter}
                    </span>
                </td>
                <td
                    className={`relative ${getCellClassName()}`}
                    {...interactiveCellProps}
                >
                    {splitBracketLabel !== null && values.weekendNormal !== "" ? (
                        <span
                            className={
                                splitBadgeIsManual
                                    ? "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-blue-600 px-0.5 py-px text-[8px] font-bold leading-none text-white shadow-sm"
                                    : "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-amber-500 px-0.5 py-px text-[9px] font-bold leading-none text-white shadow-sm"
                            }
                            aria-hidden="true"
                        >
                            {splitBracketLabel}
                        </span>
                    ) : null}
                    <span
                        className={getTimesheetChangedValueTextClass(
                            (changed.weekendNormal || manualRoundedSplitHighlight) &&
                                values.weekendNormal !== "",
                            values.weekendNormal
                        )}
                    >
                        {values.weekendNormal}
                    </span>
                </td>
                <td
                    className={`relative ${getCellClassName()}`}
                    {...interactiveCellProps}
                >
                    {splitBracketLabel !== null && values.weekendAfter !== "" ? (
                        <span
                            className={
                                splitBadgeIsManual
                                    ? "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-blue-600 px-0.5 py-px text-[8px] font-bold leading-none text-white shadow-sm"
                                    : "pointer-events-none absolute right-0.5 top-0.5 z-[1] rounded bg-amber-500 px-0.5 py-px text-[9px] font-bold leading-none text-white shadow-sm"
                            }
                            aria-hidden="true"
                        >
                            {splitBracketLabel}
                        </span>
                    ) : null}
                    <span
                        className={getTimesheetChangedValueTextClass(
                            (changed.weekendAfter || manualRoundedSplitHighlight) &&
                                values.weekendAfter !== "",
                            values.weekendAfter
                        )}
                    >
                        {values.weekendAfter}
                    </span>
                </td>
                <td
                    className={getCellClassName()}
                    {...interactiveCellProps}
                >
                    <span
                        className={getTimesheetChangedValueTextClass(
                            changed.travelWeekday,
                            values.travelWeekday
                        )}
                    >
                        {values.travelWeekday}
                    </span>
                </td>
                <td
                    className={getCellClassName()}
                    {...interactiveCellProps}
                >
                    <span
                        className={getTimesheetChangedValueTextClass(
                            changed.travelWeekend,
                            values.travelWeekend
                        )}
                    >
                        {values.travelWeekend}
                    </span>
                </td>
            </>
        );
    };

    const getTimesheetRowModalValues = (row: TimesheetRow) => ({
        weekdayNormal: row.weekdayNormal > 0 ? String(row.weekdayNormal) : "",
        weekdayAfter: row.weekdayAfter > 0 ? String(row.weekdayAfter) : "",
        weekendNormal: row.weekendNormal > 0 ? String(row.weekendNormal) : "",
        weekendAfter: row.weekendAfter > 0 ? String(row.weekendAfter) : "",
        travelWeekday:
            row.travelWeekdayDisplay ||
            (row.travelWeekday > 0 ? String(row.travelWeekday) : ""),
        travelWeekend:
            row.travelWeekendDisplay ||
            (row.travelWeekend > 0 ? String(row.travelWeekend) : ""),
    });

    const getRowPersons = (row: TimesheetRow) =>
        row.description
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
    const isInvoiceEffectiveSkilledFitterForPanel = useCallback(
        (entryId: number, date: string, person: string) => {
            const row = timesheetRows.find((r) =>
                r.sourceEntries.some((e) => e.id === entryId)
            );
            if (!row) {
                return effectiveInvoiceSkilledByDate.get(date)?.has(person) ?? false;
            }
            return isSkilledFitterForTimesheetRow(row, person);
        },
        [timesheetRows, effectiveInvoiceSkilledByDate, isSkilledFitterForTimesheetRow]
    );

    const setEntryInvoiceSkilledFitterForEntry = useCallback(
        (entryId: number, person: string, enabled: boolean) => {
            const row = timesheetRows.find((r) =>
                r.sourceEntries.some((e) => e.id === entryId)
            );
            if (!row || !person.trim()) {
                return;
            }
            const key = getTimesheetRowSkilledIdentityKey(row);
            const name = person.trim();
            pushInvoiceUndoSnapshot();
            if (!enabled) {
                setInvoiceSkilledFitterByTimesheetRowKey((prev) => {
                    const cur = prev[key] ?? [];
                    if (!cur.includes(name)) {
                        return prev;
                    }
                    const nextList = cur.filter((p) => p !== name);
                    const next = { ...prev };
                    if (nextList.length === 0) {
                        delete next[key];
                    } else {
                        next[key] = nextList;
                    }
                    return next;
                });
                setInvoiceSkilledFitterOptOutByTimesheetRowKey((prev) => {
                    const cur = prev[key] ?? [];
                    if (cur.includes(name)) {
                        return prev;
                    }
                    return { ...prev, [key]: [...cur, name] };
                });
                return;
            }
            /**
             * 수동 On: 이 행에 추가하고, 같은 날 다른 행에서 이미 스킬드인 인원도
             * 각자 행에 고정한다. 한 명을 켜면 다른 스킬드가 풀리는 일을 막는다.
             */
            setInvoiceSkilledFitterByTimesheetRowKey((prev) => {
                const next: Record<string, string[]> = { ...prev };
                const addToKey = (rowKey: string, personName: string) => {
                    const cur = next[rowKey] ?? [];
                    if (cur.includes(personName)) {
                        return;
                    }
                    next[rowKey] = [...cur, personName];
                };
                addToKey(key, name);
                for (const other of timesheetRows) {
                    if (other.date !== row.date) {
                        continue;
                    }
                    const otherKey = getTimesheetRowSkilledIdentityKey(other);
                    for (const otherPerson of getRowPersons(other)) {
                        if (
                            otherPerson === name ||
                            !isSkilledFitterForTimesheetRow(other, otherPerson)
                        ) {
                            continue;
                        }
                        addToKey(otherKey, otherPerson);
                    }
                }
                return next;
            });
            setInvoiceSkilledFitterOptOutByTimesheetRowKey((prev) => {
                const cur = prev[key];
                if (!cur?.length) {
                    return prev;
                }
                const nextList = cur.filter((p) => p !== name);
                if (nextList.length === cur.length) {
                    return prev;
                }
                const next = { ...prev };
                if (nextList.length === 0) {
                    delete next[key];
                } else {
                    next[key] = nextList;
                }
                return next;
            });
        },
        [
            timesheetRows,
            pushInvoiceUndoSnapshot,
            isSkilledFitterForTimesheetRow,
        ]
    );

    const getEntryInvoiceSkilledFitterDesignation = useCallback(
        (entryId: number) => {
            const row = timesheetRows.find((r) =>
                r.sourceEntries.some((e) => e.id === entryId)
            );
            if (!row) {
                return undefined;
            }
            const designated =
                invoiceSkilledFitterByTimesheetRowKey[
                    getTimesheetRowSkilledIdentityKey(row)
                ] ?? [];
            return designated.length > 0 ? designated[0] : undefined;
        },
        [timesheetRows, invoiceSkilledFitterByTimesheetRowKey]
    );

    const getLodgingSettledPersonNamesForRow = (row: TimesheetRow) => {
        const rowStart = toDateSafe(row.date, row.timeFrom || "00:00").getTime();
        if (Number.isNaN(rowStart)) {
            return new Set<string>();
        }

        const visiblePeople = getRowPersons(row);
        const allTravelEntriesById = new Map<number, TimesheetSourceEntryData>();
        timesheetRows.forEach((candidateRow) => {
            candidateRow.sourceEntries.forEach((entry) => {
                if (entry.descType === "이동") {
                    allTravelEntriesById.set(entry.id, entry);
                }
            });
        });
        row.sourceEntries.forEach((entry) => {
            if (entry.descType === "이동") {
                allTravelEntriesById.set(entry.id, entry);
            }
        });

        const allTravelEntries = Array.from(allTravelEntriesById.values()).sort(
            compareTimesheetSourceEntriesByTimeThenId
        );
        const settledPeople = new Set<string>();

        visiblePeople.forEach((person) => {
            const rowTravelEntries = row.sourceEntries.filter(
                (entry) =>
                    entry.descType === "이동" &&
                    (entry.persons ?? []).includes(person)
            );
            if (rowTravelEntries.length === 0) {
                return;
            }

            const rowEntryIds = new Set(rowTravelEntries.map((entry) => entry.id));
            const personTravelEntries = allTravelEntries.filter((entry) =>
                (entry.persons ?? []).includes(person)
            );
            const groups: TimesheetSourceEntryData[][] = [];
            let currentGroup: TimesheetSourceEntryData[] = [];

            personTravelEntries.forEach((entry, index) => {
                if (index === 0) {
                    currentGroup = [entry];
                    return;
                }

                const previousEntry = personTravelEntries[index - 1];
                const previousEnd = getEntryEndTime(
                    previousEntry as InvoiceTimesheetEntry
                );
                const currentStart = getEntryStartTime(
                    entry as InvoiceTimesheetEntry
                );
                const shouldSplit =
                    previousEnd !== null &&
                    currentStart !== null &&
                    currentStart - previousEnd >= 2 * 60 * 60 * 1000;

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

            const targetGroup = groups.find((group) =>
                group.some((entry) => rowEntryIds.has(entry.id))
            );
            if (!targetGroup) {
                return;
            }

            const hasEarlierLodging = targetGroup.some((entry) => {
                const override = getTravelChargeOverride(entry.id, person);
                if (override?.target !== "lodging") {
                    return false;
                }

                const entryStart = getEntryStartTime(entry as InvoiceTimesheetEntry);
                return entryStart !== null && entryStart < rowStart;
            });

            if (hasEarlierLodging) {
                settledPeople.add(person);
            }
        });

        return settledPeople;
    };
    const getUniquePersonsFromRows = (rows: TimesheetRow[]) =>
        Array.from(
            new Set(
                rows.flatMap((row) => getRowPersons(row))
            )
        ).filter(Boolean);
    const getUniquePersonsFromWorkLogs = (items: WorkLogFullData[]) =>
        Array.from(
            new Set(
                items.flatMap((item) => [
                    ...(item.workers ?? []),
                    ...item.entries.flatMap((entry) => entry.persons ?? []),
                ])
            )
        ).filter(Boolean);
    const formatUsernameDisplay = (username: string) => {
        const baseUsername = username.split("_")[0]?.trim() ?? "";
        if (!baseUsername) return "";

        return baseUsername
            .split(".")
            .filter(Boolean)
            .map((part, index) =>
                index === 0
                    ? part.toUpperCase()
                    : `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`
            )
            .join(" ");
    };
    const getEnglishPersonName = (personName: string) => {
        const trimmed = personName.trim();
        const koreanOverride = INVOICE_ENGLISH_NAME_BY_KOREAN[trimmed];
        if (koreanOverride) {
            return koreanOverride;
        }

        const username = profileUsernameMap[trimmed];
        const display = username ? formatUsernameDisplay(username) : trimmed;
        return INVOICE_ENGLISH_NAME_OVERRIDES[display] ?? display;
    };
    const sortPeopleForMention = (people: string[]) => {
        const uniquePeople = Array.from(new Set(people)).filter(Boolean);
        const hasPriorityPerson = uniquePeople.some((person) =>
            PERSON_MENTION_PRIORITY_INDEX.has(person)
        );

        return [...uniquePeople].sort((a, b) => {
            if (!hasPriorityPerson) {
                return a.localeCompare(b, "ko");
            }

            const aPriority =
                PERSON_MENTION_PRIORITY_INDEX.get(a) ?? Number.MAX_SAFE_INTEGER;
            const bPriority =
                PERSON_MENTION_PRIORITY_INDEX.get(b) ?? Number.MAX_SAFE_INTEGER;

            if (aPriority !== bPriority) {
                return aPriority - bPriority;
            }

            return a.localeCompare(b, "ko");
        });
    };
    const formatEngineerTitleDisplay = (people: string[]) => {
        const sortedPeople = sortPeopleForMention(people);
        if (sortedPeople.length === 0) {
            return "";
        }

        return `${sortedPeople
            .map((person) => getEnglishPersonName(person))
            .join(", ")} / Skilled fitter${sortedPeople.length > 1 ? "s" : ""}`;
    };
    const formatMechanicSummaryDisplay = (
        people: string[],
        representative?: string
    ) => {
        const sortedPeople = sortPeopleForMention(people);
        if (sortedPeople.length === 0) {
            return "";
        }

        const leadPerson = representative && sortedPeople.includes(representative)
            ? representative
            : sortedPeople[0];
        const leadName = getEnglishPersonName(leadPerson);
        if (sortedPeople.length === 1) {
            return `${leadName} / Fitter`;
        }

        const remainingCount = sortedPeople.length - 1;
        return `${leadName} and ${remainingCount} fitter${
            remainingCount > 1 ? "s" : ""
        } (Total ${sortedPeople.length} fitters)`;
    };
    /** Job description Description: `MAN POWER : 1 Skilled fitter and 6 fitters (KT On with …)` */
    const formatJobDescriptionManPowerLine = (
        skilledPeople: string[],
        fitterPeople: string[]
    ) => {
        const skilledNames = sortPeopleForMention(skilledPeople).map((person) =>
            getEnglishPersonName(person)
        );
        const fitterNames = sortPeopleForMention(fitterPeople).map((person) =>
            getEnglishPersonName(person)
        );
        const skilledCount = skilledNames.length;
        const fitterCount = fitterNames.length;
        const skilledLabel =
            skilledCount === 1 ? "Skilled fitter" : "Skilled fitters";
        const fitterLabel = fitterCount === 1 ? "fitter" : "fitters";

        let body = "";
        if (skilledCount > 0 && fitterCount > 0) {
            body = `${skilledCount} ${skilledLabel} and ${fitterCount} ${fitterLabel} (${skilledNames.join(", ")} with ${fitterNames.join(", ")})`;
        } else if (skilledCount > 0) {
            body = `${skilledCount} ${skilledLabel} (${skilledNames.join(", ")})`;
        } else if (fitterCount > 0) {
            body = `${fitterCount} ${fitterLabel} (${fitterNames.join(", ")})`;
        }

        if (!body) {
            return "MAN POWER :";
        }
        return `MAN POWER : ${body}`;
    };
    const getTopSelectableSkilledFitters = (people: string[]) =>
        SKILLED_FITTER_PRIORITY.filter((person) => people.includes(person));
    const getTopSelectableMechanics = (people: string[]) =>
        sortPeopleForMention(people).slice(0, 3);
    const getScopedMechanicRepresentative = (
        scopeKey: string,
        mechanicPeople: string[]
    ) => {
        const sortedMechanics = sortPeopleForMention(mechanicPeople);
        const savedRepresentative = selectedFitterRepresentatives[scopeKey];

        if (savedRepresentative && sortedMechanics.includes(savedRepresentative)) {
            return savedRepresentative;
        }

        return sortedMechanics[0] ?? "";
    };
    const getPersonnelDisplayData = (scopeKey: string, people: string[]) => {
        const uniquePeople = Array.from(new Set(people)).filter(Boolean);
        const engineerPeople = sortPeopleForMention(
            uniquePeople.filter(
                (person) =>
                    SKILLED_FITTER_SET.has(person) &&
                    selectedSkilledFitters.includes(person)
            )
        );
        const mechanicPeople = sortPeopleForMention(
            uniquePeople.filter((person) => !engineerPeople.includes(person))
        );
        const mechanicRepresentative = getScopedMechanicRepresentative(
            scopeKey,
            mechanicPeople
        );

        return {
            engineerDisplay: formatEngineerTitleDisplay(engineerPeople),
            mechanicDisplay: formatMechanicSummaryDisplay(
                mechanicPeople,
                mechanicRepresentative
            ),
            engineerPeople,
            mechanicPeople,
            mechanicRepresentative,
        };
    };

    /** R&D TIMESHEET 참여자 표시 순: Skilled fitter → 잡디 Mechanic(Fitter 대표) → 가나다 */
    const orderRdTimesheetParticipantNames = (
        names: string[],
        timesheetRow: TimesheetRow
    ) => {
        const uniquePeople = Array.from(
            new Set(names.map((n) => n.trim()).filter(Boolean))
        );
        if (uniquePeople.length === 0) {
            return [];
        }
        const engineerPeople = sortPeopleForMention(
            uniquePeople.filter(
                (person) =>
                    SKILLED_FITTER_SET.has(person) &&
                    isSkilledFitterForTimesheetRow(timesheetRow, person)
            )
        );
        const skilledOrdered = [
            ...SKILLED_FITTER_PRIORITY.filter((person) =>
                engineerPeople.includes(person)
            ),
            ...engineerPeople
                .filter(
                    (person) =>
                        !SKILLED_FITTER_PRIORITY.some((p) => p === person)
                )
                .sort((a, b) => a.localeCompare(b, "ko")),
        ];
        const mechanicPeople = sortPeopleForMention(
            uniquePeople.filter((person) => !engineerPeople.includes(person))
        );
        const mechanicRepresentative = getScopedMechanicRepresentative(
            "JOB_DESCRIPTION",
            mechanicPeople
        );
        const restMechanics = mechanicPeople
            .filter((person) => person !== mechanicRepresentative)
            .sort((a, b) => a.localeCompare(b, "ko"));
        const ordered: string[] = [...skilledOrdered];
        if (
            mechanicRepresentative &&
            uniquePeople.includes(mechanicRepresentative) &&
            !ordered.includes(mechanicRepresentative)
        ) {
            ordered.push(mechanicRepresentative);
        }
        ordered.push(...restMechanics);
        const seen = new Set(ordered);
        for (const person of [...uniquePeople].sort((a, b) =>
            a.localeCompare(b, "ko")
        )) {
            if (!seen.has(person)) {
                ordered.push(person);
                seen.add(person);
            }
        }
        return ordered;
    };

    const formatRdTimesheetRowSummaryLine = (row: TimesheetRow) => {
        const uniquePeople = Array.from(
            new Set(
                getRowPersons(row)
                    .map((n) => n.trim())
                    .filter(Boolean)
            )
        );
        if (uniquePeople.length === 0) {
            return "";
        }

        const engineerPeople = sortPeopleForMention(
            uniquePeople.filter(
                (person) =>
                    SKILLED_FITTER_SET.has(person) &&
                    isSkilledFitterForTimesheetRow(row, person)
            )
        );
        const skilledOrdered = [
            ...SKILLED_FITTER_PRIORITY.filter((person) =>
                engineerPeople.includes(person)
            ),
            ...engineerPeople
                .filter(
                    (person) =>
                        !SKILLED_FITTER_PRIORITY.some((p) => p === person)
                )
                .sort((a, b) => a.localeCompare(b, "ko")),
        ];
        const mechanicPeople = sortPeopleForMention(
            uniquePeople.filter((person) => !engineerPeople.includes(person))
        );

        if (skilledOrdered.length > 0) {
            const leadSkilled = skilledOrdered[0];
            const leadName = getEnglishPersonName(leadSkilled);
            const n = mechanicPeople.length;
            if (n === 0) {
                return `${leadName} (Skilled fitter)`;
            }
            return `${leadName} (Skilled fitter) and ${n} fitter${
                n === 1 ? "" : "s"
            }`;
        }

        if (mechanicPeople.length === 0) {
            return "";
        }

        const sortedMech = sortPeopleForMention(mechanicPeople);
        const mechanicRepresentative = getScopedMechanicRepresentative(
            "JOB_DESCRIPTION",
            mechanicPeople
        );
        const leadPerson =
            mechanicRepresentative && sortedMech.includes(mechanicRepresentative)
                ? mechanicRepresentative
                : sortedMech[0];
        const leadName = getEnglishPersonName(leadPerson);
        if (sortedMech.length === 1) {
            return `${leadName} (Fitter)`;
        }
        const remaining = sortedMech.length - 1;
        return `${leadName} (Fitter) and ${remaining} fitter${
            remaining === 1 ? "" : "s"
        }`;
    };

    const openPersonnelEditor = (
        scopeKey: string,
        scopeTitle: string,
        mode: "engineer" | "mechanic",
        people: string[]
    ) => {
        setPersonnelEditor({
            scopeKey,
            scopeTitle,
            mode,
            people,
        });
    };
    const toggleSkilledFitterSelection = (person: string) => {
        if (!SKILLED_FITTER_SET.has(person)) {
            return;
        }

        setSelectedSkilledFitters((previous) => {
            if (previous.includes(person)) {
                return previous.filter((value) => value !== person);
            }

            if (previous.length >= 3) {
                return previous;
            }

            return [...previous, person];
        });
    };
    const selectMechanicRepresentative = (scopeKey: string, person: string) => {
        setSelectedFitterRepresentatives((previous) => ({
            ...previous,
            [scopeKey]: person,
        }));
    };

    const startInvoiceInlineEdit = (
        field: InvoiceInlineEditFieldKey,
        currentValue: string,
        defaultValue: string
    ) => {
        invoiceInlineEditSkipCommitRef.current = false;
        setInvoiceInlineEditField(field);
        setInvoiceInlineEditDraft(currentValue);
        setInvoiceInlineEditDefault(defaultValue);
    };

    const cancelInvoiceInlineEdit = () => {
        invoiceInlineEditSkipCommitRef.current = true;
        setInvoiceInlineEditField(null);
        setInvoiceInlineEditDraft("");
        setInvoiceInlineEditDefault("");
    };

    const commitInvoiceInlineEdit = () => {
        if (invoiceInlineEditSkipCommitRef.current) {
            invoiceInlineEditSkipCommitRef.current = false;
            return;
        }
        if (!invoiceInlineEditField) {
            return;
        }
        const field = invoiceInlineEditField;
        const trimmed = invoiceInlineEditDraft.trim();
        const nextOverride =
            trimmed === "" || trimmed === invoiceInlineEditDefault
                ? null
                : trimmed;
        const currentOverride =
            field === "workPlace"
                ? invoiceWorkPlaceOverride
                : field === "shipName" || field === "hullNo"
                  ? invoiceHullNoOverride
                  : field === "engineType"
                    ? invoiceEngineTypeOverride
                    : field === "timesheetPoNumber" ||
                        field === "rdTimesheetPoNumber" ||
                        field === "jobDescriptionPoNumber" ||
                        field === "invoicePoNumber"
                      ? invoicePoNumberOverride
                      : field === "invoiceNumber"
                        ? invoiceInvoiceNumberOverride
                        : invoiceWorkPeriodPlaceOverride;
        // blur 중복 호출 방지(Enter → unmount → blur)
        invoiceInlineEditSkipCommitRef.current = true;
        if (field === "shipName" || field === "hullNo") {
            const nextShipName =
                nextOverride === null ? invoiceInlineEditDefault : nextOverride;
            const vesselNeedsWrite = vesselBase !== nextShipName;
            const overrideNeedsClear = invoiceHullNoOverride !== null;
            if (!vesselNeedsWrite && !overrideNeedsClear) {
                setInvoiceInlineEditField(null);
                setInvoiceInlineEditDraft("");
                setInvoiceInlineEditDefault("");
                return;
            }
            pushInvoiceUndoSnapshot();
            if (overrideNeedsClear) {
                setInvoiceHullNoOverride(null);
            }
            if (vesselNeedsWrite) {
                setWorkLogDataList((prev) =>
                    prev.map((data) => ({
                        ...data,
                        workLog: {
                            ...data.workLog,
                            vessel: nextShipName,
                        },
                    }))
                );
            }
            setInvoiceInlineEditField(null);
            setInvoiceInlineEditDraft("");
            setInvoiceInlineEditDefault("");
            return;
        }
        if (currentOverride === nextOverride) {
            setInvoiceInlineEditField(null);
            setInvoiceInlineEditDraft("");
            setInvoiceInlineEditDefault("");
            return;
        }
        pushInvoiceUndoSnapshot();
        if (field === "workPlace") {
            setInvoiceWorkPlaceOverride(nextOverride);
        } else if (field === "engineType") {
            setInvoiceEngineTypeOverride(nextOverride);
        } else if (
            field === "timesheetPoNumber" ||
            field === "rdTimesheetPoNumber" ||
            field === "jobDescriptionPoNumber" ||
            field === "invoicePoNumber"
        ) {
            setInvoicePoNumberOverride(nextOverride);
        } else if (field === "invoiceNumber") {
            setInvoiceInvoiceNumberOverride(nextOverride);
        } else {
            setInvoiceWorkPeriodPlaceOverride(nextOverride);
        }
        setInvoiceInlineEditField(null);
        setInvoiceInlineEditDraft("");
        setInvoiceInlineEditDefault("");
    };

    useEffect(() => {
        if (!invoiceInlineEditField) {
            return;
        }
        const input = invoiceInlineEditInputRef.current;
        if (!input) {
            return;
        }
        input.focus();
        input.select();
    }, [invoiceInlineEditField]);

    const renderInvoiceInlineEditInput = (options?: {
        className?: string;
    }) => (
        <input
            ref={invoiceInlineEditInputRef}
            type="text"
            value={invoiceInlineEditDraft}
            onChange={(e) => setInvoiceInlineEditDraft(e.target.value)}
            onBlur={() => commitInvoiceInlineEdit()}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    commitInvoiceInlineEdit();
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    cancelInvoiceInlineEdit();
                }
            }}
            className={
                options?.className ??
                "min-w-0 flex-1 rounded-md border border-blue-300 bg-white px-2 py-1 text-sm text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20"
            }
            aria-label="인라인 수정"
        />
    );

    const renderEditableInvoiceCard = (
        field: InvoiceInlineEditFieldKey,
        label: string,
        displayValue: string,
        defaultValue: string
    ) => {
        const isEditing = invoiceInlineEditField === field;
        return (
            <div
                className={`group relative rounded-lg border border-gray-200 bg-white p-4 transition-shadow ${
                    isEditing
                        ? "shadow-sm ring-1 ring-blue-200"
                        : "hover:shadow-sm hover:ring-1 hover:ring-blue-200"
                }`}
            >
                {isEditing ? null : (
                    <button
                        type="button"
                        className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                        onClick={() =>
                            startInvoiceInlineEdit(field, displayValue, defaultValue)
                        }
                        aria-label={`${label} 수정`}
                    >
                        <IconEdit className="h-4 w-4" />
                    </button>
                )}
                <div className="mb-2 pr-10 text-xs font-semibold text-gray-700">
                    {label}
                </div>
                {isEditing ? (
                    renderInvoiceInlineEditInput({
                        className:
                            "w-full rounded-md border border-blue-300 bg-white px-2 py-1.5 text-sm text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20",
                    })
                ) : (
                    <div className="text-sm text-gray-900">
                        {displayValue || "—"}
                    </div>
                )}
            </div>
        );
    };

    const renderEditableInvoiceJobInfoRow = (
        field: InvoiceInlineEditFieldKey,
        label: string,
        displayValue: string,
        defaultValue: string
    ) => {
        const isEditing = invoiceInlineEditField === field;
        return (
            <div
                className={`group inline-flex w-max max-w-full flex-wrap items-center gap-x-2 gap-y-1 self-start rounded-md border border-transparent transition-shadow ${
                    isEditing
                        ? "border-gray-200 bg-gray-50 shadow-sm ring-1 ring-blue-200"
                        : "hover:border-gray-200 hover:bg-gray-50 hover:shadow-sm hover:ring-1 hover:ring-blue-200"
                }`}
            >
                <span className="shrink-0 text-sm text-gray-700">{label}</span>
                {isEditing ? (
                    renderInvoiceInlineEditInput({
                        className:
                            "min-w-[12rem] max-w-full flex-1 rounded-md border border-blue-300 bg-white px-2 py-1 text-sm text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20",
                    })
                ) : (
                    <>
                        <span className="min-w-0 max-w-full break-words text-sm text-gray-900">
                            {displayValue || "—"}
                        </span>
                        <button
                            type="button"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                            onClick={() =>
                                startInvoiceInlineEdit(
                                    field,
                                    displayValue,
                                    defaultValue
                                )
                            }
                            aria-label={`${label} 수정`}
                        >
                            <IconEdit className="h-4 w-4" />
                        </button>
                    </>
                )}
            </div>
        );
    };

    const renderEditablePersonnelCard = (
        label: string,
        value: string,
        scopeKey: string,
        scopeTitle: string,
        mode: "engineer" | "mechanic",
        people: string[]
    ) => (
        <div className="group relative rounded-lg border border-gray-200 bg-white p-4 transition-shadow hover:shadow-sm hover:ring-1 hover:ring-blue-200">
            <button
                type="button"
                className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                onClick={() =>
                    openPersonnelEditor(scopeKey, scopeTitle, mode, people)
                }
                aria-label={`${label} 수정`}
            >
                <IconEdit className="h-4 w-4" />
            </button>
            <div className="mb-2 pr-10 text-xs font-semibold text-gray-700">
                {label}
            </div>
            <div className="text-sm text-gray-900">{value}</div>
        </div>
    );

    const getNormalTimesheetSheetLetter = (sectionTitle: string) => {
        const match = sectionTitle.match(/TIMESHEET - ([A-Z])\s*$/);
        return match?.[1] ?? "?";
    };

    /** 타임시트 그리드 총시간 열: 수동·올림 청구를 포함한 표시 합계. */
    const getTimesheetRowTotalHoursForGrid = (row: TimesheetRow) =>
        row.timesheetTotalHoursDisplay ?? row.totalHours;

    /** Split of Hours 합계 행: renderSplitHoursCells와 동일 분기 (올림 청구 표시 분할 반영). */
    const getTimesheetRowChargeBucketForFooter = (
        row: TimesheetRow,
        key: "weekdayNormal" | "weekdayAfter" | "weekendNormal" | "weekendAfter"
    ) => {
        const tc = row.timesheetChargeDisplay;
        const v = tc ? tc[key] : row[key];
        return typeof v === "number" && Number.isFinite(v) ? v : 0;
    };

    const getNormalTimesheetSignature = (row: TimesheetRow) =>
        [
            row.date,
            row.timeFrom,
            row.timeTo,
            getTimesheetRowTotalHoursForGrid(row),
            row.weekdayNormal,
            row.weekdayAfter,
            row.weekendNormal,
            row.weekendAfter,
            row.travelWeekday,
            row.travelWeekend,
            row.travelWeekdayDisplay ?? "",
            row.travelWeekendDisplay ?? "",
        ].join("|");

    const normalTimesheetSectionsByPerson = (() => {
        const personSignatures = new Map<string, string[]>();
        const personFirstIndex = new Map<string, number>();

        timesheetRows.forEach((row, rowIndex) => {
            getRowPersons(row).forEach((person) => {
                if (!personSignatures.has(person)) {
                    personSignatures.set(person, []);
                }

                personSignatures.get(person)!.push(
                    getNormalTimesheetSignature(row)
                );

                if (!personFirstIndex.has(person)) {
                    personFirstIndex.set(person, rowIndex);
                }
            });
        });

        const groupedPersons = new Map<
            string,
            { people: string[]; firstIndex: number }
        >();

        personSignatures.forEach((signatures, person) => {
            const signatureKey = signatures.join("||");

            if (!groupedPersons.has(signatureKey)) {
                groupedPersons.set(signatureKey, {
                    people: [],
                    firstIndex:
                        personFirstIndex.get(person) ?? Number.MAX_SAFE_INTEGER,
                });
            }

            const group = groupedPersons.get(signatureKey)!;
            group.people.push(person);
            group.firstIndex = Math.min(
                group.firstIndex,
                personFirstIndex.get(person) ?? Number.MAX_SAFE_INTEGER
            );
        });

        return Array.from(groupedPersons.values())
            .sort((a, b) => a.firstIndex - b.firstIndex)
            .map((group, index) => {
                const sectionRows = timesheetRows
                    .map((row) => {
                        const matchedPersons = getRowPersons(row).filter((person) =>
                            group.people.includes(person)
                        );

                        if (matchedPersons.length === 0) {
                            return null;
                        }

                        const filteredSourceEntries = row.sourceEntries.filter(
                            (entry) =>
                                (entry.persons ?? []).some((person) =>
                                    matchedPersons.includes(person)
                                )
                        );

                        return {
                            ...row,
                            description: matchedPersons.join(", "),
                            sourceEntries:
                                filteredSourceEntries.length > 0
                                    ? filteredSourceEntries
                                    : row.sourceEntries,
                        };
                    })
                    .filter((row): row is TimesheetRow => Boolean(row))
                    .map((row, rowIndex, rows) => ({
                        ...row,
                        hideDayDate:
                            rowIndex > 0 && rows[rowIndex - 1]?.date === row.date,
                    }));

                return {
                    key: group.people.join("|"),
                    title: `NORMAL TIMESHEET - ${String.fromCharCode(65 + index)}`,
                    people: group.people,
                    rows: sectionRows,
                };
            });
    })();

    const normalTimesheetSectionsByDate = (() => {
        const dates = Array.from(
            new Set(timesheetRows.map((row) => row.date).filter(Boolean))
        ).sort();

        return dates.map((date, index) => {
            const rows = timesheetRows
                .filter((row) => row.date === date)
                .map((row, rowIndex, sameDateRows) => ({
                    ...row,
                    hideDayDate: rowIndex > 0 && sameDateRows[rowIndex - 1]?.date === row.date,
                }));

            return {
                key: `date:${date}`,
                title: `NORMAL TIMESHEET - ${String.fromCharCode(65 + index)}`,
                people: getUniquePersonsFromRows(rows),
                rows,
            };
        });
    })();

    resolveNormalPersonDateScopedMealAdjustmentRef.current = (row: TimesheetRow) => {
        for (const section of normalTimesheetSectionsByPerson) {
            if (!section.rows.some((r) => r.rowId === row.rowId)) {
                continue;
            }
            const sameDateRows = section.rows.filter((r) => r.date === row.date);
            const leader = sameDateRows[0];
            if (!leader || leader.rowId !== row.rowId) {
                return undefined;
            }
            const dateKey = `${section.title}::date::${row.date}`;
            return mealCountAdjustmentsBySectionDate[dateKey];
        }
        return undefined;
    };
    resolveNormalPersonDateScopedLodgingAdjustmentRef.current = (row: TimesheetRow) => {
        for (const section of normalTimesheetSectionsByPerson) {
            if (!section.rows.some((r) => r.rowId === row.rowId)) {
                continue;
            }
            const sameDateRows = section.rows.filter((r) => r.date === row.date);
            const leader = sameDateRows[0];
            if (!leader || leader.rowId !== row.rowId) {
                return undefined;
            }
            const dateKey = `${section.title}::lodging::date::${row.date}`;
            return (
                lodgingCountAdjustmentsBySectionDate[dateKey] ??
                lodgingCountAdjustmentsBySectionDate[
                    `${section.title}::date::${row.date}`
                ]
            );
        }
        return undefined;
    };

    const allTimesheetPeople = getUniquePersonsFromRows(timesheetRows);
    const allTimesheetPeopleKey = allTimesheetPeople.join("|");
    const allInvoicePeople = getUniquePersonsFromWorkLogs(workLogDataList);
    const allInvoicePeopleKey = allInvoicePeople.join("|");
    const jobDescriptionPersonnel = getPersonnelDisplayData(
        "JOB_DESCRIPTION",
        allTimesheetPeople
    );
    const DAILY_ALLOWANCE_MEAL_UNIT_PRICE_EUR = 9;
    /** 인보이스 Daily Allowance — R&D 타임시트 Total 행 Meals 합과 동일 */
    const invoiceMealsTotal = getSectionMealsTotal(
        "R&D TIMESHEET",
        undefined,
        timesheetRows
    );
    const dailyAllowanceSkilledCount =
        jobDescriptionPersonnel.engineerPeople.length;
    const dailyAllowanceFitterCount =
        jobDescriptionPersonnel.mechanicPeople.length;
    const dailyAllowanceSkilledLabel =
        dailyAllowanceSkilledCount === 1 ? "Skilled fitter" : "Skilled fitters";
    const dailyAllowanceFitterLabel =
        dailyAllowanceFitterCount === 1 ? "fitter" : "fitters";
    const invoiceDailyAllowanceDescription = `: ${dailyAllowanceSkilledCount} ${dailyAllowanceSkilledLabel} and ${dailyAllowanceFitterCount} ${dailyAllowanceFitterLabel}`;
    const invoiceDailyAllowanceLineTotal =
        invoiceMealsTotal * DAILY_ALLOWANCE_MEAL_UNIT_PRICE_EUR;
    const formatEurWithCommas = (value: number) =>
        Math.round(value).toLocaleString("en-US");
    const resolveRequiredSkilledFittersForSectionTitle = (
        sectionTitle: string
    ) => {
        if (sectionTitle === "ALL DATE GROUP DETAIL") {
            return jobDescriptionPersonnel.engineerPeople;
        }

        const normalSection = [
            ...normalTimesheetSectionsByPerson,
            ...normalTimesheetSectionsByDate,
        ].find((section) => section.title === sectionTitle);

        if (normalSection) {
            return getPersonnelDisplayData(
                normalSection.key,
                normalSection.people
            ).engineerPeople;
        }

        return jobDescriptionPersonnel.engineerPeople;
    };
    const getPersonVesselHistoryNeighbors = (
        person: string,
        targetDate: string
    ) => {
        const history = personVesselHistoryByPerson[person] ?? [];
        const currentIndex = history.findIndex((item) => item.date === targetDate);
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

        return {
            previous:
                previousIndex >= 0 && previousIndex < history.length
                    ? history[previousIndex]
                    : null,
            current:
                currentIndex >= 0 && currentIndex < history.length
                    ? history[currentIndex]
                    : null,
            next:
                nextIndex >= 0 && nextIndex < history.length
                    ? history[nextIndex]
                    : null,
        };
    };
    const getTravelBadgeTargetForPerson = (
        entry: TimesheetSourceEntryData,
        person: string
    ): TravelChargeOverrideTarget | null => {
        if (entry.descType !== "이동" || !(entry.persons ?? []).includes(person)) {
            return null;
        }

        const override = getTravelChargeOverride(entry.id, person);
        if (override?.target === "lodging" || override?.target === "home") {
            return override.target;
        }

        return resolveMoveEndpointBadge(entry.moveFrom, entry.moveTo)?.target ?? null;
    };

    const getTravelBadgeLabelForPerson = (
        entry: TimesheetSourceEntryData,
        person: string
    ) => {
        if (entry.descType !== "이동" || !(entry.persons ?? []).includes(person)) {
            return "";
        }

        const placeBadge = resolveMoveEndpointBadge(entry.moveFrom, entry.moveTo);
        if (!placeBadge) {
            return "";
        }

        const target = getTravelBadgeTargetForPerson(entry, person);
        if (!target) {
            return "";
        }

        if (placeBadge.direction === "departure") {
            return target === "home" ? "자택→" : "숙소→";
        }

        return target === "home" ? "→자택" : "→숙소";
    };

    /**
     * 인보이스 코멘트용: 실제 숙소 출발 여부.
     * 청구/배지용 `숙소→`(자택+continued 1h 등)와 구분한다.
     */
    const isSemanticLodgingDepartureForComment = (
        entry: TimesheetSourceEntryData,
        person: string
    ): boolean => {
        if (entry.descType !== "이동" || !(entry.persons ?? []).includes(person)) {
            return false;
        }

        const override = getTravelChargeOverride(entry.id, person);
        if (override?.target === "home") {
            return false;
        }

        const origin = normalizeLocationName(getInitialOrigin(entry));
        const details = (entry.details ?? "").trim();

        if (origin === "자택" || entry.moveFrom === "자택") {
            return false;
        }

        if (override?.target === "lodging") {
            return origin === "숙소" || entry.moveFrom === "숙소";
        }

        return (
            origin === "숙소" ||
            entry.moveFrom === "숙소" ||
            details.startsWith("숙소→")
        );
    };

    /** 인보이스 코멘트용: 실제 숙소 도착(→숙소) 여부 */
    const isSemanticLodgingArrivalForComment = (
        entry: TimesheetSourceEntryData,
        person: string
    ): boolean => {
        if (entry.descType !== "이동" || !(entry.persons ?? []).includes(person)) {
            return false;
        }

        const override = getTravelChargeOverride(entry.id, person);
        if (override?.target === "home") {
            return false;
        }

        const destination = normalizeLocationName(
            getFinalDestination({
                ...entry,
                sourceEntryIds: [entry.id],
            } as InvoiceTimesheetEntry)
        );
        const details = (entry.details ?? "").trim();

        if (destination === "자택" || entry.moveTo === "자택") {
            return false;
        }

        if (override?.target === "lodging") {
            return destination === "숙소" || entry.moveTo === "숙소";
        }

        return (
            destination === "숙소" ||
            entry.moveTo === "숙소" ||
            details.includes("→숙소")
        );
    };

    /**
     * 해당 meal 그룹·표시 일자(row.date)의 숙박 인원 수.
     * 다음 날 이동 배지 `숙소→`(숙소 출발)가 있는 인원을 전날 숙박으로 집계한다.
     * 예: 5/2에 숙소→ 4명 → 5/1 숙박 칸에 4.
     */
    const countLodgingArrivalPersonsForMealGroup = (
        _sectionTitle: string,
        _sectionKey: string | undefined,
        allRows: TimesheetRow[],
        row: TimesheetRow
    ): number => {
        const departureLodgingDateKey = shiftDateByDays(row.date, 1);
        const entryById = new Map<number, TimesheetSourceEntryData>();
        const dateGroupPersons = new Set(
            getUniquePersonsFromRows(
                allRows.filter((candidate) => candidate.date === row.date)
            )
        );

        // 타임시트 행만 보면 누락될 수 있어 원본 workLogDataList의 해당 날짜(다음날) 전체 이동을 본다.
        for (const data of workLogDataList) {
            for (const entry of data.entries) {
                if (entry.dateFrom !== departureLodgingDateKey) {
                    continue;
                }
                if (
                    !(entry.persons ?? []).some((person) =>
                        dateGroupPersons.has(person)
                    )
                ) {
                    continue;
                }
                entryById.set(
                    entry.id,
                    mapWorkLogEntryToTimesheetSource(
                        entry,
                        data.workLog.id,
                        data.workLog.location
                    )
                );
            }
        }

        // 로컬 복제/임시 행처럼 아직 workLogDataList에 없는 엔트리도 함께 고려한다.
        for (const timesheetRow of allRows) {
            for (const sourceEntry of timesheetRow.sourceEntries) {
                if (
                    sourceEntry.dateFrom === departureLodgingDateKey &&
                    !entryById.has(sourceEntry.id)
                ) {
                    entryById.set(sourceEntry.id, sourceEntry);
                }
            }
        }

        const counted = new Set<string>();
        for (const sourceEntry of entryById.values()) {
            if (sourceEntry.descType !== "이동") {
                continue;
            }
            for (const person of sourceEntry.persons ?? []) {
                if (counted.has(person) || !dateGroupPersons.has(person)) {
                    continue;
                }
                if (
                    getTravelBadgeLabelForPerson(sourceEntry, person) === "숙소→"
                ) {
                    counted.add(person);
                }
            }
        }
        return counted.size;
    };

    const getSectionLodgingArrivalTotal = (
        sectionTitle: string,
        sectionKey: string | undefined,
        rows: TimesheetRow[]
    ) =>
        rows
            .reduce((dateLeadRows, row) => {
                const key = getLodgingGroupKey(sectionTitle, row);
                if (
                    dateLeadRows.some(
                        (candidate) =>
                            getLodgingGroupKey(sectionTitle, candidate) === key
                    )
                ) {
                    return dateLeadRows;
                }
                return [...dateLeadRows, row];
            }, [] as TimesheetRow[])
            .reduce(
                (sum, row) =>
                    sum +
                    getSectionLodgingGroupData(
                        sectionTitle,
                        sectionKey,
                        rows,
                        row
                    ).lodgingCount,
                0
            );

    const getManualRoundedOneTimeJobInvoiceComments = (
        section: NormalTimesheetSection
    ): string[] => {
        const formatCommentTime = (value: string): string => {
            const match =
                /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?$/.exec(
                    value.trim()
                );
            if (!match) {
                return value;
            }
            return `${match[1].padStart(2, "0")}:${match[2] ?? "00"}`;
        };
        const entryById = new Map<number, TimesheetSourceEntryData>();
        for (const row of section.rows) {
            for (const entry of row.sourceEntries) {
                if (!entryById.has(entry.id)) {
                    entryById.set(entry.id, entry);
                }
            }
        }
        const lines: string[] = [];
        for (const entry of entryById.values()) {
            if (entry.descType !== "작업") {
                continue;
            }
            const manual = entryManualBillableHours[entry.id];
            if (!isManualRoundedBillableFourOrEight(manual)) {
                continue;
            }
            // 올림 청구는 연속 작업 묶음 전체를 대체하므로 원래 시간도 묶음 합으로 적는다.
            const autoHours =
                sumConsecutiveWorkClusterAutoBillableHours(
                    [...entryById.values()] as WorkEntryClusterable[],
                    entry.id
                ) ?? getWorkEntryAutoBillableTotalHours(entry);
            if (autoHours === null || autoHours <= 0) {
                continue;
            }
            const invoicedH = Math.round(manual * 10) / 10;
            const originalH = Math.round(autoHours * 10) / 10;
            if (invoicedH === originalH) {
                continue;
            }
            const applyYmd = getRoundedBillableApplyYmd(
                entry.dateFrom,
                entry.dateTo,
                (ymd) => isWeekend(ymd) || holidayDateSet.has(ymd)
            );
            const invoicedRow = section.rows.find(
                (row) =>
                    row.date === applyYmd &&
                    row.sourceEntries.some(
                        (sourceEntry) => sourceEntry.id === entry.id
                    )
            );
            /**
             * 청구 구간: 타임시트에 보이는 Time from/to
             * (청구창 + Meals 있을 때 +1h 보정 포함).
             */
            const mealSectionKey =
                section.title === "R&D TIMESHEET" ? undefined : section.key;
            const displayTimes = invoicedRow
                ? getTimesheetRowDisplayTimeRange(
                      section.title,
                      mealSectionKey,
                      section.rows,
                      invoicedRow
                  )
                : null;
            const invoicedTimeFrom = formatCommentTime(
                displayTimes?.timeFrom ??
                    invoicedRow?.timeFrom ??
                    entry.timeFrom
            );
            const invoicedTimeTo = formatCommentTime(
                displayTimes?.timeTo ?? invoicedRow?.timeTo ?? entry.timeTo
            );
            /**
             * instead of 구간: 올림청구 전 타임시트에 보이던 시계 구간.
             * baseTime(08–09)에 Meals +1 보정을 원래 청구시간(1h) 기준으로 적용하면
             * 화면에 보이던 08–10과 같아진다.
             */
            const baseFrom =
                invoicedRow?.baseTimeFrom ?? entry.timeFrom;
            const baseTo = invoicedRow?.baseTimeTo ?? entry.timeTo;
            const mealsCount = invoicedRow
                ? getDisplayedRowTotalMeals(
                      section.title,
                      mealSectionKey,
                      section.rows,
                      invoicedRow
                  )
                : 0;
            /** 올림청구 전 행 총시간 = 현재 행 총시간 − 올림 작업 + 원래 작업 (이동 등 유지) */
            const originalRowTotalHours = invoicedRow
                ? Math.round(
                      (getTimesheetRowTotalHoursForGrid(invoicedRow) -
                          invoicedH +
                          originalH) *
                          10
                  ) / 10
                : originalH;
            const originalDisplayTimes = applyMealsClockBumpToTimeRange(
                baseFrom,
                baseTo,
                originalRowTotalHours,
                mealsCount
            );
            const originalTimeFrom = formatCommentTime(
                originalDisplayTimes.timeFrom
            );
            const originalTimeTo = formatCommentTime(
                originalDisplayTimes.timeTo
            );
            const commentDate = formatDate(applyYmd ?? entry.dateFrom);
            lines.push(
                `${invoicedH} hours will be invoiced instead of ${originalH} hours (${invoicedTimeFrom}-${invoicedTimeTo} instead of ${originalTimeFrom}-${originalTimeTo}) according to Note3. and service tariff on ${commentDate}.`
            );
        }
        return lines;
    };

    const getNoLunchBreakInvoiceComments = (
        section: NormalTimesheetSection
    ): string[] => {
        const formatCommentTime = (value: string): string => {
            const match =
                /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?$/.exec(
                    value.trim()
                );
            if (!match) {
                return value;
            }
            return `${match[1].padStart(2, "0")}:${match[2] ?? "00"}`;
        };
        const entryById = new Map<number, TimesheetSourceEntryData>();
        for (const row of section.rows) {
            for (const entry of row.sourceEntries) {
                entryById.set(entry.id, entry);
            }
        }

        const lines: string[] = [];
        for (const entry of entryById.values()) {
            const noLunchSourceText = `${entry.details ?? ""}\n${entry.note ?? ""}`;
            const hasNoLunchMarker =
                entry.lunchWorked === true ||
                noLunchSourceText.includes(
                    "점심 안 먹고 작업진행(12:00~13:00)"
                ) ||
                noLunchSourceText.includes(
                    "점심 안먹고 작업진행(12:00~13:00)"
                );
            if (
                entry.descType !== "작업" ||
                !hasNoLunchMarker
            ) {
                continue;
            }

            const workStart = toDateSafe(entry.dateFrom, entry.timeFrom);
            const workEnd = toDateSafe(entry.dateTo, entry.timeTo);
            const normalStart = toDateSafe(entry.dateFrom, "08:00");
            const normalEnd = toDateSafe(entry.dateFrom, "17:00");
            const normalMinutes = Math.max(
                0,
                Math.min(workEnd.getTime(), normalEnd.getTime()) -
                    Math.max(workStart.getTime(), normalStart.getTime())
            );
            const normalHours =
                Math.round((normalMinutes / 3_600_000) * 10) / 10;
            if (normalHours <= 0) {
                continue;
            }

            lines.push(
                `As Fitters worked continuously from ${formatCommentTime(entry.timeFrom)} to ${formatCommentTime(entry.timeTo)} without a lunch break on ${formatDate(entry.dateFrom)}, ${normalHours} hours are charged as Normal Working Hours.`
            );
        }
        return lines;
    };

    /** 토·일 제외, 실제 작업·이동이 있는 평일 공휴일만 코멘트 생성 */
    const getNationalHolidayInvoiceComments = (
        section: NormalTimesheetSection
    ): string[] => {
        // 활동 첫날~마지막날을 통째로 펼치지 않는다.
        // 타임시트에 행이 있는 날짜만 대상으로 한다(작업·이동 없는 공휴일 제외).
        const datesWithActivity = new Set(
            section.rows.map((row) => row.date).filter(Boolean)
        );
        if (datesWithActivity.size === 0) {
            return [];
        }

        return Array.from(datesWithActivity)
            .sort()
            .filter((date) => {
                if (isWeekend(date)) return false;
                // 사이드패널 빨간날(평일 공휴일)과 동일
                if (holidayDateSet.has(date)) return true;
                // 평일인데 주말 요금으로 청구된 날(공휴일 취급)
                return section.rows.some((row) => {
                    if (row.date !== date) return false;
                    const tc = row.timesheetChargeDisplay;
                    const weekendNormal =
                        tc?.weekendNormal ?? row.weekendNormal ?? 0;
                    const weekendAfter =
                        tc?.weekendAfter ?? row.weekendAfter ?? 0;
                    const travelWeekend = row.travelWeekend ?? 0;
                    return (
                        weekendNormal > 0 ||
                        weekendAfter > 0 ||
                        travelWeekend > 0
                    );
                });
            })
            .map(
                (date) =>
                    `${formatDate(date)} is National Holiday in Korea.`
            );
    };

    /**
     * Travel Hours 표시 `이동+대기`(예: 5+4)에서 대기 시간을 읽어 코멘트 생성.
     * 예: `4hours waiting hours occurred on 14.Aug.`
     */
    const getWaitingHoursInvoiceComments = (
        section: NormalTimesheetSection
    ): string[] => {
        const parseWaitingFromTravelDisplay = (
            display?: string
        ): number => {
            if (!display) return 0;
            const match = /^(\d+(?:\.\d+)?)\+(\d+(?:\.\d+)?)$/.exec(
                display.trim()
            );
            if (!match) return 0;
            const waiting = Number(match[2]);
            return Number.isFinite(waiting) && waiting > 0 ? waiting : 0;
        };

        const formatWaitingHoursValue = (value: number): string => {
            const rounded = Math.round(value * 10) / 10;
            return Number.isInteger(rounded)
                ? String(rounded)
                : String(rounded);
        };

        const waitingByDate = new Map<string, number>();
        for (const row of section.rows) {
            if (!row.date) continue;
            const waiting =
                parseWaitingFromTravelDisplay(row.travelWeekdayDisplay) +
                parseWaitingFromTravelDisplay(row.travelWeekendDisplay);
            if (waiting <= 0) continue;
            waitingByDate.set(
                row.date,
                Math.round(
                    ((waitingByDate.get(row.date) ?? 0) + waiting) * 10
                ) / 10
            );
        }

        return Array.from(waitingByDate.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(
                ([date, hours]) =>
                    `${formatWaitingHoursValue(hours)} hours waiting hours occurred on ${formatDate(date)}.`
            );
    };

    const getNormalTimesheetComments = (
        section: NormalTimesheetSection
    ): string[] => {
        const oneTimeJobComments = getManualRoundedOneTimeJobInvoiceComments(section);
        const noLunchBreakComments = getNoLunchBreakInvoiceComments(section);
        const nationalHolidayComments =
            getNationalHolidayInvoiceComments(section);
        const waitingHoursComments = getWaitingHoursInvoiceComments(section);
        const orderCommentsByDate = (items: string[]): string[] => {
            const dateLabels = Array.from(
                new Set(section.rows.map((row) => row.date).filter(Boolean))
            )
                .sort()
                .map(formatDate);
            const uniqueItems = Array.from(new Set(items));
            const getDateOrder = (comment: string) => {
                const index = dateLabels.findIndex((label) =>
                    comment.includes(label)
                );
                return index < 0 ? Number.MAX_SAFE_INTEGER : index;
            };
            return uniqueItems
                .map((comment, index) => ({
                    comment,
                    index,
                    dateOrder: getDateOrder(comment),
                }))
                .sort(
                    (a, b) =>
                        a.dateOrder - b.dateOrder || a.index - b.index
                )
                .map(({ comment }) => comment);
        };

        const currentVessel = shipNameDisplay.trim();
        const tripLocation = workLogDataList[0]?.workLog.location ?? null;
        const tripCity =
            resolvePlaceToCity("숙소", tripLocation) ||
            resolvePlaceToCity(getPrimaryLocation(tripLocation), tripLocation);

        if (!currentVessel || !tripCity) {
            return orderCommentsByDate([
                ...nationalHolidayComments,
                ...waitingHoursComments,
                ...noLunchBreakComments,
                ...oneTimeJobComments,
            ]);
        }

        const dates = Array.from(
            new Set(section.rows.map((row) => row.date).filter(Boolean))
        ).sort();
        const comments: string[] = [];

        const sortEntriesChronologically = (
            entries: TimesheetSourceEntryData[]
        ): TimesheetSourceEntryData[] =>
            [...entries].sort((a, b) => {
                const aStart = new Date(
                    `${a.dateFrom}T${a.timeFrom ?? "00:00"}`
                ).getTime();
                const bStart = new Date(
                    `${b.dateFrom}T${b.timeFrom ?? "00:00"}`
                ).getTime();
                if (aStart !== bStart) {
                    return aStart - bStart;
                }

                const aEnd = new Date(
                    `${a.dateTo}T${a.timeTo ?? "00:00"}`
                ).getTime();
                const bEnd = new Date(
                    `${b.dateTo}T${b.timeTo ?? "00:00"}`
                ).getTime();
                return aEnd - bEnd;
            });

        const entriesForSectionDate = (d: string): TimesheetSourceEntryData[] =>
            sortEntriesChronologically(
                Array.from(
                    new Map(
                        section.rows
                            .filter((row) => row.date === d)
                            .flatMap((row) => row.sourceEntries)
                            .map((entry) => [entry.id, entry] as const)
                    ).values()
                )
            );

        /** 타임시트 그리드와 동일하게 종료 시각이 24시(자정 넘김)인 작업 세그먼트 */
        const entryEndsAtCalendarMidnight = (
            entry: TimesheetSourceEntryData
        ): boolean => {
            if (entry.descType !== "작업") {
                return false;
            }
            const t = (entry.timeTo ?? "").trim();
            const hourPart = t.includes(":") ? (t.split(":")[0] ?? "") : t;
            if (hourPart === "24") {
                return true;
            }
            if (
                entry.dateFrom &&
                entry.dateTo === shiftDateByDays(entry.dateFrom, 1)
            ) {
                return hourPart === "00" || hourPart === "0";
            }
            return false;
        };

        const entryStartsAtCalendarMidnight = (
            entry: TimesheetSourceEntryData,
            expectedDateFrom: string
        ): boolean => {
            if (entry.descType !== "작업") {
                return false;
            }
            if (entry.dateFrom !== expectedDateFrom) {
                return false;
            }
            const t = (entry.timeFrom ?? "").trim();
            const hourPart = t.includes(":") ? (t.split(":")[0] ?? "") : t;
            return hourPart === "00" || hourPart === "0";
        };

        /** 전날 마지막 작업이 자정까지 이어지고 다음날 00:00 작업이 같은 이어짐이면 당일에는 ‘작업 후 이동 없음’ 코멘트를 내지 않음 */
        const workContinuesNextCalendarDay = (
            date: string,
            person: string,
            lastWorkEntry: TimesheetSourceEntryData
        ): boolean => {
            const nextDate = shiftDateByDays(date, 1);
            const nextWorks = entriesForSectionDate(nextDate).filter(
                (e) =>
                    e.descType === "작업" &&
                    (e.persons ?? []).includes(person)
            );
            const firstNext = nextWorks[0];
            if (!firstNext) {
                return false;
            }
            if (
                lastWorkEntry.splitGroupId &&
                firstNext.splitGroupId &&
                lastWorkEntry.splitGroupId === firstNext.splitGroupId
            ) {
                return true;
            }
            return (
                entryEndsAtCalendarMidnight(lastWorkEntry) &&
                entryStartsAtCalendarMidnight(firstNext, nextDate)
            );
        };

        /** 전날에 자정까지 작업 후 당일 00:00부터 같은 연속 작업이면 ‘작업 전 이동 없음’ 코멘트 생략 */
        const workContinuesFromPreviousCalendarDay = (
            date: string,
            person: string,
            firstWorkEntry: TimesheetSourceEntryData
        ): boolean => {
            const prevDate = shiftDateByDays(date, -1);
            const prevWorks = entriesForSectionDate(prevDate).filter(
                (e) =>
                    e.descType === "작업" &&
                    (e.persons ?? []).includes(person)
            );
            const lastPrev = prevWorks[prevWorks.length - 1];
            if (!lastPrev) {
                return false;
            }
            if (
                firstWorkEntry.splitGroupId &&
                lastPrev.splitGroupId &&
                firstWorkEntry.splitGroupId === lastPrev.splitGroupId
            ) {
                return true;
            }
            return (
                entryEndsAtCalendarMidnight(lastPrev) &&
                entryStartsAtCalendarMidnight(firstWorkEntry, date)
            );
        };

        dates.forEach((date) => {
            const dayEntries = entriesForSectionDate(date);

            const previousDayVessels = new Set<string>();
            const nextDayVessels = new Set<string>();
            const sameDayOtherVesselsBeforeWork = new Set<string>();
            const sameDayOtherVesselsAfterWork = new Set<string>();

            section.people.forEach((person) => {
                const personEntries = dayEntries.filter((entry) =>
                    (entry.persons ?? []).includes(person)
                );
                if (personEntries.length === 0) {
                    return;
                }

                const { previous, current, next } =
                    getPersonVesselHistoryNeighbors(person, date);

                const firstEntry = personEntries[0];
                if (
                    firstEntry?.descType === "이동" &&
                    isSemanticLodgingDepartureForComment(firstEntry, person)
                ) {
                    const previousVesselsForPerson = (previous?.vessels ?? []).filter(
                        (vessel) => vessel && vessel !== currentVessel
                    );
                    if (
                        previousVesselsForPerson.length > 0 &&
                        !(previous?.vessels ?? []).includes(currentVessel)
                    ) {
                        previousVesselsForPerson.forEach((vessel) =>
                            previousDayVessels.add(vessel)
                        );
                    }
                }

                const lastEntry = personEntries[personEntries.length - 1];
                if (
                    lastEntry?.descType === "이동" &&
                    isSemanticLodgingArrivalForComment(lastEntry, person)
                ) {
                    const nextVesselsForPerson = (next?.vessels ?? []).filter(
                        (vessel) => vessel && vessel !== currentVessel
                    );
                    if (
                        nextVesselsForPerson.length > 0 &&
                        !(next?.vessels ?? []).includes(currentVessel)
                    ) {
                        nextVesselsForPerson.forEach((vessel) =>
                            nextDayVessels.add(vessel)
                        );
                    }
                }

                const firstWorkIndex = personEntries.findIndex(
                    (entry) => entry.descType === "작업"
                );
                const reversedLastWorkIndex = [...personEntries]
                    .reverse()
                    .findIndex((entry) => entry.descType === "작업");
                if (firstWorkIndex < 0 || reversedLastWorkIndex < 0) {
                    return;
                }

                const lastWorkIndex =
                    personEntries.length - 1 - reversedLastWorkIndex;
                const hasTravelBeforeWork = personEntries
                    .slice(0, firstWorkIndex)
                    .some((entry) => entry.descType === "이동");
                const hasTravelAfterWork = personEntries
                    .slice(lastWorkIndex + 1)
                    .some((entry) => entry.descType === "이동");
                const currentOtherVessels = (current?.vessels ?? []).filter(
                    (vessel) => vessel && vessel !== currentVessel
                );

                if (
                    currentOtherVessels.length > 0 &&
                    !hasTravelBeforeWork &&
                    !workContinuesFromPreviousCalendarDay(
                        date,
                        person,
                        personEntries[firstWorkIndex]
                    )
                ) {
                    currentOtherVessels.forEach((vessel) =>
                        sameDayOtherVesselsBeforeWork.add(vessel)
                    );
                }

                if (
                    currentOtherVessels.length > 0 &&
                    !hasTravelAfterWork &&
                    !workContinuesNextCalendarDay(
                        date,
                        person,
                        personEntries[lastWorkIndex]
                    )
                ) {
                    currentOtherVessels.forEach((vessel) =>
                        sameDayOtherVesselsAfterWork.add(vessel)
                    );
                }
            });

            const dateLabel = formatDate(date);
            if (previousDayVessels.size > 0) {
                comments.push(
                    `Fitters started a day in ${tripCity}, because they had a work on ${Array.from(previousDayVessels).join(", ")} previously. (${dateLabel})`
                );
            }
            if (nextDayVessels.size > 0) {
                comments.push(
                    `Fitters stayed in ${tripCity} after the work, because they have a work on ${Array.from(nextDayVessels).join(", ")} a day after. (${dateLabel})`
                );
            }
            if (sameDayOtherVesselsAfterWork.size > 0) {
                comments.push(
                    `Travel time did not occur after the work because they continued to work on ${Array.from(sameDayOtherVesselsAfterWork).join(", ")}. (${dateLabel})`
                );
            }
            if (sameDayOtherVesselsBeforeWork.size > 0) {
                comments.push(
                    `Travel time did not occur before the work because they had work on ${Array.from(sameDayOtherVesselsBeforeWork).join(", ")} previously. (${dateLabel})`
                );
            }
        });

        return orderCommentsByDate([
            ...comments,
            ...nationalHolidayComments,
            ...waitingHoursComments,
            ...noLunchBreakComments,
            ...oneTimeJobComments,
        ]);
    };

    const getTimesheetSectionCommentKey = (
        section: Pick<NormalTimesheetSection, "title" | "key">
    ) =>
        section.title === "R&D TIMESHEET"
            ? "R&D TIMESHEET"
            : `${section.title}::${section.key}`;

    /** R&D ↔ NORMAL 코멘트 오버라이드 연동용 섹션 키 목록 */
    const getLinkedTimesheetCommentSectionKeys = (
        primarySectionKey: string,
        overrideMap: Record<string, TimesheetCommentOverrideState> = timesheetCommentOverridesBySectionKey
    ): string[] => {
        const keys = new Set<string>([primarySectionKey, "R&D TIMESHEET"]);
        for (const section of normalTimesheetSectionsByPerson) {
            keys.add(getTimesheetSectionCommentKey(section));
        }
        for (const section of normalTimesheetSectionsByDate) {
            keys.add(getTimesheetSectionCommentKey(section));
        }
        for (const key of Object.keys(overrideMap)) {
            keys.add(key);
        }
        return Array.from(keys);
    };

    const mergeTimesheetCommentOverrideStates = (
        states: TimesheetCommentOverrideState[]
    ): TimesheetCommentOverrideState => {
        const hiddenAutoComments = new Set<string>();
        const addedComments = new Set<string>();
        const trashedById = new Map<
            string,
            { comment: string; isManual: boolean }
        >();
        const autoCommentEdits: Record<string, string> = {};

        for (const state of states) {
            for (const comment of state.hiddenAutoComments) {
                hiddenAutoComments.add(comment);
            }
            for (const comment of state.addedComments) {
                addedComments.add(comment);
            }
            for (const item of state.trashedComments) {
                trashedById.set(`${item.isManual ? "1" : "0"}\0${item.comment}`, {
                    ...item,
                });
            }
            Object.assign(autoCommentEdits, state.autoCommentEdits);
        }

        return {
            hiddenAutoComments: Array.from(hiddenAutoComments),
            addedComments: Array.from(addedComments),
            trashedComments: Array.from(trashedById.values()),
            autoCommentEdits,
        };
    };

    const getMergedTimesheetCommentOverrideState = (
        primarySectionKey?: string,
        overrideMap: Record<
            string,
            TimesheetCommentOverrideState
        > = timesheetCommentOverridesBySectionKey
    ): TimesheetCommentOverrideState => {
        const linked = getLinkedTimesheetCommentSectionKeys(
            primarySectionKey ?? "R&D TIMESHEET",
            overrideMap
        );
        return mergeTimesheetCommentOverrideStates(
            linked.map((key) => cloneTimesheetCommentOverrideState(overrideMap[key]))
        );
    };

    const resolveTimesheetSectionCommentItems = (
        section: NormalTimesheetSection,
        autoComments: string[]
    ): ResolvedTimesheetCommentItem[] => {
        const key = getTimesheetSectionCommentKey(section);
        // R&D / NORMAL 어디서 지워도 동일하게 보이도록 전체 오버라이드를 합친다.
        const override = getMergedTimesheetCommentOverrideState(key);
        const hidden = new Set(override.hiddenAutoComments);
        const autoItems: ResolvedTimesheetCommentItem[] = autoComments
            .filter((comment) => !hidden.has(comment))
            .map((comment) => ({
                text: override.autoCommentEdits[comment] ?? comment,
                isManual: false,
                sourceKey: comment,
            }));
        const manualItems: ResolvedTimesheetCommentItem[] =
            override.addedComments.map((comment) => ({
                text: comment,
                isManual: true,
                sourceKey: comment,
            }));

        const dateLabels = Array.from(
            new Set(section.rows.map((row) => row.date).filter(Boolean))
        )
            .sort()
            .map(formatDate);
        const commentDateLabelRe =
            /\b(\d{2}\.(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))\b/g;
        const getDateOrder = (text: string) => {
            let best = Number.MAX_SAFE_INTEGER;
            for (const match of text.matchAll(commentDateLabelRe)) {
                const index = dateLabels.indexOf(match[1] ?? "");
                if (index >= 0 && index < best) {
                    best = index;
                }
            }
            return best;
        };

        return [...autoItems, ...manualItems]
            .map((item, index) => ({
                item,
                index,
                dateOrder: getDateOrder(item.text),
            }))
            .sort(
                (a, b) => a.dateOrder - b.dateOrder || a.index - b.index
            )
            .map(({ item }) => item);
    };

    const resolveTimesheetSectionComments = (
        section: NormalTimesheetSection,
        autoComments: string[]
    ): string[] =>
        resolveTimesheetSectionCommentItems(section, autoComments).map(
            (item, index) => `${index + 1}. ${item.text}`
        );

    const deleteTimesheetSectionComment = (
        sectionKey: string,
        comment: string,
        isManual: boolean
    ) => {
        const current = getMergedTimesheetCommentOverrideState(sectionKey);
        if (isManual) {
            if (!current.addedComments.includes(comment)) {
                return;
            }
        } else if (current.hiddenAutoComments.includes(comment)) {
            return;
        }

        pushTimesheetCommentUndoSnapshot(sectionKey);
        setTimesheetCommentOverridesBySectionKey((previous) => {
            const linked = getLinkedTimesheetCommentSectionKeys(
                sectionKey,
                previous
            );
            const merged = getMergedTimesheetCommentOverrideState(
                sectionKey,
                previous
            );
            const alreadyTrashed = merged.trashedComments.some(
                (item) => item.comment === comment && item.isManual === isManual
            );
            const trashedComments = alreadyTrashed
                ? merged.trashedComments
                : [...merged.trashedComments, { comment, isManual }];
            const autoCommentEdits = { ...merged.autoCommentEdits };
            if (!isManual) {
                delete autoCommentEdits[comment];
            }
            const nextState: TimesheetCommentOverrideState = isManual
                ? {
                      ...merged,
                      addedComments: merged.addedComments.filter(
                          (c) => c !== comment
                      ),
                      trashedComments,
                      autoCommentEdits,
                  }
                : {
                      ...merged,
                      hiddenAutoComments: [
                          ...merged.hiddenAutoComments,
                          comment,
                      ],
                      trashedComments,
                      autoCommentEdits,
                  };
            const result = { ...previous };
            if (isTimesheetCommentOverrideEmpty(nextState)) {
                for (const key of linked) {
                    delete result[key];
                }
                return result;
            }
            for (const key of linked) {
                result[key] = cloneTimesheetCommentOverrideState(nextState);
            }
            return result;
        });
    };

    const editTimesheetSectionComment = (
        sectionKey: string,
        sourceKey: string,
        isManual: boolean,
        nextText: string
    ) => {
        const trimmed = nextText.trim();
        if (!trimmed) {
            return;
        }
        const current = getMergedTimesheetCommentOverrideState(sectionKey);
        if (isManual) {
            if (!current.addedComments.includes(sourceKey)) {
                return;
            }
            if (trimmed === sourceKey) {
                return;
            }
            if (
                current.addedComments.some(
                    (c) => c === trimmed && c !== sourceKey
                )
            ) {
                return;
            }
        } else {
            const currentDisplay =
                current.autoCommentEdits[sourceKey] ?? sourceKey;
            if (trimmed === currentDisplay) {
                return;
            }
        }

        pushTimesheetCommentUndoSnapshot(sectionKey);
        setTimesheetCommentOverridesBySectionKey((previous) => {
            const linked = getLinkedTimesheetCommentSectionKeys(
                sectionKey,
                previous
            );
            const merged = getMergedTimesheetCommentOverrideState(
                sectionKey,
                previous
            );
            let nextState: TimesheetCommentOverrideState;
            if (isManual) {
                nextState = {
                    ...merged,
                    addedComments: merged.addedComments.map((c) =>
                        c === sourceKey ? trimmed : c
                    ),
                };
            } else if (trimmed === sourceKey) {
                const autoCommentEdits = { ...merged.autoCommentEdits };
                delete autoCommentEdits[sourceKey];
                nextState = { ...merged, autoCommentEdits };
            } else {
                nextState = {
                    ...merged,
                    autoCommentEdits: {
                        ...merged.autoCommentEdits,
                        [sourceKey]: trimmed,
                    },
                };
            }
            const result = { ...previous };
            if (isTimesheetCommentOverrideEmpty(nextState)) {
                for (const key of linked) {
                    delete result[key];
                }
                return result;
            }
            for (const key of linked) {
                result[key] = cloneTimesheetCommentOverrideState(nextState);
            }
            return result;
        });
    };

    const addTimesheetSectionComment = (sectionKey: string, comment: string) => {
        const trimmed = comment.trim();
        if (!trimmed) {
            return;
        }
        pushTimesheetCommentUndoSnapshot(sectionKey);
        setTimesheetCommentOverridesBySectionKey((previous) => {
            const linked = getLinkedTimesheetCommentSectionKeys(
                sectionKey,
                previous
            );
            const merged = getMergedTimesheetCommentOverrideState(
                sectionKey,
                previous
            );
            const nextState: TimesheetCommentOverrideState = {
                ...merged,
                addedComments: [...merged.addedComments, trimmed],
            };
            const result = { ...previous };
            for (const key of linked) {
                result[key] = cloneTimesheetCommentOverrideState(nextState);
            }
            return result;
        });
    };

    const restoreTimesheetSectionComment = (
        sectionKey: string,
        comment: string,
        isManual: boolean
    ) => {
        const current = getMergedTimesheetCommentOverrideState(sectionKey);
        if (
            !current.trashedComments.some(
                (item) => item.comment === comment && item.isManual === isManual
            )
        ) {
            return;
        }

        pushTimesheetCommentUndoSnapshot(sectionKey);
        setTimesheetCommentOverridesBySectionKey((previous) => {
            const linked = getLinkedTimesheetCommentSectionKeys(
                sectionKey,
                previous
            );
            const merged = getMergedTimesheetCommentOverrideState(
                sectionKey,
                previous
            );
            const trashedComments = merged.trashedComments.filter(
                (item) =>
                    !(item.comment === comment && item.isManual === isManual)
            );
            const nextState: TimesheetCommentOverrideState = isManual
                ? {
                      ...merged,
                      addedComments: merged.addedComments.includes(comment)
                          ? merged.addedComments
                          : [...merged.addedComments, comment],
                      trashedComments,
                  }
                : {
                      ...merged,
                      hiddenAutoComments: merged.hiddenAutoComments.filter(
                          (c) => c !== comment
                      ),
                      trashedComments,
                  };
            const result = { ...previous };
            if (isTimesheetCommentOverrideEmpty(nextState)) {
                for (const key of linked) {
                    delete result[key];
                }
                return result;
            }
            for (const key of linked) {
                result[key] = cloneTimesheetCommentOverrideState(nextState);
            }
            return result;
        });
    };

    const bumpTimesheetCommentUndoRedoTick = () => {
        setTimesheetCommentUndoRedoTick((tick) => tick + 1);
    };

    const pushTimesheetCommentUndoSnapshot = (sectionKey: string) => {
        const linked = getLinkedTimesheetCommentSectionKeys(sectionKey);
        for (const key of linked) {
            const current = cloneTimesheetCommentOverrideState(
                timesheetCommentOverridesBySectionKey[key]
            );
            const pastStack = timesheetCommentUndoPastRef.current[key] ?? [];
            pastStack.push(current);
            if (pastStack.length > MAX_INVOICE_UNDO) {
                pastStack.shift();
            }
            timesheetCommentUndoPastRef.current[key] = pastStack;
            timesheetCommentUndoFutureRef.current[key] = [];
        }
        bumpTimesheetCommentUndoRedoTick();
    };

    const handleTimesheetCommentUndo = (sectionKey: string) => {
        const pastStack = timesheetCommentUndoPastRef.current[sectionKey];
        if (!pastStack || pastStack.length === 0) {
            return;
        }
        const linked = getLinkedTimesheetCommentSectionKeys(sectionKey);
        setTimesheetCommentOverridesBySectionKey((previous) => {
            const result = { ...previous };
            for (const key of linked) {
                const keyPast = timesheetCommentUndoPastRef.current[key];
                if (!keyPast || keyPast.length === 0) {
                    continue;
                }
                const snapshot = keyPast.pop()!;
                const current = cloneTimesheetCommentOverrideState(previous[key]);
                const futureStack =
                    timesheetCommentUndoFutureRef.current[key] ?? [];
                futureStack.push(current);
                timesheetCommentUndoFutureRef.current[key] = futureStack;
                if (isTimesheetCommentOverrideEmpty(snapshot)) {
                    delete result[key];
                } else {
                    result[key] = snapshot;
                }
            }
            return result;
        });
        bumpTimesheetCommentUndoRedoTick();
    };

    const handleTimesheetCommentRedo = (sectionKey: string) => {
        const futureStack = timesheetCommentUndoFutureRef.current[sectionKey];
        if (!futureStack || futureStack.length === 0) {
            return;
        }
        const linked = getLinkedTimesheetCommentSectionKeys(sectionKey);
        setTimesheetCommentOverridesBySectionKey((previous) => {
            const result = { ...previous };
            for (const key of linked) {
                const keyFuture = timesheetCommentUndoFutureRef.current[key];
                if (!keyFuture || keyFuture.length === 0) {
                    continue;
                }
                const snapshot = keyFuture.pop()!;
                const current = cloneTimesheetCommentOverrideState(previous[key]);
                const pastStack =
                    timesheetCommentUndoPastRef.current[key] ?? [];
                pastStack.push(current);
                timesheetCommentUndoPastRef.current[key] = pastStack;
                if (isTimesheetCommentOverrideEmpty(snapshot)) {
                    delete result[key];
                } else {
                    result[key] = snapshot;
                }
            }
            return result;
        });
        bumpTimesheetCommentUndoRedoTick();
    };

    const getTimesheetCommentUndoRedoCounts = (sectionKey: string) => ({
        past: timesheetCommentUndoPastRef.current[sectionKey]?.length ?? 0,
        future: timesheetCommentUndoFutureRef.current[sectionKey]?.length ?? 0,
    });

    const getTimesheetSectionTrashedComments = (sectionKey: string) =>
        getMergedTimesheetCommentOverrideState(sectionKey).trashedComments;

    const renderTimesheetCommentToolbarButton = (
        ariaLabel: string,
        onClick: () => void,
        icon: ReactNode,
        options?: {
            disabled?: boolean;
            dangerHover?: boolean;
        }
    ) => (
        <button
            type="button"
            className={`flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                options?.dangerHover
                    ? "hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                    : "hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600"
            }`}
            onClick={onClick}
            disabled={options?.disabled}
            aria-label={ariaLabel}
        >
            {icon}
        </button>
    );

    const startTimesheetCommentInlineEdit = (
        sectionKey: string,
        item: ResolvedTimesheetCommentItem
    ) => {
        timesheetCommentInlineEditSkipCommitRef.current = false;
        setTimesheetCommentInlineEdit({
            sectionKey,
            sourceKey: item.sourceKey,
            isManual: item.isManual,
            draft: item.text,
        });
    };

    const cancelTimesheetCommentInlineEdit = () => {
        timesheetCommentInlineEditSkipCommitRef.current = true;
        setTimesheetCommentInlineEdit(null);
    };

    const commitTimesheetCommentInlineEdit = () => {
        if (timesheetCommentInlineEditSkipCommitRef.current) {
            timesheetCommentInlineEditSkipCommitRef.current = false;
            return;
        }
        if (!timesheetCommentInlineEdit) {
            return;
        }
        const { sectionKey, sourceKey, isManual, draft } =
            timesheetCommentInlineEdit;
        timesheetCommentInlineEditSkipCommitRef.current = true;
        setTimesheetCommentInlineEdit(null);
        editTimesheetSectionComment(sectionKey, sourceKey, isManual, draft);
    };

    useEffect(() => {
        if (!timesheetCommentInlineEdit) {
            return;
        }
        const input = timesheetCommentInlineEditInputRef.current;
        if (!input) {
            return;
        }
        input.focus();
        input.select();
        // draft 변경 시에는 재실행하지 않음 (타이핑마다 전체 선택되는 문제 방지)
    }, [
        timesheetCommentInlineEdit?.sectionKey,
        timesheetCommentInlineEdit?.sourceKey,
        timesheetCommentInlineEdit?.isManual,
    ]);

    const renderTimesheetCommentsBlock = (
        section: NormalTimesheetSection,
        autoComments: string[]
    ) => {
        const sectionKey = getTimesheetSectionCommentKey(section);
        const commentItems = resolveTimesheetSectionCommentItems(
            section,
            autoComments
        );
        void timesheetCommentUndoRedoTick;
        const { past: commentUndoCount, future: commentRedoCount } =
            getTimesheetCommentUndoRedoCounts(sectionKey);
        const trashedCommentCount = getTimesheetSectionTrashedComments(sectionKey).length;

        return (
            <div className="text-sm text-gray-700">
                <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-gray-900">Comments :</span>
                    <div className="flex items-center gap-1">
                        {renderTimesheetCommentToolbarButton(
                            "삭제된 코멘트",
                            () => {
                                setTimesheetCommentTrashModalSectionKey(sectionKey);
                                setTimesheetCommentTrashModalOpen(true);
                            },
                            <IconTrash className="h-4 w-4" />,
                            { dangerHover: true }
                        )}
                        {renderTimesheetCommentToolbarButton(
                            "코멘트 실행 취소",
                            () => handleTimesheetCommentUndo(sectionKey),
                            <IconArrowBack className="h-4 w-4" />,
                            { disabled: commentUndoCount === 0 }
                        )}
                        {renderTimesheetCommentToolbarButton(
                            "코멘트 다시 실행",
                            () => handleTimesheetCommentRedo(sectionKey),
                            <IconArrowBack className="h-4 w-4 rotate-180" />,
                            { disabled: commentRedoCount === 0 }
                        )}
                        {renderTimesheetCommentToolbarButton(
                            "코멘트 추가",
                            () => {
                                setTimesheetCommentAddModalSectionKey(sectionKey);
                                setTimesheetCommentAddModalDraft("");
                                setSnackReplacePanelOpen(false);
                                setSnackReplaceMeal("Lunch");
                                setSnackReplaceDate("");
                                setTimesheetCommentAddModalOpen(true);
                            },
                            <IconPlus className="h-4 w-4" />
                        )}
                    </div>
                </div>
                {trashedCommentCount > 0 ? (
                    <div className="mt-1 text-xs text-gray-400">
                        삭제된 코멘트 {trashedCommentCount}개
                    </div>
                ) : null}
                {commentItems.length > 0 ? (
                    <div className="mt-2 flex flex-col gap-1.5">
                        {commentItems.map((item, index) => {
                            const isEditing =
                                timesheetCommentInlineEdit?.sectionKey ===
                                    sectionKey &&
                                timesheetCommentInlineEdit.sourceKey ===
                                    item.sourceKey &&
                                timesheetCommentInlineEdit.isManual ===
                                    item.isManual;
                            return (
                                <div
                                    key={`${sectionKey}-${index}-${item.sourceKey}`}
                                    className={`group relative -mx-2 flex items-start rounded-md border px-2 py-1.5 transition-colors ${
                                        isEditing
                                            ? "border-gray-200 bg-gray-50"
                                            : "border-transparent hover:border-gray-200 hover:bg-gray-50"
                                    }`}
                                >
                                    {isEditing ? (
                                        <input
                                            ref={
                                                timesheetCommentInlineEditInputRef
                                            }
                                            type="text"
                                            value={
                                                timesheetCommentInlineEdit
                                                    ?.draft ?? item.text
                                            }
                                            onChange={(e) =>
                                                setTimesheetCommentInlineEdit(
                                                    (prev) =>
                                                        prev
                                                            ? {
                                                                  ...prev,
                                                                  draft: e.target
                                                                      .value,
                                                              }
                                                            : prev
                                                )
                                            }
                                            onBlur={() =>
                                                commitTimesheetCommentInlineEdit()
                                            }
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                    e.preventDefault();
                                                    commitTimesheetCommentInlineEdit();
                                                } else if (e.key === "Escape") {
                                                    e.preventDefault();
                                                    cancelTimesheetCommentInlineEdit();
                                                }
                                            }}
                                            className="min-w-0 flex-1 rounded-md border border-blue-300 bg-white px-2 py-1 text-sm leading-relaxed text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20"
                                            aria-label="코멘트 수정"
                                        />
                                    ) : (
                                        <span className="w-full whitespace-nowrap text-[14px] leading-relaxed tracking-tight">
                                            {index + 1}. {item.text}
                                        </span>
                                    )}
                                    {isEditing ? null : (
                                        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 bg-gray-50/95 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                                            <button
                                                type="button"
                                                className="flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-400 shadow-sm transition-all hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600"
                                                onClick={() =>
                                                    startTimesheetCommentInlineEdit(
                                                        sectionKey,
                                                        item
                                                    )
                                                }
                                                aria-label="코멘트 수정"
                                            >
                                                <IconEdit className="h-4 w-4" />
                                            </button>
                                            <button
                                                type="button"
                                                className="flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-400 shadow-sm transition-all hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                                                onClick={() =>
                                                    deleteTimesheetSectionComment(
                                                        sectionKey,
                                                        item.sourceKey,
                                                        item.isManual
                                                    )
                                                }
                                                aria-label="코멘트 삭제"
                                            >
                                                <IconClose className="h-4 w-4" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="mt-1 text-gray-400">-</div>
                )}
            </div>
        );
    };

    const rndTimesheetSection: NormalTimesheetSection = {
        key: "R&D TIMESHEET",
        title: "R&D TIMESHEET",
        people: allTimesheetPeople,
        rows: timesheetRows,
    };

    /** 타임시트 표에 표시되는 Time From / Time To(Meals 보정 포함) 기준 */
    const getBoundaryDisplay = (
        sections: NormalTimesheetSection[],
        mode: "departure" | "return"
    ) => {
        const candidates = sections.flatMap((section) => {
            const mealSectionKey =
                section.title === "R&D TIMESHEET" ? undefined : section.key;
            return section.rows.map((row) => {
                const displayTimes = getTimesheetRowDisplayTimeRange(
                    section.title,
                    mealSectionKey,
                    section.rows,
                    row
                );
                const time = formatBoundaryTime(
                    mode === "departure"
                        ? displayTimes.timeFrom
                        : displayTimes.timeTo
                );
                return {
                    row,
                    time,
                    dateTime: toDateSafe(row.date, time).getTime(),
                };
            });
        });

        if (candidates.length === 0) {
            return "";
        }

        const sorted = candidates.sort((a, b) =>
            mode === "departure" ? a.dateTime - b.dateTime : b.dateTime - a.dateTime
        );
        const boundary = sorted[0];

        const city = pickPriorityCity(
            sorted
                .filter((candidate) => candidate.dateTime === boundary.dateTime)
                .map((candidate) => getRowBoundaryCity(candidate.row, mode))
                .filter(Boolean)
        );

        if (!city) {
            return "";
        }

        return `${formatDateWithYear(boundary.row.date)}, ${boundary.time} ${
            mode === "departure" ? "from" : "to"
        } ${city}`;
    };
    const getJobDescriptionBoundarySections = (
        mode: InvoiceExcelExportMode
    ): NormalTimesheetSection[] => {
        if (mode === "rnd") {
            return [rndTimesheetSection];
        }
        const sections =
            mode === "normal-date"
                ? normalTimesheetSectionsByDate
                : normalTimesheetSectionsByPerson;
        return sections.length > 0 ? sections : [rndTimesheetSection];
    };
    const jobDescriptionBoundarySections = getJobDescriptionBoundarySections(
        timesheetView === "rnd"
            ? "rnd"
            : normalTimesheetGrouping === "date"
              ? "normal-date"
              : "normal-person"
    );
    const jobDescriptionDepartureDisplay = getBoundaryDisplay(
        jobDescriptionBoundarySections,
        "departure"
    );
    const jobDescriptionReturnDisplay = getBoundaryDisplay(
        jobDescriptionBoundarySections,
        "return"
    );
    const rndTimesheetAutoComments = getNormalTimesheetComments(
        rndTimesheetSection
    );
    const rndTimesheetComments = resolveTimesheetSectionComments(
        rndTimesheetSection,
        rndTimesheetAutoComments
    );
    const invoiceSkilledFitterPeople = sortPeopleForMention(
        jobDescriptionPersonnel.engineerPeople
    );
    const invoiceFitterPeople = sortPeopleForMention(
        jobDescriptionPersonnel.mechanicPeople
    );
    const invoiceManpowerSummaries = getInvoiceManpowerSummaries();
    const skilledFitterInvoiceSummary = invoiceManpowerSummaries.skilled;
    const fitterInvoiceSummary = invoiceManpowerSummaries.fitter;

    useEffect(() => {
        if (allInvoicePeople.length === 0) {
            setProfileUsernameMap({});
            return;
        }

        let cancelled = false;

        const loadProfileUsernames = async () => {
            const { data, error } = await supabase
                .from("profiles")
                .select("name, username")
                .in("name", allInvoicePeople);

            if (cancelled) {
                return;
            }

            if (error) {
                console.error("프로필 username 조회 실패:", error);
                return;
            }

            const nextMap: Record<string, string> = {};
            (data ?? []).forEach((profile) => {
                const profileName =
                    typeof profile.name === "string" ? profile.name.trim() : "";
                const profileUsername =
                    typeof profile.username === "string"
                        ? profile.username.trim()
                        : "";

                if (profileName && profileUsername) {
                    nextMap[profileName] = profileUsername;
                }
            });

            setProfileUsernameMap(nextMap);
        };

        void loadProfileUsernames();

        return () => {
            cancelled = true;
        };
    }, [allInvoicePeopleKey, workLogDataList]);

    useEffect(() => {
        if (allInvoicePeople.length === 0) {
            setPersonVesselHistoryByPerson({});
            return;
        }

        let cancelled = false;
        function chunk<T>(items: T[], size: number): T[][] {
            const groups: T[][] = [];
            for (let i = 0; i < items.length; i += size) {
                groups.push(items.slice(i, i + size));
            }
            return groups;
        }

        const loadPersonVesselHistory = async () => {
            const PAGE_SIZE = 1000;
            const entryPersonRows: Array<{
                entry_id: number | string;
                person_name: string | null;
            }> = [];

            // person_name IN 은 URL 길이 제한을 피하기 위해 청크 + range로 전체 수집
            for (const peopleChunk of chunk(allInvoicePeople, 150)) {
                let from = 0;
                while (true) {
                    const { data, error } = await supabase
                        .from("work_log_entry_persons")
                        .select("entry_id, person_name")
                        .in("person_name", peopleChunk)
                        .range(from, from + PAGE_SIZE - 1);

                    if (cancelled) {
                        return;
                    }

                    if (error) {
                        console.error(
                            "인원별 호선 이력 참여자 조회 실패:",
                            error
                        );
                        return;
                    }

                    const page = data ?? [];
                    entryPersonRows.push(...page);
                    if (page.length < PAGE_SIZE) break;
                    from += PAGE_SIZE;
                }
            }

            const normalizedPairs = entryPersonRows
                .map((row) => ({
                    entryId:
                        typeof row.entry_id === "number" ? row.entry_id : Number(row.entry_id),
                    person:
                        typeof row.person_name === "string"
                            ? row.person_name.trim()
                            : "",
                }))
                .filter((row) => Number.isFinite(row.entryId) && row.person);
            const localPairs = workLogDataList.flatMap((data) =>
                data.entries.flatMap((entry) =>
                    (entry.persons ?? [])
                        .map((person) => ({
                            entryId: entry.id,
                            person: person.trim(),
                        }))
                        .filter(
                            (row) =>
                                Number.isFinite(row.entryId) &&
                                row.person &&
                                allInvoicePeople.includes(row.person)
                        )
                )
            );
            const allPairs = Array.from(
                new Map(
                    [...normalizedPairs, ...localPairs].map((row) => [
                        `${row.entryId}:${row.person}`,
                        row,
                    ])
                ).values()
            );

            const entryIds = Array.from(
                new Set(allPairs.map((row) => row.entryId))
            );

            if (entryIds.length === 0) {
                setPersonVesselHistoryByPerson({});
                return;
            }

            const entryRows: Array<{
                id: number;
                work_log_id: number;
                date_from: string | null;
                date_to: string | null;
                time_from: string | null;
            }> = [];
            for (const ids of chunk(entryIds, 500)) {
                const { data, error } = await supabase
                    .from("work_log_entries")
                    .select("id, work_log_id, date_from, date_to, time_from")
                    .in("id", ids);

                if (cancelled) {
                    return;
                }

                if (error) {
                    console.error("인원별 호선 이력 엔트리 조회 실패:", error);
                    return;
                }

                entryRows.push(...((data as typeof entryRows) ?? []));
            }

            const workLogIds = Array.from(
                new Set(
                    entryRows
                        .map((row) => row.work_log_id)
                        .filter((id) => Number.isFinite(id))
                )
            );

            const workLogRows: Array<{
                id: number;
                vessel: string | null;
                is_draft: boolean | null;
            }> = [];
            for (const ids of chunk(workLogIds, 500)) {
                const { data, error } = await supabase
                    .from("work_logs")
                    .select("id, vessel, is_draft")
                    .in("id", ids);

                if (cancelled) {
                    return;
                }

                if (error) {
                    console.error("인원별 호선 이력 보고서 조회 실패:", error);
                    return;
                }

                workLogRows.push(...((data as typeof workLogRows) ?? []));
            }

            const entryMetaById = new Map<
                number,
                {
                    workLogId: number;
                    dateFrom: string | null;
                    dateTo: string | null;
                    timeFrom: string | null;
                }
            >(
                entryRows.map((row) => [
                    row.id,
                    {
                        workLogId: row.work_log_id,
                        dateFrom: row.date_from,
                        dateTo: row.date_to,
                        timeFrom: row.time_from,
                    },
                ])
            );
            workLogDataList.forEach((data) => {
                data.entries.forEach((entry) => {
                    entryMetaById.set(entry.id, {
                        workLogId: data.workLog.id,
                        dateFrom: entry.dateFrom,
                        dateTo: entry.dateTo ?? entry.dateFrom,
                        timeFrom: entry.timeFrom ?? null,
                    });
                });
            });
            // 워크로드와 동일하게 초안 보고서 호선도 포함 (같은 날 다른 호선 누락 방지)
            const vesselByWorkLogId = new Map<number, string>(
                workLogRows
                    .filter((row) => row.vessel?.trim())
                    .map((row) => [row.id, row.vessel!.trim()])
            );
            workLogDataList.forEach((data) => {
                const vessel = data.workLog.vessel?.trim();
                if (vessel) {
                    vesselByWorkLogId.set(data.workLog.id, vessel);
                }
            });

            const addDaysYmd = (dateStr: string, days: number): string => {
                const d = new Date(`${dateStr}T00:00:00`);
                d.setDate(d.getDate() + days);
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, "0");
                const day = String(d.getDate()).padStart(2, "0");
                return `${y}-${m}-${day}`;
            };

            const datesCoveredByEntry = (
                dateFrom: string,
                dateTo: string | null
            ): string[] => {
                const end = dateTo && dateTo >= dateFrom ? dateTo : dateFrom;
                const dates: string[] = [];
                let cursor = dateFrom;
                // 비정상적으로 긴 구간 방어
                for (let i = 0; i < 60; i++) {
                    dates.push(cursor);
                    if (cursor >= end) break;
                    cursor = addDaysYmd(cursor, 1);
                }
                return dates;
            };

            const sortedPairs = [...allPairs].sort((a, b) => {
                const metaA = entryMetaById.get(a.entryId);
                const metaB = entryMetaById.get(b.entryId);
                const dateA = metaA?.dateFrom ?? "";
                const dateB = metaB?.dateFrom ?? "";
                if (dateA !== dateB) {
                    return dateA.localeCompare(dateB);
                }
                const timeA = metaA?.timeFrom ?? "00:00";
                const timeB = metaB?.timeFrom ?? "00:00";
                if (timeA !== timeB) {
                    return timeA.localeCompare(timeB);
                }
                return a.entryId - b.entryId;
            });

            const next = new Map<
                string,
                Map<string, { vessels: string[]; vesselSet: Set<string> }>
            >();
            sortedPairs.forEach(({ entryId, person }) => {
                const meta = entryMetaById.get(entryId);
                if (!meta?.dateFrom) {
                    return;
                }

                const vessel = vesselByWorkLogId.get(meta.workLogId);
                if (!vessel) {
                    return;
                }

                if (!next.has(person)) {
                    next.set(
                        person,
                        new Map<string, { vessels: string[]; vesselSet: Set<string> }>()
                    );
                }
                const byDate = next.get(person)!;
                for (const dateKey of datesCoveredByEntry(
                    meta.dateFrom,
                    meta.dateTo
                )) {
                    if (!byDate.has(dateKey)) {
                        byDate.set(dateKey, {
                            vessels: [],
                            vesselSet: new Set<string>(),
                        });
                    }
                    const bucket = byDate.get(dateKey)!;
                    if (!bucket.vesselSet.has(vessel)) {
                        bucket.vesselSet.add(vessel);
                        bucket.vessels.push(vessel);
                    }
                }
            });

            if (cancelled) {
                return;
            }

            setPersonVesselHistoryByPerson(
                Object.fromEntries(
                    Array.from(next.entries()).map(([person, byDate]) => [
                        person,
                        Array.from(byDate.entries())
                            .sort(([a], [b]) => a.localeCompare(b))
                            .map(([date, bucket]) => ({
                                date,
                                vessels: bucket.vessels,
                            })),
                    ])
                )
            );
        };

        void loadPersonVesselHistory();

        return () => {
            cancelled = true;
        };
    }, [allInvoicePeopleKey, workLogDataList]);

    useEffect(() => {
        setSelectedSkilledFitters((previous) => {
            const validPrevious = previous.filter(
                (person) =>
                    SKILLED_FITTER_SET.has(person) &&
                    allTimesheetPeople.includes(person)
            );

            if (validPrevious.length > 0) {
                if (
                    validPrevious.length === previous.length &&
                    validPrevious.every((person, index) => person === previous[index])
                ) {
                    return previous;
                }

                return validPrevious;
            }

            const defaultSkilledFitter = pickDefaultSkilledFitterByEntryCount(
                allTimesheetPeople,
                workLogDataList
            );

            if (!defaultSkilledFitter) {
                return previous.length === 0 ? previous : [];
            }

            return previous.length === 1 && previous[0] === defaultSkilledFitter
                ? previous
                : [defaultSkilledFitter];
        });
    }, [allTimesheetPeopleKey, workLogDataList]);

    useEffect(() => {
        if (workLogDataList.length === 0) {
            return;
        }
        if (invoiceDraftId) {
            return;
        }
        setInvoiceDraftTitle(
            resolveInvoiceWorkItemDisplay(
                invoiceWorkItemOverride,
                workLogDataList
            ) || buildDraftTitleFromWorkLogs(workLogDataList)
        );
    }, [
        workLogDataList,
        invoiceDraftId,
        invoiceWorkItemOverride,
        buildDraftTitleFromWorkLogs,
    ]);

    const getTimesheetRowsBySectionTitle = (sectionTitle: string) => {
        const normalSection = [
            ...normalTimesheetSectionsByPerson,
            ...normalTimesheetSectionsByDate,
        ].find((section) => section.title === sectionTitle);

        if (normalSection) {
            return normalSection.rows;
        }

        return timesheetRows;
    };

    const isTimesheetRowInteractive = (row: TimesheetRow) =>
        Object.values(getTimesheetRowModalValues(row)).some((value) => value !== "");

    const getTimesheetRowKey = (sectionTitle: string, row: TimesheetRow) =>
        `${sectionTitle}-${row.rowId}`;

    const getTimesheetDateGroupKey = (sectionTitle: string, row: TimesheetRow) =>
        `${sectionTitle}-${row.date}`;

    const isTimesheetDateGroupSelected = (
        sectionTitle: string,
        row: TimesheetRow
    ) =>
        selectedTimesheetDateGroupKeys.includes(
            getTimesheetDateGroupKey(sectionTitle, row)
        );

    const getOrderedTimesheetDateGroupKeys = (sectionTitle: string) => {
        const keys: string[] = [];
        const seen = new Set<string>();

        getTimesheetRowsBySectionTitle(sectionTitle).forEach((row) => {
            const key = getTimesheetDateGroupKey(sectionTitle, row);
            if (seen.has(key)) return;
            seen.add(key);
            keys.push(key);
        });

        return keys;
    };

    const getTimesheetDateGroupRows = (
        sectionTitle: string,
        row: TimesheetRow
    ) =>
        getTimesheetRowsBySectionTitle(sectionTitle).filter(
            (candidate) =>
                getTimesheetDateGroupKey(sectionTitle, candidate) ===
                getTimesheetDateGroupKey(sectionTitle, row)
        );

    const getTimesheetDateGroupRowsByKey = (sectionTitle: string, groupKey: string) =>
        getTimesheetRowsBySectionTitle(sectionTitle).filter(
            (candidate) => getTimesheetDateGroupKey(sectionTitle, candidate) === groupKey
        );

    const isFirstTimesheetDateGroupRow = (
        sectionTitle: string,
        row: TimesheetRow
    ) => getTimesheetDateGroupRows(sectionTitle, row)[0]?.rowId === row.rowId;

    const isLastTimesheetDateGroupRow = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const groupRows = getTimesheetDateGroupRows(sectionTitle, row);
        return groupRows[groupRows.length - 1]?.rowId === row.rowId;
    };

    const getSelectedTimesheetDateBlockKeys = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const orderedKeys = getOrderedTimesheetDateGroupKeys(sectionTitle);
        const currentKey = getTimesheetDateGroupKey(sectionTitle, row);
        const currentIndex = orderedKeys.indexOf(currentKey);

        if (
            currentIndex === -1 ||
            !selectedTimesheetDateGroupKeys.includes(currentKey)
        ) {
            return [];
        }

        let startIndex = currentIndex;
        let endIndex = currentIndex;

        while (
            startIndex > 0 &&
            selectedTimesheetDateGroupKeys.includes(orderedKeys[startIndex - 1])
        ) {
            startIndex -= 1;
        }

        while (
            endIndex < orderedKeys.length - 1 &&
            selectedTimesheetDateGroupKeys.includes(orderedKeys[endIndex + 1])
        ) {
            endIndex += 1;
        }

        return orderedKeys.slice(startIndex, endIndex + 1);
    };

    const isFirstSelectedTimesheetDateBlockGroup = (
        sectionTitle: string,
        row: TimesheetRow
    ) => getSelectedTimesheetDateBlockKeys(sectionTitle, row)[0] ===
        getTimesheetDateGroupKey(sectionTitle, row);

    const isLastSelectedTimesheetDateBlockGroup = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const blockKeys = getSelectedTimesheetDateBlockKeys(sectionTitle, row);
        return (
            blockKeys[blockKeys.length - 1] ===
            getTimesheetDateGroupKey(sectionTitle, row)
        );
    };

    const toggleTimesheetDateGroupSelection = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const groupKey = getTimesheetDateGroupKey(sectionTitle, row);
        const orderedKeys = getOrderedTimesheetDateGroupKeys(sectionTitle);
        setSelectedTimesheetDateGroupPanel(null);
        setTimesheetRowSidebarHighlightKey(null);

        setSelectedTimesheetDateGroupKeys((previousKeys) => {
            const anchorKey =
                selectedTimesheetDateGroupAnchorKey &&
                orderedKeys.includes(selectedTimesheetDateGroupAnchorKey)
                    ? selectedTimesheetDateGroupAnchorKey
                    : null;

            if (previousKeys.length === 0 || !anchorKey) {
                setSelectedTimesheetDateGroupAnchorKey(groupKey);
                return [groupKey];
            }

            if (groupKey === anchorKey) {
                if (previousKeys.length === 1) {
                    setSelectedTimesheetDateGroupAnchorKey(null);
                    return [];
                }

                setSelectedTimesheetDateGroupAnchorKey(groupKey);
                return [groupKey];
            }

            const anchorIndex = orderedKeys.indexOf(anchorKey);
            const currentIndex = orderedKeys.indexOf(groupKey);

            if (anchorIndex === -1 || currentIndex === -1) {
                setSelectedTimesheetDateGroupAnchorKey(groupKey);
                return [groupKey];
            }

            const startIndex = Math.min(anchorIndex, currentIndex);
            const endIndex = Math.max(anchorIndex, currentIndex);
            return orderedKeys.slice(startIndex, endIndex + 1);
        });
    };

    const buildWorkLocationContextByDate = (
        rows: TimesheetRow[]
    ): WorkLocationContextByDate => {
        const locationsByDate = new Map<string, Map<string, Set<string>>>();

        rows.forEach((row) => {
            if (locationsByDate.has(row.date)) {
                return;
            }

            const dateEntries = rows
                .filter((candidate) => candidate.date === row.date)
                .flatMap((candidate) => candidate.sourceEntries)
                .filter(
                    (entry, index, entries) =>
                        entries.findIndex((candidate) => candidate.id === entry.id) ===
                        index
                )
                .sort((a, b) => {
                    const aStart = new Date(
                        `${a.dateFrom}T${a.timeFrom || "00:00"}`
                    ).getTime();
                    const bStart = new Date(
                        `${b.dateFrom}T${b.timeFrom || "00:00"}`
                    ).getTime();
                    return aStart - bStart;
                });

            const persons = Array.from(
                new Set(dateEntries.flatMap((entry) => entry.persons ?? []))
            );
            const locationsByPerson = new Map<string, Set<string>>();

            persons.forEach((person) => {
                const personEntries = dateEntries.filter((entry) =>
                    (entry.persons ?? []).includes(person)
                );
                let index = 0;
                let leadingTravelEntries: TimesheetSourceEntryData[] = [];
                while (
                    index < personEntries.length &&
                    personEntries[index].descType === "이동"
                ) {
                    leadingTravelEntries.push(personEntries[index]);
                    index += 1;
                }

                while (index < personEntries.length) {
                    const anchorEntries: TimesheetSourceEntryData[] = [];
                    while (
                        index < personEntries.length &&
                        personEntries[index].descType !== "이동"
                    ) {
                        anchorEntries.push(personEntries[index]);
                        index += 1;
                    }

                    if (anchorEntries.length === 0) {
                        break;
                    }

                    const trailingTravelEntries: TimesheetSourceEntryData[] = [];
                    while (
                        index < personEntries.length &&
                        personEntries[index].descType === "이동"
                    ) {
                        trailingTravelEntries.push(personEntries[index]);
                        index += 1;
                    }

                    const lastLeadingTravelEntry =
                        leadingTravelEntries[leadingTravelEntries.length - 1];
                    const firstTrailingTravelEntry = trailingTravelEntries[0];
                    const inferredPlace =
                        (lastLeadingTravelEntry
                            ? normalizeLocationName(
                                  getFinalDestination(
                                      lastLeadingTravelEntry as InvoiceTimesheetEntry
                                  )
                              )
                            : "") ||
                        (firstTrailingTravelEntry
                            ? normalizeLocationName(
                                  getTravelEntryOrigin(
                                      firstTrailingTravelEntry as InvoiceTimesheetEntry
                                  )
                              )
                            : "");

                    if (inferredPlace && inferredPlace !== "자택") {
                        if (!locationsByPerson.has(person)) {
                            locationsByPerson.set(person, new Set<string>());
                        }
                        locationsByPerson.get(person)!.add(inferredPlace);
                    }

                    leadingTravelEntries = trailingTravelEntries;
                }
            });

            locationsByDate.set(row.date, locationsByPerson);
        });

        return Object.fromEntries(
            Array.from(locationsByDate.entries()).map(
                ([date, locationsByPerson]) => [
                    date,
                    Object.fromEntries(
                        Array.from(locationsByPerson.entries()).map(
                            ([person, locations]) => [
                                person,
                                Array.from(locations).sort(),
                            ]
                        )
                    ),
                ]
            )
        );
    };

    const openTimesheetDateGroupPanel = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const blockKeys = getSelectedTimesheetDateBlockKeys(sectionTitle, row);
        if (blockKeys.length === 0) return;
        const workLocationContextByDate =
            buildWorkLocationContextByDate(timesheetRows);

        const fullGroupEntryMap = new Map<number, TimesheetSourceEntryData>();
        blockKeys.forEach((groupKey) => {
            getTimesheetDateGroupRowsByKey(sectionTitle, groupKey).forEach((groupRow) => {
                groupRow.sourceEntries.forEach((entry) => {
                    fullGroupEntryMap.set(entry.id, entry);
                });
            });
        });

        setSelectedTimesheetRow(null);
        const panelCalendarDates = Array.from(
            new Set(
                blockKeys.flatMap((groupKey) =>
                    getTimesheetDateGroupRowsByKey(sectionTitle, groupKey).map(
                        (groupRow) => groupRow.date
                    )
                )
            )
        ).sort();

        setSelectedTimesheetDateGroupPanel({
            blockKey: blockKeys.join("__"),
            sectionTitle,
            fullGroupEntries: Array.from(fullGroupEntryMap.values()).sort(
                compareTimesheetSourceEntriesByTimeThenId
            ),
            workLocationsByDate: workLocationContextByDate,
            panelCalendarDates,
        });
    };

    const getFullGroupEntriesForRows = (rows: TimesheetRow[]) => {
        const fullGroupEntryMap = new Map<number, TimesheetSourceEntryData>();

        rows.forEach((row) => {
            row.sourceEntries.forEach((entry) => {
                fullGroupEntryMap.set(entry.id, entry);
            });
        });

        return Array.from(fullGroupEntryMap.values()).sort(
            compareTimesheetSourceEntriesByTimeThenId
        );
    };

    const openTimesheetTotalPanel = (
        sectionTitle: string,
        rows: TimesheetRow[],
        options?: {
            scrollToFullGroupDate?: string;
            timesheetSidebarHighlightRowKey?: string;
        }
    ) => {
        const workLocationContextByDate =
            buildWorkLocationContextByDate(timesheetRows);
        setSelectedTimesheetRow(null);
        setSelectedTimesheetDateGroupKeys([]);
        setSelectedTimesheetDateGroupAnchorKey(null);
        const panelCalendarDates = Array.from(
            new Set(rows.map((r) => r.date))
        ).sort();

        if (
            options?.scrollToFullGroupDate &&
            options.timesheetSidebarHighlightRowKey
        ) {
            setTimesheetRowSidebarHighlightKey(
                options.timesheetSidebarHighlightRowKey
            );
        } else if (!options?.scrollToFullGroupDate) {
            setTimesheetRowSidebarHighlightKey(null);
        }

        const scrollDate = options?.scrollToFullGroupDate;
        setSelectedTimesheetDateGroupPanel({
            blockKey: `${sectionTitle}-total`,
            sectionTitle,
            fullGroupEntries: getFullGroupEntriesForRows(rows),
            workLocationsByDate: workLocationContextByDate,
            panelCalendarDates,
            scrollToFullGroupDate: scrollDate,
            scrollToFullGroupNonce: scrollDate ? Date.now() : undefined,
        });
    };

    const getTimesheetInteractiveCellProps = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        if (!isTimesheetRowInteractive(row)) {
            return {};
        }

        return {
            "data-timesheet-row-trigger": "true",
            onMouseEnter: () =>
                setHoveredTimesheetRowKey(getTimesheetRowKey(sectionTitle, row)),
            onMouseLeave: () => setHoveredTimesheetRowKey(null),
            onClick: () => openTimesheetRowModal(sectionTitle, row),
        };
    };

    const getTimesheetDateHoverCellProps = (
        sectionTitle: string,
        row: TimesheetRow
    ) => ({
        onMouseEnter: () =>
            setHoveredTimesheetDateGroupKey(
                getTimesheetDateGroupKey(sectionTitle, row)
            ),
        onMouseLeave: () => setHoveredTimesheetDateGroupKey(null),
    });

    const getTimesheetDateSelectCellProps = (
        sectionTitle: string,
        row: TimesheetRow
    ) => ({
        "data-timesheet-date-group-cell": "true",
        onClick: () => toggleTimesheetDateGroupSelection(sectionTitle, row),
    });

    const getTimesheetRowPersonsKey = (row: TimesheetRow) =>
        row.description
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean)
            .sort()
            .join("|");
    /** 날짜 + 엔트리 id 집합만 사용 — 인원 교체 시에도 초기 스냅샷 키가 유지되어 시간·근무 표시가 오표시되지 않음 */
    const getTimesheetRowIdentityKey = (row: TimesheetRow) =>
        getTimesheetRowSkilledIdentityKey(row);
    const getTimesheetRowDisplayedValueSnapshot = (row: TimesheetRow) => {
        const tc = row.timesheetChargeDisplay;
        const wn = tc?.weekdayNormal ?? row.weekdayNormal;
        const wa = tc?.weekdayAfter ?? row.weekdayAfter;
        const wkn = tc?.weekendNormal ?? row.weekendNormal;
        const wka = tc?.weekendAfter ?? row.weekendAfter;
        return {
        timeFrom: row.timeFrom,
        timeTo: row.timeTo,
        totalHours: String(getTimesheetRowTotalHoursForGrid(row)),
        weekdayNormal: wn > 0 ? String(wn) : "",
        weekdayAfter: wa > 0 ? String(wa) : "",
        weekendNormal: wkn > 0 ? String(wkn) : "",
        weekendAfter: wka > 0 ? String(wka) : "",
        travelWeekday:
            row.travelWeekdayDisplay ||
            (row.travelWeekday > 0 ? String(row.travelWeekday) : ""),
        travelWeekend:
            row.travelWeekendDisplay ||
            (row.travelWeekend > 0 ? String(row.travelWeekend) : ""),
        travelChargeOverrideSignature: getTravelChargeOverrideSignatureForRow(row),
    };
    };

    const getOriginalTimesheetEntryPersons = useCallback(
        (entryId: number) => originalEntryPersonsByIdRef.current[entryId] ?? [],
        []
    );

    const getTimesheetEntryEditBaseline = useCallback(
        (entryId: number) => timesheetEntryEditBaselineByIdRef.current[entryId],
        []
    );
    const getTimesheetChangedValueTextClass = (
        isChanged: boolean,
        displayedText?: string
    ) =>
        isChanged && (displayedText ?? "").trim() !== ""
            ? "inline-block rounded border border-blue-500 px-1 py-0.5 align-middle text-blue-700"
            : "";
    const isTimesheetRowEditedFromBaseline = useCallback(
        (row: TimesheetRow) =>
            row.sourceEntries.some((entry) => {
                const baseline = timesheetEntryEditBaselineByIdRef.current[entry.id];
                if (!baseline) {
                    return false;
                }
                const currentManual = entryManualBillableHours[entry.id];
                const baselineManual = baseline.manualBillableHours;
                return (
                    baseline.descType !== entry.descType ||
                    baseline.dateFrom !== entry.dateFrom ||
                    baseline.dateTo !== entry.dateTo ||
                    baseline.timeFrom !== (entry.timeFrom ?? "") ||
                    baseline.timeTo !== (entry.timeTo ?? "") ||
                    (baseline.details ?? "").trim() !== (entry.details ?? "").trim() ||
                    (baselineManual ?? null) !== (currentManual ?? null)
                );
            }),
        [entryManualBillableHours]
    );
    const getTimesheetRowChangedFlags = useCallback(
        (row: TimesheetRow) => {
            const identity = getTimesheetRowIdentityKey(row);
            const baseline =
                initialTimesheetRowValueByIdentityRef.current[identity];
            const normOverrideSig = (v: string | undefined) => v ?? "";
            const overrideSigNow = getTravelChargeOverrideSignatureForRow(row);
            const fallbackChanged = isTimesheetRowEditedFromBaseline(row);
            if (!baseline) {
                const travelOverrideDirty = overrideSigNow !== "";
                return {
                    timeFrom: fallbackChanged,
                    timeTo: fallbackChanged,
                    totalHours: fallbackChanged,
                    weekdayNormal: fallbackChanged,
                    weekdayAfter: fallbackChanged,
                    weekendNormal: fallbackChanged,
                    weekendAfter: fallbackChanged,
                    travelWeekday: fallbackChanged || travelOverrideDirty,
                    travelWeekend: fallbackChanged || travelOverrideDirty,
                };
            }
            const current = getTimesheetRowDisplayedValueSnapshot(row);
            const overrideChanged =
                normOverrideSig(current.travelChargeOverrideSignature) !==
                normOverrideSig(
                    (
                        baseline as {
                            travelChargeOverrideSignature?: string;
                        }
                    ).travelChargeOverrideSignature
                );
            if (!fallbackChanged && !overrideChanged) {
                return {
                    timeFrom: false,
                    timeTo: false,
                    totalHours: false,
                    weekdayNormal: false,
                    weekdayAfter: false,
                    weekendNormal: false,
                    weekendAfter: false,
                    travelWeekday: false,
                    travelWeekend: false,
                };
            }
            return {
                timeFrom: current.timeFrom !== baseline.timeFrom,
                timeTo: current.timeTo !== baseline.timeTo,
                totalHours: current.totalHours !== baseline.totalHours,
                weekdayNormal: current.weekdayNormal !== baseline.weekdayNormal,
                weekdayAfter: current.weekdayAfter !== baseline.weekdayAfter,
                weekendNormal: current.weekendNormal !== baseline.weekendNormal,
                weekendAfter: current.weekendAfter !== baseline.weekendAfter,
                travelWeekday:
                    current.travelWeekday !== baseline.travelWeekday ||
                    overrideChanged,
                travelWeekend:
                    current.travelWeekend !== baseline.travelWeekend ||
                    overrideChanged,
            };
        },
        [isTimesheetRowEditedFromBaseline, travelChargeOverrides]
    );

    /** 병합 행 비고: 원본 스냅샷에 없는 현재 이름(추가·교체)만 빨간 강조 — 슬롯 인덱스 비교 금지 */
    const getReplacedRemarkPersonNamesForRow = useCallback(
        (row: TimesheetRow) => {
            const replaced = new Set<string>();
            for (const entry of row.sourceEntries) {
                const orig = originalEntryPersonsByIdRef.current[entry.id] ?? [];
                const cur = entry.persons ?? [];
                if (orig.length === 0) {
                    continue;
                }
                const originalPersonSet = new Set(orig);
                for (const name of cur) {
                    if (name && !originalPersonSet.has(name)) {
                        replaced.add(name);
                    }
                }
            }
            return replaced;
        },
        []
    );

    const replaceTimesheetEntryPerson = useCallback(
        (args: { entryId: number; fromPerson: string; toPerson: string }) => {
            const { entryId, fromPerson, toPerson } = args;
            const prevList = latestInvoiceStateRef.current?.workLogDataList ?? [];
            pushInvoiceUndoSnapshot();
            let chainIds = new Set<number>([entryId]);
            for (const wl of prevList) {
                if (wl.entries.some((e) => e.id === entryId)) {
                    chainIds = new Set(getWorkLogSplitChainMemberIds(wl.entries, entryId));
                    break;
                }
            }

            const patchEntryPersons = (
                entry: TimesheetSourceEntryData
            ): TimesheetSourceEntryData =>
                !chainIds.has(entry.id)
                    ? entry
                    : {
                          ...entry,
                          persons: (entry.persons ?? []).map((p) =>
                              p === fromPerson ? toPerson : p
                          ),
                      };

            setWorkLogDataList((prev) =>
                prev.map((wl) => ({
                    ...wl,
                    entries: wl.entries.map((en) =>
                        !chainIds.has(en.id)
                            ? en
                            : {
                                  ...en,
                                  persons: (en.persons ?? []).map((p) =>
                                      p === fromPerson ? toPerson : p
                                  ),
                              }
                    ),
                }))
            );

            setSelectedTimesheetRow((prev) => {
                if (!prev) {
                    return prev;
                }
                const touches =
                    prev.sourceEntries.some((e) => chainIds.has(e.id)) ||
                    prev.groupSourceEntries.some((e) => chainIds.has(e.id));
                if (!touches) {
                    return prev;
                }
                return {
                    ...prev,
                    sourceEntries: prev.sourceEntries.map(patchEntryPersons),
                    groupSourceEntries:
                        prev.groupSourceEntries.map(patchEntryPersons),
                };
            });

            setSelectedTimesheetDateGroupPanel((prev) => {
                if (!prev) {
                    return prev;
                }
                if (!prev.fullGroupEntries.some((e) => chainIds.has(e.id))) {
                    return prev;
                }
                return {
                    ...prev,
                    fullGroupEntries:
                        prev.fullGroupEntries.map(patchEntryPersons),
                };
            });

            setTravelChargeOverrides((prev) => {
                let touched = false;
                const next = { ...prev };
                for (const eid of chainIds) {
                    const oldKey = `${eid}:${fromPerson}`;
                    const newKey = `${eid}:${toPerson}`;
                    if (!prev[oldKey]) {
                        continue;
                    }
                    touched = true;
                    next[newKey] = next[oldKey];
                    delete next[oldKey];
                }
                return touched ? next : prev;
            });
        },
        [pushInvoiceUndoSnapshot]
    );

    const swapPersonsForInvoiceDate = useCallback(
        (args: { dateYmd: string; fromPerson: string; toPerson: string }) => {
            const { dateYmd, fromPerson, toPerson } = args;
            if (fromPerson === toPerson) {
                return;
            }
            const prevList = latestInvoiceStateRef.current?.workLogDataList ?? [];
            pushInvoiceUndoSnapshot();

            const patchEntryPersonsForDateSwap = <
                E extends { dateFrom: string; persons?: string[] },
            >(
                entry: E
            ): E => {
                if (entry.dateFrom !== dateYmd) {
                    return entry;
                }
                const persons = entry.persons ?? [];
                return {
                    ...entry,
                    persons: persons.map((p) =>
                        p === fromPerson ? toPerson : p
                    ),
                };
            };

            setWorkLogDataList((prev) =>
                prev.map((wl) => ({
                    ...wl,
                    entries: wl.entries.map(patchEntryPersonsForDateSwap),
                }))
            );

            setSelectedTimesheetRow((prev) => {
                if (!prev) {
                    return prev;
                }
                return {
                    ...prev,
                    sourceEntries:
                        prev.sourceEntries.map(patchEntryPersonsForDateSwap),
                    groupSourceEntries:
                        prev.groupSourceEntries.map(patchEntryPersonsForDateSwap),
                };
            });

            setSelectedTimesheetDateGroupPanel((prev) => {
                if (!prev) {
                    return prev;
                }
                return {
                    ...prev,
                    fullGroupEntries:
                        prev.fullGroupEntries.map(patchEntryPersonsForDateSwap),
                };
            });

            setTravelChargeOverrides((prev) => {
                let touched = false;
                const next = { ...prev };
                for (const wl of prevList) {
                    for (const en of wl.entries) {
                        if (en.dateFrom !== dateYmd) {
                            continue;
                        }
                        const eid = en.id;
                        const keyL = `${eid}:${fromPerson}`;
                        const keyR = `${eid}:${toPerson}`;
                        const valL = next[keyL];
                        const valR = next[keyR];
                        const hasL = valL !== undefined;
                        const hasR = valR !== undefined;
                        if (!hasL && !hasR) {
                            continue;
                        }
                        if (hasL && hasR) {
                            next[keyL] = valR;
                            next[keyR] = valL;
                        } else if (hasL) {
                            delete next[keyL];
                            next[keyR] = valL;
                        } else {
                            delete next[keyR];
                            next[keyL] = valR;
                        }
                        touched = true;
                    }
                }
                return touched ? next : prev;
            });
        },
        [pushInvoiceUndoSnapshot]
    );

    const mapWorkLogEntryToTimesheetSource = useCallback(
        (
            entry: WorkLogFullData["entries"][number],
            workLogId: number,
            location: string | null
        ): TimesheetSourceEntryData => ({
            id: entry.id,
            workLogId,
            dateFrom: entry.dateFrom,
            timeFrom: entry.timeFrom ?? "",
            dateTo: entry.dateTo,
            timeTo: entry.timeTo ?? "",
            descType: entry.descType,
            details: entry.details,
            persons: [...(entry.persons ?? [])],
            note: entry.note,
            moveFrom: entry.moveFrom,
            moveTo: entry.moveTo,
            moveVia: entry.moveVia,
            location,
            lunchWorked: entry.lunch_worked,
            clientDuplicated: entry.clientDuplicated === true,
            clientHomeTravelSpilloverOf:
                entry.clientHomeTravelSpilloverOf ?? null,
            splitGroupId: entry.splitGroupId,
        }),
        []
    );

    type TimesheetEntryUpdatePayload = {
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
    };

    const updateTimesheetEntry = useCallback(
        (payload: TimesheetEntryUpdatePayload) => {
            const prevList = latestInvoiceStateRef.current?.workLogDataList ?? [];
            const panelMappedById = new Map<number, TimesheetSourceEntryData>();
            const nextList = prevList.map((wl) => {
                const idx = wl.entries.findIndex((e) => e.id === payload.entryId);
                if (idx === -1) {
                    return wl;
                }
                const patch = {
                    descType: payload.descType,
                    dateFrom: payload.dateFrom,
                    dateTo: payload.dateTo,
                    timeFrom: payload.timeFrom,
                    timeTo: payload.timeTo,
                    details: payload.details,
                    persons: [...payload.persons],
                };
                const propagatedEntries = propagateWorkLogSplitChainPatch(
                    wl.entries,
                    payload.entryId,
                    patch
                );
                const memberIds = getWorkLogSplitChainMemberIds(
                    propagatedEntries,
                    payload.entryId
                );
                const memberIdSet = new Set(memberIds);
                // 복사 엔트리(음수 id)도 반드시 저장 대상에 포함
                memberIdSet.add(payload.entryId);
                const entries = propagatedEntries.map((entry) =>
                    memberIdSet.has(entry.id) && entry.clientDuplicated === true
                        ? { ...entry, clientDuplicated: false }
                        : entry
                );
                for (const mid of memberIdSet) {
                    const u = entries.find((e) => e.id === mid);
                    if (u) {
                        panelMappedById.set(
                            mid,
                            mapWorkLogEntryToTimesheetSource(
                                u,
                                wl.workLog.id,
                                wl.workLog.location ?? null
                            )
                        );
                    }
                }
                return { ...wl, entries };
            });

            if (panelMappedById.size === 0) {
                showError("엔트리를 찾을 수 없습니다.");
                return;
            }

            pushInvoiceUndoSnapshot();
            setWorkLogDataList(nextList);

            setEntryManualBillableHours((prev) => {
                const next = { ...prev };
                if (payload.manualBillableHours === null) {
                    delete next[payload.entryId];
                } else {
                    next[payload.entryId] = payload.manualBillableHours;
                }
                for (const [id, hours] of Object.entries(
                    payload.additionalManualBillableHoursByEntryId ?? {}
                )) {
                    if (hours === null) {
                        delete next[Number(id)];
                    } else {
                        next[Number(id)] = hours;
                    }
                }
                return next;
            });
            setEntryManualBillableSplitHours((prev) => {
                const next = { ...prev };
                if (!payload.manualBillableSplitHours) {
                    delete next[payload.entryId];
                } else {
                    next[payload.entryId] = payload.manualBillableSplitHours;
                }
                // 묶음의 다른 엔트리는 총 시간만 다루므로 N/A 분할값은 남기지 않는다.
                for (const id of Object.keys(
                    payload.additionalManualBillableHoursByEntryId ?? {}
                )) {
                    delete next[Number(id)];
                }
                return next;
            });

            const mergePanel = (arr: TimesheetSourceEntryData[]) =>
                arr.map((e) => panelMappedById.get(e.id) ?? e);

            setSelectedTimesheetRow((p) =>
                p
                    ? {
                          ...p,
                          sourceEntries: mergePanel(p.sourceEntries),
                          groupSourceEntries: mergePanel(p.groupSourceEntries),
                      }
                    : p
            );

            setSelectedTimesheetDateGroupPanel((p) =>
                p && p.fullGroupEntries.some((e) => panelMappedById.has(e.id))
                    ? {
                          ...p,
                          fullGroupEntries: mergePanel(p.fullGroupEntries).sort(
                              compareTimesheetSourceEntriesByTimeThenId
                          ),
                      }
                    : p
            );

            showSuccess("엔트리를 저장했습니다.");
        },
        [
            mapWorkLogEntryToTimesheetSource,
            pushInvoiceUndoSnapshot,
            showError,
            showSuccess,
        ]
    );

    const resetSingleTimesheetEntryToInitial = useCallback(
        (entryId: number) => {
            const snap = initialWorkLogSnapshotRef.current;
            let fromSnap: WorkLogFullData["entries"][number] | undefined;
            if (snap) {
                for (const wl of snap) {
                    const e = wl.entries.find((en) => en.id === entryId);
                    if (e) {
                        fromSnap = e;
                        break;
                    }
                }
            }
            const baseline = timesheetEntryEditBaselineByIdRef.current[entryId];
            if (!fromSnap && !baseline) {
                showError("기본값 정보를 찾을 수 없습니다.");
                return;
            }

            const prevList =
                latestInvoiceStateRef.current?.workLogDataList ?? [];
            let mapped: TimesheetSourceEntryData | null = null;
            let found = false;

            const nextList = prevList.map((wl) => {
                const idx = wl.entries.findIndex((e) => e.id === entryId);
                if (idx === -1) {
                    return wl;
                }
                found = true;
                const cur = wl.entries[idx];
                const resetPatch = fromSnap
                    ? {
                          descType: fromSnap.descType,
                          dateFrom: fromSnap.dateFrom,
                          dateTo: fromSnap.dateTo,
                          timeFrom: fromSnap.timeFrom ?? "",
                          timeTo: fromSnap.timeTo ?? "",
                          details: fromSnap.details ?? "",
                          persons: [...(fromSnap.persons ?? [])],
                          note: fromSnap.note,
                          moveFrom: fromSnap.moveFrom,
                          moveTo: fromSnap.moveTo,
                          moveVia: fromSnap.moveVia,
                          lunch_worked: fromSnap.lunch_worked,
                      }
                    : {
                          descType: baseline!.descType,
                          dateFrom: baseline!.dateFrom,
                          dateTo: baseline!.dateTo,
                          timeFrom: baseline!.timeFrom,
                          timeTo: baseline!.timeTo,
                          details: baseline!.details,
                          persons: [
                              ...(originalEntryPersonsByIdRef.current[entryId] ??
                                  cur.persons ??
                                  []),
                          ],
                      };
                const propagatedEntries = propagateWorkLogSplitChainPatch(
                    wl.entries,
                    entryId,
                    resetPatch
                );
                const entries = propagatedEntries.map((entry) =>
                    entry.id === entryId
                        ? {
                              ...entry,
                              clientDuplicated: cur.clientDuplicated === true,
                          }
                        : entry
                );
                const nextEn = entries.find((e) => e.id === entryId)!;
                mapped = mapWorkLogEntryToTimesheetSource(
                    nextEn,
                    wl.workLog.id,
                    wl.workLog.location ?? null
                );
                return { ...wl, entries };
            });

            if (!found || !mapped) {
                showError("엔트리를 찾을 수 없습니다.");
                return;
            }

            pushInvoiceUndoSnapshot();
            setWorkLogDataList(nextList);

            setEntryManualBillableHours((prev) => {
                if (!(entryId in prev)) {
                    return prev;
                }
                const next = { ...prev };
                delete next[entryId];
                return next;
            });
            setEntryManualBillableSplitHours((prev) => {
                if (!(entryId in prev)) {
                    return prev;
                }
                const next = { ...prev };
                delete next[entryId];
                return next;
            });

            resetTravelChargeOverridesForEntry(entryId);

            const panelMappedById = new Map<number, TimesheetSourceEntryData>();
            for (const wl of nextList) {
                const idx = wl.entries.findIndex((e) => e.id === entryId);
                if (idx === -1) {
                    continue;
                }
                const memberIds = new Set(
                    getWorkLogSplitChainMemberIds(wl.entries, entryId)
                );
                for (const entry of wl.entries) {
                    if (!entry.id || !memberIds.has(entry.id)) {
                        continue;
                    }
                    panelMappedById.set(
                        entry.id,
                        mapWorkLogEntryToTimesheetSource(
                            entry,
                            wl.workLog.id,
                            wl.workLog.location ?? null
                        )
                    );
                }
                break;
            }

            const mergePanel = (arr: TimesheetSourceEntryData[]) =>
                arr.map((e) => panelMappedById.get(e.id) ?? e);

            setSelectedTimesheetRow((p) =>
                p
                    ? {
                          ...p,
                          sourceEntries: mergePanel(p.sourceEntries),
                          groupSourceEntries: mergePanel(p.groupSourceEntries),
                      }
                    : p
            );

            setSelectedTimesheetDateGroupPanel((p) =>
                p && p.fullGroupEntries.some((e) => e.id === entryId)
                    ? {
                          ...p,
                          fullGroupEntries: mergePanel(p.fullGroupEntries),
                      }
                    : p
            );

            setTimesheetEntryEditorRemountTickById((prev) => ({
                ...prev,
                [entryId]: (prev[entryId] ?? 0) + 1,
            }));

            showSuccess("이 엔트리를 기본값으로 되돌렸습니다.");
        },
        [mapWorkLogEntryToTimesheetSource, pushInvoiceUndoSnapshot, showError, showSuccess]
    );

    const duplicateTimesheetEntry = useCallback(
        (entryId: number) => {
            let wlIndex = -1;
            let entryIndex = -1;
            for (let i = 0; i < workLogDataList.length; i++) {
                const j = workLogDataList[i].entries.findIndex((e) => e.id === entryId);
                if (j !== -1) {
                    wlIndex = i;
                    entryIndex = j;
                    break;
                }
            }
            if (wlIndex === -1 || entryIndex === -1) {
                return;
            }

            pushInvoiceUndoSnapshot();

            const wl = workLogDataList[wlIndex];
            const src = wl.entries[entryIndex];
            const newId = duplicateTimesheetEntryIdRef.current--;
            // persons는 타임시트 행·sourceEntryIds 집계에 쓰이므로 복제해둠(비고 UI는 패널에서 clientDuplicated로 공란 처리).
            const copyRaw: WorkLogFullData["entries"][number] = {
                ...src,
                id: newId,
                note: "",
                persons: [...(src.persons ?? [])],
                clientDuplicated: true,
                // 원본의 자정분할 체인에 묶이지 않도록 독립 엔트리로 둔다.
                splitGroupId: null,
            };

            setWorkLogDataList((prev) => {
                const next = [...prev];
                const w = next[wlIndex];
                const entries = [...w.entries];
                entries.splice(entryIndex + 1, 0, copyRaw);
                next[wlIndex] = { ...w, entries };
                return next;
            });

            originalEntryPersonsByIdRef.current[newId] = [
                ...(src.persons ?? []),
            ];
            timesheetEntryEditBaselineByIdRef.current[newId] = {
                descType: copyRaw.descType,
                dateFrom: copyRaw.dateFrom,
                dateTo: copyRaw.dateTo,
                timeFrom: copyRaw.timeFrom ?? "",
                timeTo: copyRaw.timeTo ?? "",
                details: copyRaw.details ?? "",
                manualBillableHours: undefined,
            };

            const panelEntry = mapWorkLogEntryToTimesheetSource(
                copyRaw,
                wl.workLog.id,
                wl.workLog.location ?? null
            );

            const insertAfter = (arr: TimesheetSourceEntryData[]) => {
                const i = arr.findIndex((e) => e.id === entryId);
                if (i === -1) {
                    return arr;
                }
                const out = [...arr];
                out.splice(i + 1, 0, panelEntry);
                return out;
            };

            setSelectedTimesheetRow((prev) => {
                if (!prev) {
                    return prev;
                }
                const inSource = prev.sourceEntries.some((e) => e.id === entryId);
                const inGroup = prev.groupSourceEntries.some((e) => e.id === entryId);
                if (!inSource && !inGroup) {
                    return prev;
                }
                return {
                    ...prev,
                    sourceEntries: inSource
                        ? insertAfter(prev.sourceEntries)
                        : prev.sourceEntries,
                    groupSourceEntries: inGroup
                        ? insertAfter(prev.groupSourceEntries)
                        : prev.groupSourceEntries,
                };
            });

            setSelectedTimesheetDateGroupPanel((prev) => {
                if (!prev) {
                    return prev;
                }
                if (!prev.fullGroupEntries.some((e) => e.id === entryId)) {
                    return prev;
                }
                return {
                    ...prev,
                    fullGroupEntries: insertAfter(prev.fullGroupEntries),
                };
            });

            showSuccess("엔트리를 복사했습니다.");
        },
        [
            workLogDataList,
            mapWorkLogEntryToTimesheetSource,
            showSuccess,
            pushInvoiceUndoSnapshot,
        ]
    );

    const deleteTimesheetEntry = useCallback(
        (entryId: number) => {
            let wlIndex = -1;
            for (let i = 0; i < workLogDataList.length; i++) {
                if (workLogDataList[i].entries.some((e) => e.id === entryId)) {
                    wlIndex = i;
                    break;
                }
            }
            if (wlIndex === -1) {
                showError("삭제할 엔트리를 찾을 수 없습니다.");
                return;
            }

            pushInvoiceUndoSnapshot();

            // 삭제 전 엔트리를 별도 보관(사이드 패널에서 조회)
            const w = workLogDataList[wlIndex];
            const targetEntry = w.entries.find((e) => e.id === entryId) ?? null;
            if (
                targetEntry &&
                targetEntry.clientDuplicated !== true
            ) {
                const panelEntry = mapWorkLogEntryToTimesheetSource(
                    targetEntry,
                    w.workLog.id,
                    w.workLog.location ?? null
                );
                setDeletedTimesheetEntries((prev) => {
                    // 같은 id가 여러 번 들어가지 않게
                    const next = prev.filter((e) => e.id !== entryId);
                    return [panelEntry, ...next];
                });
            }

            resetTravelChargeOverridesForEntry(entryId);
            delete originalEntryPersonsByIdRef.current[entryId];
            delete timesheetEntryEditBaselineByIdRef.current[entryId];
            setEntryManualBillableHours((prev) => {
                if (!(entryId in prev)) {
                    return prev;
                }
                const next = { ...prev };
                delete next[entryId];
                return next;
            });
            setEntryManualBillableSplitHours((prev) => {
                if (!(entryId in prev)) {
                    return prev;
                }
                const next = { ...prev };
                delete next[entryId];
                return next;
            });

            setWorkLogDataList((prev) => {
                const next = [...prev];
                const w = next[wlIndex];
                const entries = w.entries.filter((e) => e.id !== entryId);
                if (entries.length === w.entries.length) {
                    return prev;
                }
                next[wlIndex] = { ...w, entries };
                return next;
            });

            const removeFromSource = (arr: TimesheetSourceEntryData[]) =>
                arr.filter((e) => e.id !== entryId);

            setSelectedTimesheetRow((prev) => {
                if (!prev) {
                    return prev;
                }
                return {
                    ...prev,
                    sourceEntries: removeFromSource(prev.sourceEntries),
                    groupSourceEntries: removeFromSource(prev.groupSourceEntries),
                };
            });

            setSelectedTimesheetDateGroupPanel((prev) => {
                if (!prev) {
                    return prev;
                }
                return {
                    ...prev,
                    fullGroupEntries: removeFromSource(prev.fullGroupEntries),
                };
            });

            showSuccess("엔트리를 삭제했습니다.");
        },
        [
            workLogDataList,
            mapWorkLogEntryToTimesheetSource,
            showError,
            showSuccess,
            resetTravelChargeOverridesForEntry,
            pushInvoiceUndoSnapshot,
        ]
    );

    const restoreDeletedTimesheetEntriesBatch = useCallback(
        (entryIds: number[]) => {
            const idSet = new Set(entryIds);
            if (idSet.size === 0) {
                return;
            }
            const snap = latestInvoiceStateRef.current;
            if (!snap) {
                return;
            }
            const toRestore = snap.deletedTimesheetEntries.filter((e) =>
                idSet.has(e.id)
            );
            if (toRestore.length === 0) {
                showError("되돌릴 엔트리가 없습니다.");
                return;
            }

            for (const d of toRestore) {
                const wl = snap.workLogDataList.find(
                    (w) => w.workLog.id === d.workLogId
                );
                if (!wl) {
                    showError(
                        `작업일지 #${d.workLogId}를 찾을 수 없어 엔트리 #${d.id}를 복구할 수 없습니다.`
                    );
                    return;
                }
                if (wl.entries.some((e) => e.id === d.id)) {
                    showError(`엔트리 #${d.id}는 이미 복구되어 있습니다.`);
                    return;
                }
            }

            pushInvoiceUndoSnapshot();

            for (const d of toRestore) {
                const wlEntry = timesheetSourceToWorkLogEntry(d);
                originalEntryPersonsByIdRef.current[d.id] = [
                    ...(wlEntry.persons ?? []),
                ];
                timesheetEntryEditBaselineByIdRef.current[d.id] = {
                    descType: wlEntry.descType,
                    dateFrom: wlEntry.dateFrom,
                    dateTo: wlEntry.dateTo,
                    timeFrom: wlEntry.timeFrom ?? "",
                    timeTo: wlEntry.timeTo ?? "",
                };
            }

            setWorkLogDataList((prev) => {
                const next = [...prev];
                for (const d of toRestore) {
                    const wi = next.findIndex((w) => w.workLog.id === d.workLogId);
                    if (wi === -1) {
                        continue;
                    }
                    const wl = next[wi];
                    if (wl.entries.some((e) => e.id === d.id)) {
                        continue;
                    }
                    const wlEntry = timesheetSourceToWorkLogEntry(d);
                    next[wi] = {
                        ...wl,
                        entries: insertWorkLogEntrySorted(wl.entries, wlEntry),
                    };
                }
                return next;
            });

            setDeletedTimesheetEntries((prev) =>
                prev.filter((e) => !idSet.has(e.id))
            );

            setTimesheetEntryEditorRemountTickById((prev) => {
                const next = { ...prev };
                for (const d of toRestore) {
                    next[d.id] = (prev[d.id] ?? 0) + 1;
                }
                return next;
            });

            setSelectedTimesheetRow((prev) => {
                if (!prev) {
                    return prev;
                }
                let source = prev.sourceEntries;
                let group = prev.groupSourceEntries;
                const panelDates = new Set(
                    [...source, ...group].map((e) => e.dateFrom)
                );
                for (const d of toRestore) {
                    if (!panelDates.has(d.dateFrom)) {
                        continue;
                    }
                    const mapped = mapWorkLogEntryToTimesheetSource(
                        timesheetSourceToWorkLogEntry(d),
                        d.workLogId,
                        d.location ?? null
                    );
                    source = mergeRestoredPanelEntries(source, mapped);
                    group = mergeRestoredPanelEntries(group, mapped);
                }
                return { ...prev, sourceEntries: source, groupSourceEntries: group };
            });

            setSelectedTimesheetDateGroupPanel((prev) => {
                if (!prev) {
                    return prev;
                }
                let full = prev.fullGroupEntries;
                const panelDates = new Set(full.map((e) => e.dateFrom));
                for (const d of toRestore) {
                    if (!panelDates.has(d.dateFrom)) {
                        continue;
                    }
                    const mapped = mapWorkLogEntryToTimesheetSource(
                        timesheetSourceToWorkLogEntry(d),
                        d.workLogId,
                        d.location ?? null
                    );
                    full = mergeRestoredPanelEntries(full, mapped);
                }
                return { ...prev, fullGroupEntries: full };
            });

            const n = toRestore.length;
            showSuccess(
                n === 1
                    ? `엔트리 #${toRestore[0].id}를 되돌렸습니다.`
                    : `${n}개 엔트리를 되돌렸습니다.`
            );
        },
        [
            pushInvoiceUndoSnapshot,
            mapWorkLogEntryToTimesheetSource,
            showError,
            showSuccess,
        ]
    );

    const buildTimesheetRowModalData = useCallback(
        (sectionTitle: string, row: TimesheetRow): TimesheetRowModalData | null => {
            if (!isTimesheetRowInteractive(row)) {
                return null;
            }

            const workLocationContextByDate =
                buildWorkLocationContextByDate(timesheetRows);
            const selectedPersonsKey = getTimesheetRowPersonsKey(row);
            const sameDateRows = timesheetRows.filter(
                (candidate) => candidate.date === row.date
            );
            const hasDifferentGroupOnDate = sameDateRows.some((candidate) => {
                if (candidate.rowId === row.rowId) {
                    return false;
                }

                return getTimesheetRowPersonsKey(candidate) !== selectedPersonsKey;
            });
            const hasAnotherRowOnDate = sameDateRows.some(
                (candidate) => candidate.rowId !== row.rowId
            );

            const groupSourceEntryMap = new Map<number, TimesheetSourceEntryData>();
            if (hasDifferentGroupOnDate || hasAnotherRowOnDate) {
                sameDateRows.forEach((candidate) => {
                    candidate.sourceEntries.forEach((entry) => {
                        groupSourceEntryMap.set(entry.id, entry);
                    });
                });
            }

            return {
                rowKey: getTimesheetRowKey(sectionTitle, row),
                sectionTitle,
                selectedPersons: sectionTitle.startsWith("NORMAL TIMESHEET - ")
                    ? getRowPersons(row)
                    : [],
                day: row.day,
                dateFormatted: row.dateFormatted,
                timeFrom: row.timeFrom,
                timeTo: row.timeTo,
                description:
                    sectionTitle === "R&D TIMESHEET"
                        ? orderRdTimesheetParticipantNames(
                              getRowPersons(row),
                              row
                          ).join(", ")
                        : row.description,
                sourceEntries: row.sourceEntries,
                groupSourceEntries: Array.from(groupSourceEntryMap.values()).sort(
                    compareTimesheetSourceEntriesByTimeThenId
                ),
                previousWorkLocations:
                    workLocationContextByDate[shiftDateByDays(row.date, -1)] ?? {},
                nextWorkLocations:
                    workLocationContextByDate[shiftDateByDays(row.date, 1)] ?? {},
                timesheetRowCalendarDate: row.date,
            };
        },
        [
            timesheetRows,
            selectedSkilledFitters,
            selectedFitterRepresentatives,
            effectiveInvoiceSkilledByDate,
            invoiceSkilledFitterByTimesheetRowKey,
            isSkilledFitterForTimesheetRow,
        ]
    );

    const ALL_DATE_GROUP_DETAIL_BLOCK_KEY = "ALL DATE GROUP DETAIL-total";

    const openTimesheetRowModal = (sectionTitle: string, row: TimesheetRow) => {
        if (!isTimesheetRowInteractive(row)) {
            return;
        }
        const rowKey = getTimesheetRowKey(sectionTitle, row);
        if (
            selectedTimesheetDateGroupPanel?.blockKey ===
                ALL_DATE_GROUP_DETAIL_BLOCK_KEY &&
            timesheetRowSidebarHighlightKey === rowKey
        ) {
            setTimesheetRowSidebarHighlightKey(null);
            setSelectedTimesheetDateGroupPanel((prev) =>
                prev && prev.blockKey === ALL_DATE_GROUP_DETAIL_BLOCK_KEY
                    ? {
                          ...prev,
                          scrollToFullGroupDate: undefined,
                          scrollToFullGroupNonce: undefined,
                      }
                    : prev
            );
            return;
        }
        openTimesheetTotalPanel("ALL DATE GROUP DETAIL", timesheetRows, {
            scrollToFullGroupDate: row.date,
            timesheetSidebarHighlightRowKey: rowKey,
        });
    };

    useEffect(() => {
        setSelectedTimesheetRow((prev) => {
            if (!prev) {
                return prev;
            }
            const rowId = prev.rowKey.slice(prev.sectionTitle.length + 1);
            const row = getTimesheetRowsBySectionTitle(prev.sectionTitle).find(
                (r) => r.rowId === rowId
            );
            if (!row) {
                return prev;
            }
            const next = buildTimesheetRowModalData(prev.sectionTitle, row);
            if (!next) {
                return prev;
            }
            if (
                prev.description === next.description &&
                prev.sourceEntries.length === next.sourceEntries.length &&
                prev.sourceEntries.every((e, i) => {
                    const n = next.sourceEntries[i];
                    return (
                        n &&
                        e.id === n.id &&
                        (e.persons ?? []).join("|") === (n.persons ?? []).join("|")
                    );
                })
            ) {
                return prev;
            }
            return next;
        });
    }, [timesheetRows, buildTimesheetRowModalData]);

    useEffect(() => {
        setSelectedTimesheetDateGroupPanel((prev) => {
            if (!prev) {
                return prev;
            }

            let fullGroupEntries: TimesheetSourceEntryData[];

            if (prev.blockKey === `${prev.sectionTitle}-total`) {
                fullGroupEntries = getFullGroupEntriesForRows(
                    getTimesheetRowsBySectionTitle(prev.sectionTitle)
                );
            } else {
                const blockKeys = prev.blockKey.split("__");
                const fullGroupEntryMap = new Map<number, TimesheetSourceEntryData>();
                blockKeys.forEach((groupKey) => {
                    getTimesheetDateGroupRowsByKey(
                        prev.sectionTitle,
                        groupKey
                    ).forEach((groupRow) => {
                        groupRow.sourceEntries.forEach((entry) => {
                            fullGroupEntryMap.set(entry.id, entry);
                        });
                    });
                });
                fullGroupEntries = Array.from(fullGroupEntryMap.values()).sort(
                    compareTimesheetSourceEntriesByTimeThenId
                );
            }

            const workLocationsByDate =
                buildWorkLocationContextByDate(timesheetRows);
            const same =
                prev.fullGroupEntries.length === fullGroupEntries.length &&
                prev.fullGroupEntries.every((e, i) => {
                    const n = fullGroupEntries[i];
                    return n && isTimesheetSourceEntryPanelSyncEqual(e, n);
                });
            if (same) {
                return prev;
            }
            return {
                ...prev,
                fullGroupEntries,
                workLocationsByDate,
            };
        });
    }, [timesheetRows]);

    const getTimesheetRowStateClass = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const rowKey = getTimesheetRowKey(sectionTitle, row);

        if (selectedTimesheetRow?.rowKey === rowKey) {
            return "bg-blue-100";
        }

        if (timesheetRowSidebarHighlightKey === rowKey) {
            return "bg-blue-100";
        }

        if (hoveredTimesheetRowKey === rowKey) {
            return "bg-blue-50";
        }

        return "";
    };

    const getTimesheetDateGroupStateClass = (
        sectionTitle: string,
        row: TimesheetRow
    ) => {
        const groupKey = getTimesheetDateGroupKey(sectionTitle, row);

        if (selectedTimesheetDateGroupKeys.includes(groupKey)) {
            return "bg-blue-100";
        }

        if (hoveredTimesheetDateGroupKey === groupKey) {
            return "bg-blue-50";
        }

        return "";
    };

    const getTimesheetDateGroupBorderClass = (
        sectionTitle: string,
        row: TimesheetRow,
        cellType: "day" | "date"
    ) => {
        if (!isTimesheetDateGroupSelected(sectionTitle, row)) {
            return "";
        }

        return cellType === "date" ? "relative" : "";
    };

    const getTimesheetDateGroupBorderStyle = (
        sectionTitle: string,
        row: TimesheetRow,
        cellType: "day" | "date"
    ): React.CSSProperties => {
        if (!isTimesheetDateGroupSelected(sectionTitle, row)) {
            return {};
        }

        const shadows = [
            cellType === "day"
                ? "inset 2px 0 0 0 rgb(96 165 250)"
                : "inset -2px 0 0 0 rgb(96 165 250)",
        ];

        if (
            isFirstSelectedTimesheetDateBlockGroup(sectionTitle, row) &&
            isFirstTimesheetDateGroupRow(sectionTitle, row)
        ) {
            shadows.push("inset 0 2px 0 0 rgb(96 165 250)");
        }

        if (
            isLastSelectedTimesheetDateBlockGroup(sectionTitle, row) &&
            isLastTimesheetDateGroupRow(sectionTitle, row)
        ) {
            shadows.push("inset 0 -2px 0 0 rgb(96 165 250)");
        }

        const style: React.CSSProperties = {
            boxShadow: shadows.join(", "),
            transition:
                "box-shadow 520ms ease-out, background-color 220ms ease-out, border-radius 520ms ease-out",
        };

        if (
            isFirstSelectedTimesheetDateBlockGroup(sectionTitle, row) &&
            isFirstTimesheetDateGroupRow(sectionTitle, row)
        ) {
            if (cellType === "day") {
                style.borderTopLeftRadius = "10px";
            } else {
                style.borderTopRightRadius = "10px";
            }
        }

        if (
            isLastSelectedTimesheetDateBlockGroup(sectionTitle, row) &&
            isLastTimesheetDateGroupRow(sectionTitle, row)
        ) {
            if (cellType === "day") {
                style.borderBottomLeftRadius = "10px";
            } else {
                style.borderBottomRightRadius = "10px";
            }
        }

        return style;
    };

    const shouldShowTimesheetDateGroupBadge = (
        sectionTitle: string,
        row: TimesheetRow
    ) =>
        isTimesheetDateGroupSelected(sectionTitle, row) &&
        isFirstTimesheetDateGroupRow(sectionTitle, row) &&
        isFirstSelectedTimesheetDateBlockGroup(sectionTitle, row);

    useEffect(() => {
        if (selectedTimesheetDateGroupKeys.length === 0) return;

        const handlePointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;

            if (
                target.closest('[data-timesheet-date-group-cell="true"]') ||
                target.closest('[data-timesheet-date-group-badge="true"]') ||
                target.closest('[data-timesheet-date-group-panel="true"]') ||
                target.closest("[data-base-modal='true']") ||
                target.closest('[data-app-toast="true"]')
            ) {
                return;
            }

            setSelectedTimesheetDateGroupKeys([]);
            setSelectedTimesheetDateGroupAnchorKey(null);
            setSelectedTimesheetDateGroupPanel(null);
            setTimesheetRowSidebarHighlightKey(null);
        };

        document.addEventListener("mousedown", handlePointerDown);
        return () => document.removeEventListener("mousedown", handlePointerDown);
    }, [selectedTimesheetDateGroupKeys.length]);

    useEffect(() => {
        if (!invoiceDocumentExportOpen) {
            return;
        }
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as Node;
            if (invoiceDocumentExportRef.current?.contains(target)) {
                return;
            }
            if (
                invoicePdfMenuPanelRef.current?.contains(target) ||
                invoicePdfMenuButtonRef.current?.contains(target)
            ) {
                return;
            }
            setInvoiceDocumentExportOpen(false);
            setInvoicePdfMenuOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setInvoiceDocumentExportOpen(false);
                setInvoicePdfMenuOpen(false);
            }
        };
        document.addEventListener("mousedown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [invoiceDocumentExportOpen]);

    useEffect(() => {
        if (!invoicePdfMenuOpen) {
            return;
        }
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as Node;
            if (
                invoicePdfMenuPanelRef.current?.contains(target) ||
                invoicePdfMenuButtonRef.current?.contains(target)
            ) {
                return;
            }
            setInvoicePdfMenuOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setInvoicePdfMenuOpen(false);
            }
        };
        document.addEventListener("mousedown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [invoicePdfMenuOpen]);

    useEffect(() => {
        if (!invoicePdfMenuOpen) {
            setInvoicePdfSelectedIds([]);
        }
    }, [invoicePdfMenuOpen]);

    const startInvoicePdfFileDownloads = useCallback(
        (ids: number[]) => {
            if (ids.length === 0) return;
            setInvoicePdfDownloadNonce((nonce) => nonce + 1);
            setInvoicePdfDownloadIds(ids);
            showSuccess(
                ids.length > 1
                    ? `보고서 ${ids.length}건의 PDF를 생성하고 있습니다.`
                    : "보고서 PDF를 생성하고 있습니다."
            );
        },
        [showSuccess]
    );

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (event.data?.type !== "rtb-report-pdf-download") return;
            const workLogId = Number(event.data.workLogId);
            if (!Number.isFinite(workLogId)) return;
            if (event.data.status === "error") {
                showError(event.data.message ?? "PDF 다운로드에 실패했습니다.");
            }
            setInvoicePdfDownloadIds((prev) =>
                prev.filter((id) => id !== workLogId)
            );
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [showError]);

    const toggleInvoicePdfSelectedId = useCallback((id: number) => {
        setInvoicePdfSelectedIds((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
        );
    }, []);

    const handleInvoicePdfToggleSelectAll = useCallback(() => {
        const allIds = workLogDataList.map((wl) => wl.workLog.id);
        if (allIds.length === 0) return;
        setInvoicePdfSelectedIds((prev) =>
            prev.length === allIds.length ? [] : allIds
        );
    }, [workLogDataList]);

    const handleInvoicePdfDownloadIconClick = useCallback(() => {
        if (invoicePdfSelectedIds.length === 0) {
            showError("다운로드할 보고서를 선택하세요.");
            return;
        }
        invoicePdfDownloadPendingIdsRef.current = [...invoicePdfSelectedIds];
        setInvoicePdfDownloadConfirmOpen(true);
    }, [invoicePdfSelectedIds, showError]);

    const handleConfirmInvoicePdfDownload = useCallback(() => {
        setInvoicePdfDownloadConfirmOpen(false);
        const ids = invoicePdfDownloadPendingIdsRef.current;
        invoicePdfDownloadPendingIdsRef.current = [];
        if (ids.length === 0) return;
        startInvoicePdfFileDownloads(ids);
        setInvoicePdfMenuOpen(false);
        setInvoicePdfSelectedIds([]);
    }, [startInvoicePdfFileDownloads]);

    const handleInvoiceExcelExport = useCallback(async (mode: InvoiceExcelExportMode) => {
        if (invoiceExcelExporting) return;
        if (workLogDataList.length === 0) {
            showError("내보낼 보고서 데이터가 없습니다.");
            return;
        }
        setInvoiceExcelExporting(true);
        try {
            const templateSlug =
                mode === "rnd" ? "rd-invoice" : "normal-invoice";
            const template = await fetchActiveInvoiceExcelTemplateBySlug(
                templateSlug
            );
            if (!template) {
                showError(
                    `선택한 엑셀 양식(${templateSlug})이 없습니다. invoice_excel_templates에서 slug와 is_active를 확인해 주세요.`
                );
                return;
            }
            const templateBuf = await downloadInvoiceExcelTemplateArrayBuffer(
                template.storage_path
            );
            const meta = buildInvoiceExcelMeta(workLogDataList);
            const buildNormalExcelSections = (
                sections: typeof normalTimesheetSectionsByPerson
            ) =>
                sections.map((section) => {
                    const sectionPersonnel = getPersonnelDisplayData(
                        section.key,
                        section.people
                    );
                    return {
                        vessel: shipNameDisplay,
                        workPlace: workPlaceDisplay,
                        engineerNameAndTitle: sectionPersonnel.engineerDisplay,
                        mechanicNamesAndNumbers: sectionPersonnel.mechanicDisplay,
                        departureDisplay: getBoundaryDisplay([section], "departure"),
                        returnDisplay: getBoundaryDisplay([section], "return"),
                        rows: section.rows.map((row) => {
                            const isMealGroupLead =
                                getMealGroupRows(
                                    section.title,
                                    section.key,
                                    section.rows,
                                    row
                                )[0]?.rowId === row.rowId;
                            return {
                                ...row,
                                ...getTimesheetRowDisplayTimeRange(
                                    section.title,
                                    section.key,
                                    section.rows,
                                    row
                                ),
                                description: row.description ?? "",
                                totalMeals: isMealGroupLead
                                    ? getSectionMealGroupData(
                                          section.title,
                                          section.key,
                                          section.rows,
                                          row
                                      ).totalMeals
                                    : 0,
                                highlightRoundedBillableHours:
                                    getInvoiceTimesheetRoundedManualBadgeLabel(
                                        row
                                    ) !== null,
                            };
                        }),
                        comments: resolveTimesheetSectionComments(
                            section,
                            getNormalTimesheetComments(section)
                        ),
                    };
                });

            const buildRdExcelExportData = () => {
                const rows = timesheetRows.map((row) => {
                    const tc = row.timesheetChargeDisplay;
                    const wn = tc?.weekdayNormal ?? row.weekdayNormal;
                    const wa = tc?.weekdayAfter ?? row.weekdayAfter;
                    const wkn = tc?.weekendNormal ?? row.weekendNormal;
                    const wka = tc?.weekendAfter ?? row.weekendAfter;

                    const displayTimes = getTimesheetRowDisplayTimeRange(
                        "R&D TIMESHEET",
                        undefined,
                        timesheetRows,
                        row
                    );
                    return {
                        date: row.date,
                        day: row.hideDayDate ? "" : row.day,
                        dateFormatted: row.hideDayDate ? "" : row.dateFormatted,
                        timeFrom: displayTimes.timeFrom,
                        timeTo: displayTimes.timeTo,
                        totalHours: getTimesheetRowTotalHoursForGrid(row),
                        totalMeals: getSectionMealGroupData(
                            "R&D TIMESHEET",
                            undefined,
                            timesheetRows,
                            row
                        ).totalMeals,
                        weekdayNormal: wn,
                        weekdayAfter: wa,
                        weekendNormal: wkn,
                        weekendAfter: wka,
                        travelWeekday: row.travelWeekday,
                        travelWeekend: row.travelWeekend,
                        summaryLine: formatRdTimesheetRowSummaryLine(row),
                        highlightRoundedBillableHours:
                            getInvoiceTimesheetRoundedManualBadgeLabel(row) !==
                            null,
                    };
                });

                return {
                    vessel: shipNameDisplay,
                    workPlace: workPlaceDisplay,
                    rows,
                    comments: rndTimesheetComments,
                };
            };

            const buildInvoiceExcelSheetInput = (): InvoiceExcelInvoiceSheetInput => {
                const skilledEnglishNames = jobDescriptionPersonnel.engineerPeople
                    .map((person) => getEnglishPersonName(person))
                    .join(", ");
                const fitterEnglishNames = jobDescriptionPersonnel.mechanicPeople
                    .map((person) => getEnglishPersonName(person))
                    .join(", ");
                const skilledSectionLabel = `  1.1 ${
                    invoiceSkilledFitterPeople.length > 1
                        ? "Skilled Fitters"
                        : "Skilled Fitter"
                }${
                    skilledEnglishNames.length > 0
                        ? ` (${skilledEnglishNames})`
                        : ""
                }`;
                const fitterSectionLabel = `  1.2 ${
                    invoiceFitterPeople.length > 1 ? "Fitters" : "Fitter"
                }${
                    fitterEnglishNames.length > 0
                        ? ` (${fitterEnglishNames})`
                        : ""
                }`;

                return {
                    recipientCompany: invoiceRecipientDisplay.companyName,
                    recipientAddressLines: invoiceRecipientDisplay.addressLines,
                    jobInformation: {
                        hullNo: hullNoDisplay,
                        engineType: engineTypeDisplay,
                        workPeriodAndPlace: invoiceWorkPeriodDisplay,
                        workItem: workItemDisplay,
                    },
                    poNumber: poNumberDisplay,
                    invoiceNumber: invoiceNumberDisplay,
                    invoiceDate: invoiceDateDisplay,
                    validity: "14 days",
                    currencyUnit: "EUR",
                    skilledGroup: buildInvoiceExcelManpowerGroupInput(
                        skilledSectionLabel,
                        invoiceSkilledFitterPeople.length,
                        skilledFitterInvoiceSummary,
                        "skilled"
                    ),
                    fitterGroup: buildInvoiceExcelManpowerGroupInput(
                        fitterSectionLabel,
                        invoiceFitterPeople.length,
                        fitterInvoiceSummary,
                        "fitter"
                    ),
                    dailyAllowanceDescription: invoiceDailyAllowanceDescription,
                    dailyAllowanceMealsQty: invoiceMealsTotal,
                    dailyAllowanceUnitPrice: DAILY_ALLOWANCE_MEAL_UNIT_PRICE_EUR,
                    dailyAllowanceLineTotal: invoiceDailyAllowanceLineTotal,
                };
            };

            const buildJobDescriptionExcelSheetInput =
                (): InvoiceExcelJobDescriptionSheetInput => ({
                    shipName: shipNameDisplay,
                    workPlace: workPlaceDisplay,
                    engineerNameAndTitle: jobDescriptionPersonnel.engineerDisplay,
                    mechanicNamesAndNumbers:
                        jobDescriptionPersonnel.mechanicDisplay,
                    workOrderFrom: workOrderFromDisplay,
                    poNumber: poNumberDisplay,
                    departureDisplay: getBoundaryDisplay(
                        getJobDescriptionBoundarySections(mode),
                        "departure"
                    ),
                    returnDisplay: getBoundaryDisplay(
                        getJobDescriptionBoundarySections(mode),
                        "return"
                    ),
                    manPowerLine: formatJobDescriptionManPowerLine(
                        jobDescriptionPersonnel.engineerPeople,
                        jobDescriptionPersonnel.mechanicPeople
                    ),
                    picLine: "Everllence PIC : Mr.",
                });

            const invoiceSheetInput = buildInvoiceExcelSheetInput();
            const jobDescriptionSheetInput = buildJobDescriptionExcelSheetInput();

            const workbook =
                mode === "normal-person" || mode === "normal-date"
                    ? await fillNormalTimesheetInvoiceExcelWorkbook(
                          templateBuf,
                          template.field_mappings,
                          buildNormalExcelSections(
                              mode === "normal-date"
                                  ? normalTimesheetSectionsByDate
                                  : normalTimesheetSectionsByPerson
                          ),
                          invoiceSheetInput,
                          jobDescriptionSheetInput
                      )
                    : mode === "rnd"
                      ? await fillRdTimesheetInvoiceExcelWorkbook(
                            templateBuf,
                            template.field_mappings,
                            buildRdExcelExportData(),
                            invoiceSheetInput,
                            jobDescriptionSheetInput
                        )
                      : await fillInvoiceExcelWorkbook(
                            templateBuf,
                            template.field_mappings,
                            meta,
                            buildInvoiceExcelRowRecords(timesheetRows)
                        );
            const blob = await invoiceExcelWorkbookToBlob(workbook);
            triggerExcelDownload(
                blob,
                buildInvoiceExcelDownloadFilename(
                    workLogDataList,
                    workItemDisplay,
                    invoiceNumberDisplay
                )
            );
            showSuccess("엑셀 파일을 저장했습니다.");
        } catch (e) {
            console.error(e);
            showError(
                e instanceof Error
                    ? e.message
                    : "엑셀 내보내기에 실패했습니다."
            );
        } finally {
            setInvoiceExcelExporting(false);
        }
    }, [
        invoiceExcelExporting,
        workLogDataList,
        timesheetRows,
        normalTimesheetSectionsByPerson,
        normalTimesheetSectionsByDate,
        shipNameDisplay,
        workPlaceDisplay,
        hullNoDisplay,
        engineTypeDisplay,
        workItemDisplay,
        invoiceNumberDisplay,
        poNumberDisplay,
        invoiceWorkPeriodDisplay,
        invoiceDateDisplay,
        invoiceRecipientDisplay,
        invoiceSkilledFitterPeople,
        invoiceFitterPeople,
        skilledFitterInvoiceSummary,
        fitterInvoiceSummary,
        invoiceDailyAllowanceDescription,
        invoiceMealsTotal,
        invoiceDailyAllowanceLineTotal,
        jobDescriptionPersonnel,
        workOrderFromDisplay,
        getBoundaryDisplay,
        getJobDescriptionBoundarySections,
        getNormalTimesheetComments,
        getPersonnelDisplayData,
        getTimesheetRowTotalHoursForGrid,
        formatRdTimesheetRowSummaryLine,
        getMealGroupRows,
        getSectionMealGroupData,
        rndTimesheetComments,
        timesheetCommentOverridesBySectionKey,
        showError,
        showSuccess,
    ]);

    return (
        <div className="flex h-screen bg-white overflow-hidden font-pretendard">
            {invoicePdfDownloadIds.map((pdfWorkLogId) => (
                <iframe
                    key={`${pdfWorkLogId}-${invoicePdfDownloadNonce}`}
                    title={`PDF 다운로드 ${pdfWorkLogId}`}
                    src={`/report/pdf?id=${pdfWorkLogId}&download=file`}
                    className="fixed pointer-events-none border-0"
                    style={{
                        left: "-10000px",
                        top: 0,
                        width: "980px",
                        height: "820px",
                    }}
                    aria-hidden
                />
            ))}
            {/* Overlay - 사이드바가 열려있을 때만 표시 */}
            {sidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-40"
                    onClick={handleSidebarClose}
                />
            )}

            {/* Sidebar - 접기/펼치기 가능 (데스크탑에서도 접기 가능) */}
            <div
                className={`
                    fixed inset-y-0 left-0 z-50
                    w-[260px] max-w-[88vw] lg:max-w-none lg:w-[239px] h-screen shrink-0
                    transform transition-transform duration-300 ease-in-out
                    ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}
                `}
                onClick={(e) => e.stopPropagation()}
            >
                <Sidebar onClose={handleSidebarClose} showCloseOnDesktop={true} />
            </div>

            {/* Main Content */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                <Header
                    title="인보이스 생성"
                    onMenuClick={handleMenuClick}
                    showMenuOnDesktop={true}
                    rightContent={
                        !loading && workLogDataList.length > 0 ? (
                            <div className="flex items-center gap-1.5 md:gap-2">
                                <button
                                    type="button"
                                    onClick={() => void handleSaveInvoiceDraft()}
                                    disabled={invoiceDraftSaving}
                                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50"
                                    title="드래프트 저장"
                                    aria-label="드래프트 저장"
                                    aria-busy={invoiceDraftSaving}
                                >
                                    {invoiceDraftSaving ? (
                                        <span className="text-sm font-bold">
                                            …
                                        </span>
                                    ) : (
                                        <IconSave />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setInvoiceReportsModalOpen(true)}
                                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100"
                                    title="보고서 선택"
                                    aria-label="보고서 선택"
                                >
                                    <IconReportOutline />
                                </button>
                                <div
                                    ref={invoiceDocumentExportRef}
                                    className="flex items-center"
                                >
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setInvoiceDocumentExportOpen(
                                                (open) => {
                                                    if (open) {
                                                        setInvoicePdfMenuOpen(
                                                            false
                                                        );
                                                    }
                                                    return !open;
                                                }
                                            )
                                        }
                                        className={[
                                            "flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100",
                                            invoiceDocumentExportOpen
                                                ? "bg-gray-100"
                                                : null,
                                        ]
                                            .filter(Boolean)
                                            .join(" ")}
                                        title="문서보내기"
                                        aria-label="문서보내기"
                                        aria-expanded={invoiceDocumentExportOpen}
                                    >
                                        <IconExportDocuments />
                                    </button>
                                    <div
                                        className={[
                                            "flex items-center gap-1.5 overflow-hidden transition-[max-width,opacity,margin] duration-300 ease-out md:gap-2",
                                            invoiceDocumentExportOpen
                                                ? "ml-1.5 max-w-[9.5rem] opacity-100 md:ml-2"
                                                : "pointer-events-none max-w-0 opacity-0",
                                        ].join(" ")}
                                        aria-hidden={!invoiceDocumentExportOpen}
                                    >
                                <button
                                    type="button"
                                    disabled={
                                        !invoiceDocumentExportOpen ||
                                        invoiceExcelExporting
                                    }
                                    onClick={() =>
                                        {
                                            setInvoiceExcelModalStep("root");
                                            setInvoiceExcelTemplateModalOpen(true);
                                        }
                                    }
                                    className={[
                                        "h-12 min-w-[3rem] shrink-0 rounded-full border border-gray-200 bg-white px-2.5 text-xs font-bold tracking-tight text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50",
                                    ].join(" ")}
                                    aria-busy={invoiceExcelExporting}
                                    aria-label="인보이스 엑셀 내보내기"
                                    title="엑셀"
                                >
                                    {invoiceExcelExporting ? "…" : "EXL"}
                                </button>
                                <button
                                    ref={invoicePdfMenuButtonRef}
                                    type="button"
                                    disabled={!invoiceDocumentExportOpen}
                                    onClick={() =>
                                        setInvoicePdfMenuOpen((open) => !open)
                                    }
                                    className={[
                                        "h-12 min-w-[3rem] shrink-0 rounded-full border border-gray-200 bg-white px-2.5 text-xs font-bold tracking-tight text-gray-700 transition-colors hover:bg-gray-100 disabled:pointer-events-none disabled:opacity-50",
                                        invoicePdfMenuOpen ? "bg-gray-100" : null,
                                    ]
                                        .filter(Boolean)
                                        .join(" ")}
                                    aria-expanded={invoicePdfMenuOpen}
                                    aria-haspopup="menu"
                                    aria-label="보고서 PDF 목록"
                                    title="PDF"
                                >
                                    PDF
                                </button>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (
                                            selectedTimesheetDateGroupPanel?.blockKey ===
                                            "ALL DATE GROUP DETAIL-total"
                                        ) {
                                            setTimesheetRowSidebarHighlightKey(null);
                                            setSelectedTimesheetDateGroupPanel(null);
                                            return;
                                        }
                                        openTimesheetTotalPanel(
                                            "ALL DATE GROUP DETAIL",
                                            timesheetRows
                                        );
                                    }}
                                    className={[
                                        "h-12 w-12 rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 flex items-center justify-center",
                                        selectedTimesheetDateGroupPanel?.blockKey ===
                                        "ALL DATE GROUP DETAIL-total"
                                            ? "bg-gray-100"
                                            : null,
                                    ]
                                        .filter(Boolean)
                                        .join(" ")}
                                    aria-label="open all date group detail panel"
                                    title="전체 Date Group"
                                >
                                    <svg
                                        viewBox="0 0 24 24"
                                        width="24"
                                        height="24"
                                        className="block shrink-0"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden="true"
                                    >
                                        <rect
                                            x="4"
                                            y="5"
                                            width="16"
                                            height="16"
                                            rx="2"
                                        />
                                        <path d="M8 9h12" />
                                        <path d="M8 13h12" />
                                        <path d="M8 17h12" />
                                        <path d="M6.5 9h.01" />
                                        <path d="M6.5 13h.01" />
                                        <path d="M6.5 17h.01" />
                                    </svg>
                                </button>
                            </div>
                        ) : null
                    }
                />

                {invoicePdfMenuOpen && workLogDataList.length > 0 ? (
                    <div
                        ref={invoicePdfMenuPanelRef}
                        role="menu"
                        className="fixed right-4 top-16 z-[100] w-[min(32.89rem,calc(1.495*(100vw-2rem)))] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-[0_10px_40px_-10px_rgba(15,23,42,0.18),0_2px_8px_-4px_rgba(15,23,42,0.08)] md:top-20"
                    >
                        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-gray-50/80 px-3 py-2.5 sm:px-4 sm:py-3">
                            <p className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                보고서 PDF
                            </p>
                            <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                                <button
                                    type="button"
                                    className={[
                                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors",
                                        workLogDataList.length > 0 &&
                                            invoicePdfSelectedIds.length ===
                                                workLogDataList.length
                                            ? "border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100/90"
                                            : "border-gray-200 bg-white text-gray-800 hover:bg-gray-100",
                                    ]
                                        .filter(Boolean)
                                        .join(" ")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleInvoicePdfToggleSelectAll();
                                    }}
                                    title={
                                        workLogDataList.length > 0 &&
                                        invoicePdfSelectedIds.length ===
                                            workLogDataList.length
                                            ? "전체 해제"
                                            : "전체선택"
                                    }
                                    aria-label={
                                        workLogDataList.length > 0 &&
                                        invoicePdfSelectedIds.length ===
                                            workLogDataList.length
                                            ? "전체 해제"
                                            : "전체선택"
                                    }
                                >
                                    <svg
                                        width="28"
                                        height="18"
                                        viewBox="0 0 32 20"
                                        className="block"
                                        aria-hidden
                                    >
                                        <text
                                            x="16"
                                            y="10"
                                            dominantBaseline="middle"
                                            textAnchor="middle"
                                            fontSize="11"
                                            fontWeight="700"
                                            fontFamily="ui-sans-serif, system-ui, sans-serif"
                                            letterSpacing="0.08em"
                                            fill="currentColor"
                                        >
                                            ALL
                                        </text>
                                    </svg>
                                </button>
                                <button
                                    type="button"
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-800 transition-colors hover:bg-gray-100"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleInvoicePdfDownloadIconClick();
                                    }}
                                    aria-label="선택한 보고서 PDF 다운로드"
                                    title="다운로드"
                                >
                                    <svg
                                        width="18"
                                        height="18"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden
                                    >
                                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                        <polyline points="7 10 12 15 17 10" />
                                        <line x1="12" y1="15" x2="12" y2="3" />
                                    </svg>
                                </button>
                                <button
                                    type="button"
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-800 transition-colors hover:bg-gray-100"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setInvoicePdfMenuOpen(false);
                                    }}
                                    aria-label="닫기"
                                    title="닫기"
                                >
                                    <svg
                                        width="18"
                                        height="18"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden
                                    >
                                        <line x1="18" y1="6" x2="6" y2="18" />
                                        <line x1="6" y1="6" x2="18" y2="18" />
                                    </svg>
                                </button>
                            </div>
                        </div>
                        <ul
                            className="overflow-y-auto py-1"
                            style={{ maxHeight: invoicePdfMenuListMaxHeight }}
                        >
                            {workLogDataList.map((wl, idx) => {
                                const id = wl.workLog.id;
                                const range = aggregateWorkLogEntryDateRange(
                                    wl.entries
                                );
                                const label = formatInvoiceReportTableTitle({
                                    periodStart: range.start,
                                    periodEnd: range.end,
                                    vessel: wl.workLog.vessel,
                                    subject: wl.workLog.subject,
                                    createdAt: wl.workLog.created_at,
                                });
                                const checked = invoicePdfSelectedIds.includes(
                                    id
                                );
                                return (
                                    <li key={`${id}-${idx}`}>
                                        <label
                                            role="menuitem"
                                            className="flex cursor-pointer items-start gap-3 px-4 py-2.5 text-left text-[14px] text-gray-900 transition-colors hover:bg-gray-50"
                                        >
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() =>
                                                    toggleInvoicePdfSelectedId(
                                                        id
                                                    )
                                                }
                                                className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                            />
                                            <span className="min-w-0 flex-1">
                                                {label}
                                            </span>
                                        </label>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ) : null}
                
                {/* Content Area */}
                <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
                    {loading ? (
                        <div className="flex items-center justify-center h-64">
                            <div className="text-gray-500">로딩 중...</div>
                        </div>
                    ) : workLogDataList.length === 0 ? (
                        <div className="flex items-center justify-center h-64">
                            <div className="text-gray-500">보고서를 선택해주세요.</div>
                        </div>
                    ) : (
                        <div className="max-w-full mx-auto">
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                                {/* 좌측: R&D / NORMAL TIMESHEET */}
                                <div className="flex flex-col gap-6">
                                    {/* R&D / NORMAL TIMESHEET (좌측 상단 토글) */}
                                    {timesheetView === "rnd" ? (
                                    <div className="flex flex-col gap-6 bg-white border border-gray-200 rounded-xl p-6">
                                        <div className="flex min-w-0 items-center justify-between gap-3">
                                            <button
                                                type="button"
                                                onClick={() => setTimesheetView("normal")}
                                                className="group -mx-2 flex min-w-0 max-w-full shrink items-center gap-3 rounded-lg px-2 py-1 text-left transition-colors hover:bg-gray-100"
                                                aria-label="switch to normal timesheet"
                                            >
                                                <h2 className="text-3xl font-bold text-black">
                                                    R&amp;D TIMESHEET
                                                </h2>
                                                <span className="shrink-0 text-sm font-semibold text-gray-500 opacity-0 transition-opacity group-hover:opacity-100">
                                                    NORMAL로 전환
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white p-0 text-gray-700 transition-colors hover:bg-gray-100"
                                                aria-pressed={rdTimesheetRowSummaryMode}
                                                aria-label={
                                                    rdTimesheetRowSummaryMode
                                                        ? "참여자 이름 표시로 전환"
                                                        : "참여자 요약 표시로 전환"
                                                }
                                                title={
                                                    rdTimesheetRowSummaryMode
                                                        ? "이름 표시"
                                                        : "요약 표시"
                                                }
                                                onClick={() =>
                                                    setRdTimesheetRowSummaryMode(
                                                        (v) => !v
                                                    )
                                                }
                                            >
                                                <svg
                                                    viewBox="0 0 24 24"
                                                    width="18"
                                                    height="18"
                                                    className="shrink-0"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    aria-hidden="true"
                                                >
                                                    <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                                </svg>
                                            </button>
                                        </div>
                                    
                                    {/* Job Information Table */}
                                    <div className="flex flex-col gap-4 mb-6">
                                        <div className="border border-gray-300 rounded overflow-hidden">
                                            <table className="w-full text-sm border-collapse">
                                                <thead className="bg-gray-100">
                                                    <tr>
                                                        <th className="px-4 py-3 text-left font-semibold text-gray-900 border-b border-gray-300">SHIP NAME</th>
                                                        <th className="px-4 py-3 text-left font-semibold text-gray-900 border-b border-l border-gray-300">WORK PLACE</th>
                                                        <th className="px-4 py-3 text-left font-semibold text-gray-900 border-b border-l border-gray-300">Work order from</th>
                                                        <th className="px-4 py-3 text-left font-semibold text-gray-900 border-b border-l border-gray-300">P O No.</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 border-b border-gray-300">
                                                            {shipNameDisplay}
                                                        </td>
                                                        <td className="px-4 py-2 text-gray-900 border-b border-l border-gray-300">
                                                            {workPlaceDisplay}
                                                        </td>
                                                        <td className="px-4 py-2 text-gray-900 border-b border-l border-gray-300">
                                                            {workOrderFromDisplay}
                                                        </td>
                                                        <td className="border-b border-l border-gray-300 px-4 py-2 text-gray-900">
                                                            {invoiceInlineEditField ===
                                                            "rdTimesheetPoNumber" ? (
                                                                renderInvoiceInlineEditInput({
                                                                    className:
                                                                        "w-full rounded-md border border-blue-300 bg-white px-2 py-1 text-sm text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20",
                                                                })
                                                            ) : (
                                                                <div className="group flex items-center justify-between gap-2">
                                                                    <span>
                                                                        {poNumberDisplay ||
                                                                            "—"}
                                                                    </span>
                                                                    <button
                                                                        type="button"
                                                                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                                                                        onClick={() =>
                                                                            startInvoiceInlineEdit(
                                                                                "rdTimesheetPoNumber",
                                                                                poNumberDisplay,
                                                                                ""
                                                                            )
                                                                        }
                                                                        aria-label="P.O No. 수정"
                                                                    >
                                                                        <IconEdit className="h-4 w-4" />
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </td>
                                                    </tr>
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                
                                    {/* Hours Logging Table */}
                                <div className="flex flex-col gap-4">
                                    <div className="border border-gray-300 rounded overflow-hidden">
                                        <table className="w-full table-fixed text-[11px] min-w-full border-collapse">
                                            <colgroup>
                                                <col className="w-[56px]" />
                                                <col className="w-[68px]" />
                                                <col className="w-[52px]" />
                                                <col className="w-[52px]" />
                                                <col className="w-[56px]" />
                                                <col className="w-[74px]" />
                                                <col className="w-[74px]" />
                                                <col className="w-[74px]" />
                                                <col className="w-[82px]" />
                                                <col className="w-[66px]" />
                                                <col className="w-[76px]" />
                                                <col className="w-[88px]" />
                                            </colgroup>
                                            <thead className="bg-gray-100">
                                                {/* 1행: Indication of date & time / Total Hours / Split of Hours / Meals & 숙박 */}
                                                <tr>
                                                    <th colSpan={4} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-r border-gray-300">
                                                        Indication of date &amp; time
                                                    </th>
                                                    <th rowSpan={3} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-r border-gray-300 leading-tight">
                                                        Total
                                                        <br />
                                                        Hours
                                                    </th>
                                                    <th colSpan={6} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-r border-gray-300">
                                                        Split of Hours
                                                    </th>
                                                    <th rowSpan={3} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-gray-300 leading-tight">
                                                        Meals
                                                        <br />
                                                        &amp;
                                                        <br />
                                                        숙박
                                                    </th>
                                                </tr>
                                                {/* 2행: Year/Day/Date/Time From/Time To + 상위 그룹 헤더 */}
                                                <tr>
                                                    <th className="px-1 py-2 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                        Year
                                                    </th>
                                                    <th className="px-1 py-2 text-center font-medium text-gray-900 bg-white border-b border-r border-gray-300">
                                                        2026
                                                    </th>
                                                    <th rowSpan={2} className="px-1 py-2 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Time
                                                        <br />
                                                        From
                                                    </th>
                                                    <th rowSpan={2} className="px-1 py-2 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Time
                                                        <br />
                                                        To
                                                    </th>
                                                    <th colSpan={2} className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Weekdays
                                                        <br />
                                                        (with in normal working
                                                        <br />
                                                        hours,
                                                        <br />
                                                        08:00 to 17:00)
                                                    </th>
                                                    <th colSpan={2} className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Saturday, Sunday, and
                                                        <br />
                                                        local holidays
                                                    </th>
                                                    <th colSpan={2} className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Travel
                                                        <br />
                                                        Hours**
                                                    </th>
                                                </tr>
                                                {/* 3행: Day/Date 하위 헤더 + Split of Hours 하위 라벨 */}
                                                <tr>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                        Day
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                        Date
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Normal
                                                        <br />
                                                        Working
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        After Normal
                                                        <br />
                                                        Working
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Normal
                                                        <br />
                                                        Working
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        After Normal
                                                        <br />
                                                        Working
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                        Weekday
                                                    </th>
                                                    <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                        Weekend
                                                        <br />
                                                        / Holiday
                                                    </th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {timesheetRows.map((row) => (
                                                    <React.Fragment key={row.rowId}>
                                                        <tr
                                                            className="border-b border-gray-300"
                                                        >
                                                            <td
                                                                rowSpan={2}
                                                                className={`px-2 py-2 text-center border-r border-gray-300 cursor-pointer transition-colors duration-200 ${getTimesheetDateGroupStateClass("R&D TIMESHEET", row)} ${getTimesheetDateGroupBorderClass("R&D TIMESHEET", row, "day")}`}
                                                                style={getTimesheetDateGroupBorderStyle("R&D TIMESHEET", row, "day")}
                                                                {...getTimesheetDateHoverCellProps("R&D TIMESHEET", row)}
                                                                {...getTimesheetDateSelectCellProps("R&D TIMESHEET", row)}
                                                            >
                                                                {row.hideDayDate ? "" : row.day}
                                                            </td>
                                                            <td
                                                                rowSpan={2}
                                                                className={`px-2 py-2 text-center border-r border-gray-300 cursor-pointer transition-colors duration-200 ${getTimesheetDateGroupStateClass("R&D TIMESHEET", row)} ${getTimesheetDateGroupBorderClass("R&D TIMESHEET", row, "date")}`}
                                                                style={getTimesheetDateGroupBorderStyle("R&D TIMESHEET", row, "date")}
                                                                {...getTimesheetDateHoverCellProps("R&D TIMESHEET", row)}
                                                                {...getTimesheetDateSelectCellProps("R&D TIMESHEET", row)}
                                                            >
                                                                {shouldShowTimesheetDateGroupBadge(
                                                                    "R&D TIMESHEET",
                                                                    row
                                                                ) && (
                                                                    <button
                                                                        type="button"
                                                                        data-timesheet-date-group-badge="true"
                                                                        className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white shadow-sm hover:bg-blue-700"
                                                                        onClick={(event) => {
                                                                            event.stopPropagation();
                                                                            openTimesheetDateGroupPanel(
                                                                                "R&D TIMESHEET",
                                                                                row
                                                                            );
                                                                        }}
                                                                        aria-label="open date group detail"
                                                                    >
                                                                        i
                                                                    </button>
                                                                )}
                                                                {row.hideDayDate ? "" : row.dateFormatted}
                                                            </td>
                                                            <td rowSpan={2} className={`px-2 py-2 text-center border-r border-gray-300 cursor-pointer ${getTimesheetRowStateClass("R&D TIMESHEET", row)}`} {...getTimesheetInteractiveCellProps("R&D TIMESHEET", row)}>
                                                                <span className={getTimesheetChangedValueTextClass(getTimesheetRowChangedFlags(row).timeFrom, row.timeFrom)}>{getTimesheetRowDisplayTimeRange("R&D TIMESHEET", undefined, timesheetRows, row).timeFrom}</span>
                                                            </td>
                                                            <td rowSpan={2} className={`px-2 py-2 text-center border-r border-gray-300 cursor-pointer ${getTimesheetRowStateClass("R&D TIMESHEET", row)}`} {...getTimesheetInteractiveCellProps("R&D TIMESHEET", row)}>
                                                                <span className={getTimesheetChangedValueTextClass(getTimesheetRowChangedFlags(row).timeTo, row.timeTo)}>{getTimesheetRowDisplayTimeRange("R&D TIMESHEET", undefined, timesheetRows, row).timeTo}</span>
                                                            </td>
                                                            <td rowSpan={2} className={`px-2 py-2 text-center border-r border-gray-300 font-bold cursor-pointer ${getTimesheetRowStateClass("R&D TIMESHEET", row)}`} {...getTimesheetInteractiveCellProps("R&D TIMESHEET", row)}>
                                                                <span className={getTimesheetChangedValueTextClass(getTimesheetRowChangedFlags(row).totalHours, String(getTimesheetRowTotalHoursForGrid(row)))}>{getTimesheetRowTotalHoursForGrid(row)}</span>
                                                            </td>
                                                            {renderSplitHoursCells(
                                                                row,
                                                                "R&D TIMESHEET",
                                                                "px-2 py-2"
                                                            )}
                                                            {renderMealsCell(
                                                                "R&D TIMESHEET",
                                                                undefined,
                                                                timesheetRows,
                                                                row,
                                                                "px-2 py-2"
                                                            )}
                                                        </tr>
                                                        <tr
                                                            className="border-b border-gray-300"
                                                        >
                                                            <td colSpan={7} className={`px-2 py-1 text-left text-xs text-gray-600 cursor-pointer ${getTimesheetRowStateClass("R&D TIMESHEET", row)}`} {...getTimesheetInteractiveCellProps("R&D TIMESHEET", row)}>
                                                                {rdTimesheetRowSummaryMode ? (
                                                                    <span>
                                                                        {formatRdTimesheetRowSummaryLine(
                                                                            row
                                                                        )}
                                                                    </span>
                                                                ) : (
                                                                    (() => {
                                                                        const replaced =
                                                                            getReplacedRemarkPersonNamesForRow(
                                                                                row
                                                                            );
                                                                        const lodgingSettled =
                                                                            getLodgingSettledPersonNamesForRow(
                                                                                row
                                                                            );
                                                                        return orderRdTimesheetParticipantNames(
                                                                            getRowPersons(
                                                                                row
                                                                            ),
                                                                            row
                                                                        ).map(
                                                                            (
                                                                                person,
                                                                                idx
                                                                            ) => (
                                                                                <React.Fragment
                                                                                    key={`${row.rowId}-rd-desc-${idx}`}
                                                                                >
                                                                                    {idx >
                                                                                    0 ? (
                                                                                        <span className="text-gray-500">
                                                                                            ,{" "}
                                                                                        </span>
                                                                                    ) : null}
                                                                                    <span
                                                                                        className={
                                                                                            [
                                                                                                replaced.has(
                                                                                                    person
                                                                                                )
                                                                                                    ? "inline-block rounded border border-blue-500 px-1 py-0.5 font-bold text-blue-700"
                                                                                                    : "",
                                                                                                lodgingSettled.has(
                                                                                                    person
                                                                                                )
                                                                                                    ? "text-gray-400 line-through decoration-gray-500 decoration-2"
                                                                                                    : "",
                                                                                                isSkilledFitterForTimesheetRow(
                                                                                                    row,
                                                                                                    person
                                                                                                )
                                                                                                    ? "font-bold text-gray-900"
                                                                                                    : "",
                                                                                            ]
                                                                                                .filter(Boolean)
                                                                                                .join(" ")
                                                                                        }
                                                                                    >
                                                                                        {
                                                                                            person
                                                                                        }
                                                                                    </span>
                                                                                </React.Fragment>
                                                                            )
                                                                        );
                                                                    })()
                                                                )}
                                                            </td>
                                                        </tr>
                                                    </React.Fragment>
                                                ))}
                                                {/* Total Row */}
                                                {timesheetRows.length > 0 && (
                                                        <tr className="bg-gray-100 font-semibold">
                                                            <td
                                                                colSpan={4}
                                                                className="px-2 py-2 text-center border-r border-gray-300 cursor-pointer transition-colors hover:bg-blue-50"
                                                                onClick={() =>
                                                                    openTimesheetTotalPanel(
                                                                        "R&D TIMESHEET",
                                                                        timesheetRows
                                                                    )
                                                                }
                                                            >
                                                                Total
                                                            </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + getTimesheetRowTotalHoursForGrid(row), 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekdayNormal"), 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekdayAfter"), 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekendNormal"), 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekendAfter"), 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + row.travelWeekday, 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                            {Math.round(timesheetRows.reduce((sum, row) => sum + row.travelWeekend, 0) * 10) / 10}
                                                        </td>
                                                        <td className="px-0 py-2 text-center font-bold">
                                                            <div className="flex min-h-[20px] w-full items-stretch">
                                                                <div className="flex min-w-0 flex-1 items-center justify-center border-r border-gray-200 px-0.5">
                                                                    {getSectionMealsTotal(
                                                                        "R&D TIMESHEET",
                                                                        undefined,
                                                                        timesheetRows
                                                                    )}
                                                                </div>
                                                                {(() => {
                                                                    const lodgingTotal =
                                                                        getSectionLodgingArrivalTotal(
                                                                            "R&D TIMESHEET",
                                                                            undefined,
                                                                            timesheetRows
                                                                        );
                                                                    return (
                                                                        <div
                                                                            className={`flex min-w-0 flex-1 items-center justify-center px-0.5 tabular-nums ${
                                                                                lodgingTotal > 0
                                                                                    ? "font-semibold text-gray-900"
                                                                                    : "text-gray-400"
                                                                            }`}
                                                                        >
                                                                            {lodgingTotal}
                                                                        </div>
                                                                    );
                                                                })()}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                            </div>
                                            <div className="text-sm text-gray-700">
                                                {renderTimesheetCommentsBlock(
                                                    rndTimesheetSection,
                                                    rndTimesheetAutoComments
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    ) : (() => {
                                    const normalTimesheetSections =
                                        normalTimesheetGrouping === "date"
                                            ? normalTimesheetSectionsByDate
                                            : normalTimesheetSectionsByPerson;
                                    const total = normalTimesheetSections.length;
                                    const safeIndex =
                                        total === 0
                                            ? 0
                                            : Math.min(
                                                  Math.max(normalTimesheetIndex, 0),
                                                  total - 1
                                              );
                                    const section =
                                        total === 0 ? null : normalTimesheetSections[safeIndex];
                                    const sectionAutoComments = section
                                        ? getNormalTimesheetComments(section)
                                        : [];

                                    return (
                                    <div className="flex flex-col gap-4 bg-white border border-gray-200 rounded-xl p-6">
                                        <div className="flex items-center justify-between gap-3">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTimesheetView("rnd");
                                                    setSelectedTimesheetDateGroupPanel(
                                                        null
                                                    );
                                                }}
                                                className="group -mx-2 flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 text-left transition-colors hover:bg-gray-100"
                                                aria-label="switch to rnd timesheet"
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <h2 className="truncate text-3xl font-bold text-black">
                                                        {section
                                                            ? `${
                                                                  normalTimesheetGrouping ===
                                                                  "person"
                                                                      ? "인원별"
                                                                      : "날짜별"
                                                              } TIMESHEET - ${getNormalTimesheetSheetLetter(
                                                                  section.title
                                                              )}`
                                                            : "TIMESHEET"}
                                                        {total > 0 ? (
                                                            <span className="whitespace-nowrap text-3xl font-bold tabular-nums text-gray-800">
                                                                {" "}
                                                                ({safeIndex + 1}/{total})
                                                            </span>
                                                        ) : null}
                                                    </h2>
                                                </div>
                                                <span className="shrink-0 text-sm font-semibold text-gray-500 opacity-0 transition-opacity group-hover:opacity-100">
                                                    R&amp;D로 전환
                                                </span>
                                            </button>

                                            <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setNormalTimesheetGrouping((prev) =>
                                                                prev === "person"
                                                                    ? "date"
                                                                    : "person"
                                                            );
                                                            setNormalTimesheetIndex(0);
                                                        }}
                                                        className="h-9 w-9 rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100"
                                                        aria-label={
                                                            normalTimesheetGrouping === "person"
                                                                ? "switch to date grouped normal timesheet"
                                                                : "switch to person grouped normal timesheet"
                                                        }
                                                        title={
                                                            normalTimesheetGrouping === "person"
                                                                ? "날짜별 보기"
                                                                : "인원별 보기"
                                                        }
                                                    >
                                                        {normalTimesheetGrouping === "person" ? (
                                                            <svg
                                                                viewBox="0 0 24 24"
                                                                width="18"
                                                                height="18"
                                                                className="mx-auto"
                                                                fill="currentColor"
                                                                aria-hidden="true"
                                                            >
                                                                <path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5Z" />
                                                            </svg>
                                                        ) : (
                                                            <svg
                                                                viewBox="0 0 24 24"
                                                                width="18"
                                                                height="18"
                                                                className="mx-auto block"
                                                                fill="none"
                                                                stroke="currentColor"
                                                                strokeWidth="2"
                                                                strokeLinecap="round"
                                                                strokeLinejoin="round"
                                                                aria-hidden="true"
                                                            >
                                                                <rect x="4" y="5" width="16" height="15" rx="2" />
                                                                <path d="M8 3v4M16 3v4M4 10h16" />
                                                            </svg>
                                                        )}
                                                    </button>
                                                    {total > 1 ? (
                                                        <>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setNormalTimesheetIndex((prev) =>
                                                                Math.max(0, prev - 1)
                                                            )
                                                        }
                                                        disabled={safeIndex <= 0}
                                                        className="h-9 w-9 rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-white"
                                                        aria-label="previous normal timesheet"
                                                    >
                                                        ←
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setNormalTimesheetIndex((prev) =>
                                                                Math.min(total - 1, prev + 1)
                                                            )
                                                        }
                                                        disabled={safeIndex >= total - 1}
                                                        className="h-9 w-9 rounded-full border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-white"
                                                        aria-label="next normal timesheet"
                                                    >
                                                        →
                                                    </button>
                                                        </>
                                                    ) : null}
                                                </div>
                                        </div>

                                        {section ? (
                                            <>

                                                    <div className="grid grid-cols-4 gap-4">
                                                        {(() => {
                                                            const sectionPersonnel =
                                                                getPersonnelDisplayData(
                                                                    section.key,
                                                                    section.people
                                                                );

                                                            return (
                                                                <>
                                                                    <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                                                        <div className="text-xs font-semibold text-gray-700 mb-2">SHIP NAME</div>
                                                                        <div className="text-sm text-gray-900">{shipNameDisplay}</div>
                                                                    </div>
                                                                    {renderEditablePersonnelCard(
                                                                        "Engineer Name and Title",
                                                                        sectionPersonnel.engineerDisplay,
                                                                        section.key,
                                                                        section.title,
                                                                        "engineer",
                                                                        section.people
                                                                    )}
                                                                    <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                                                        <div className="text-xs font-semibold text-gray-700 mb-2">Work Order From</div>
                                                                        <div className="text-sm text-gray-900">{workOrderFromDisplay}</div>
                                                                    </div>
                                                                    <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                                                        <div className="text-xs font-semibold text-gray-700 mb-2">Departure date &amp; time, from place</div>
                                                                        <div className="text-sm text-gray-900">
                                                                            {getBoundaryDisplay([section], "departure")}
                                                                        </div>
                                                                    </div>
                                                                    <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                                                        <div className="text-xs font-semibold text-gray-700 mb-2">WORK PLACE</div>
                                                                        <div className="text-sm text-gray-900">{workPlaceDisplay}</div>
                                                                    </div>
                                                                    {renderEditablePersonnelCard(
                                                                        "Mechanic names and numbers",
                                                                        sectionPersonnel.mechanicDisplay,
                                                                        section.key,
                                                                        section.title,
                                                                        "mechanic",
                                                                        section.people
                                                                    )}
                                                                    {renderEditableInvoiceCard(
                                                                        "timesheetPoNumber",
                                                                        "P.O No.",
                                                                        poNumberDisplay,
                                                                        ""
                                                                    )}
                                                                    <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                                                        <div className="text-xs font-semibold text-gray-700 mb-2">Return date &amp; time, to place</div>
                                                                        <div className="text-sm text-gray-900">
                                                                            {getBoundaryDisplay([section], "return")}
                                                                        </div>
                                                                    </div>
                                                                </>
                                                            );
                                                        })()}
                                                    </div>

                                                    <div className="flex flex-col gap-4">
                                                        <div className="border border-gray-300 rounded overflow-hidden">
                                                            <table className="w-full table-fixed text-[11px] min-w-full border-collapse">
                                                                <colgroup>
                                                                    <col className="w-[56px]" />
                                                                    <col className="w-[68px]" />
                                                                    <col className="w-[52px]" />
                                                                    <col className="w-[52px]" />
                                                                    <col className="w-[56px]" />
                                                                    <col className="w-[74px]" />
                                                                    <col className="w-[74px]" />
                                                                    <col className="w-[74px]" />
                                                                    <col className="w-[82px]" />
                                                                    <col className="w-[66px]" />
                                                                    <col className="w-[76px]" />
                                                                    <col className="w-[88px]" />
                                                                </colgroup>
                                                                <thead className="bg-gray-100">
                                                                    <tr>
                                                                        <th colSpan={4} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-r border-gray-300">
                                                                            Indication of date &amp; time
                                                                        </th>
                                                                        <th rowSpan={3} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-r border-gray-300 leading-tight">
                                                                            Total<br />Hours
                                                                        </th>
                                                                        <th colSpan={6} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-r border-gray-300">
                                                                            Split of Hours
                                                                        </th>
                                                                        <th rowSpan={3} className="px-1 py-2 text-center font-semibold text-gray-900 border-b border-gray-300 leading-tight">
                                                                            Meals
                                                                            <br />
                                                                            &amp;
                                                                            <br />
                                                                            숙박
                                                                        </th>
                                                                    </tr>
                                                                    <tr>
                                                                        <th className="px-1 py-2 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                                            Year
                                                                        </th>
                                                                        <th className="px-1 py-2 text-center font-medium text-gray-900 bg-white border-b border-r border-gray-300">
                                                                            {section.rows.length > 0 ? section.rows[0].date.split("-")[0] : new Date().getFullYear()}
                                                                        </th>
                                                                        <th rowSpan={2} className="px-1 py-2 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Time<br />From
                                                                        </th>
                                                                        <th rowSpan={2} className="px-1 py-2 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Time<br />To
                                                                        </th>
                                                                        <th colSpan={2} className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Weekdays<br />(with in normal working<br />hours,<br />08:00 to 17:00)
                                                                        </th>
                                                                        <th colSpan={2} className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Saturday, Sunday, and<br />local holidays
                                                                        </th>
                                                                        <th colSpan={2} className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Travel<br />Hours**
                                                                        </th>
                                                                    </tr>
                                                                    <tr>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                                            Day
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                                            Date
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Normal<br />Working
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            After Normal<br />Working
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Normal<br />Working
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            After Normal<br />Working
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300">
                                                                            Weekday
                                                                        </th>
                                                                        <th className="px-1 py-1 text-center font-medium text-gray-700 border-b border-r border-gray-300 leading-tight">
                                                                            Weekend<br />/ Holiday
                                                                        </th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {section.rows.map((row) => (
                                                                        <tr
                                                                            key={row.rowId}
                                                                            className="border-b border-gray-300"
                                                                        >
                                                                            <td
                                                                                className={`px-2 py-3 text-center border-r border-gray-300 cursor-pointer transition-colors duration-200 ${getTimesheetDateGroupStateClass(section.title, row)} ${getTimesheetDateGroupBorderClass(section.title, row, "day")}`}
                                                                                style={getTimesheetDateGroupBorderStyle(section.title, row, "day")}
                                                                                {...getTimesheetDateHoverCellProps(section.title, row)}
                                                                                {...getTimesheetDateSelectCellProps(section.title, row)}
                                                                            >
                                                                                {row.hideDayDate ? "" : row.day}
                                                                            </td>
                                                                            <td
                                                                                className={`px-2 py-3 text-center border-r border-gray-300 cursor-pointer transition-colors duration-200 ${getTimesheetDateGroupStateClass(section.title, row)} ${getTimesheetDateGroupBorderClass(section.title, row, "date")}`}
                                                                                style={getTimesheetDateGroupBorderStyle(section.title, row, "date")}
                                                                                {...getTimesheetDateHoverCellProps(section.title, row)}
                                                                                {...getTimesheetDateSelectCellProps(section.title, row)}
                                                                            >
                                                                                {shouldShowTimesheetDateGroupBadge(
                                                                                    section.title,
                                                                                    row
                                                                                ) && (
                                                                                    <button
                                                                                        type="button"
                                                                                        data-timesheet-date-group-badge="true"
                                                                                        className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white shadow-sm hover:bg-blue-700"
                                                                                        onClick={(event) => {
                                                                                            event.stopPropagation();
                                                                                            openTimesheetDateGroupPanel(
                                                                                                section.title,
                                                                                                row
                                                                                            );
                                                                                        }}
                                                                                        aria-label="open date group detail"
                                                                                    >
                                                                                        i
                                                                                    </button>
                                                                                )}
                                                                                {row.hideDayDate ? "" : row.dateFormatted}
                                                                            </td>
                                                                            <td className={`px-2 py-3 text-center border-r border-gray-300 cursor-pointer ${getTimesheetRowStateClass(section.title, row)}`} {...getTimesheetInteractiveCellProps(section.title, row)}>
                                                                                <span className={getTimesheetChangedValueTextClass(getTimesheetRowChangedFlags(row).timeFrom, row.timeFrom)}>{getTimesheetRowDisplayTimeRange(section.title, section.key, section.rows, row).timeFrom}</span>
                                                                            </td>
                                                                            <td className={`px-2 py-3 text-center border-r border-gray-300 cursor-pointer ${getTimesheetRowStateClass(section.title, row)}`} {...getTimesheetInteractiveCellProps(section.title, row)}>
                                                                                <span className={getTimesheetChangedValueTextClass(getTimesheetRowChangedFlags(row).timeTo, row.timeTo)}>{getTimesheetRowDisplayTimeRange(section.title, section.key, section.rows, row).timeTo}</span>
                                                                            </td>
                                                                            <td className={`px-2 py-3 text-center border-r border-gray-300 font-bold cursor-pointer ${getTimesheetRowStateClass(section.title, row)}`} {...getTimesheetInteractiveCellProps(section.title, row)}>
                                                                                <span className={getTimesheetChangedValueTextClass(getTimesheetRowChangedFlags(row).totalHours, String(getTimesheetRowTotalHoursForGrid(row)))}>{getTimesheetRowTotalHoursForGrid(row)}</span>
                                                                            </td>
                                                                            {renderSplitHoursCells(
                                                                                row,
                                                                                section.title,
                                                                                "px-2 py-3"
                                                                            )}
                                                                            {renderMealsCell(
                                                                                section.title,
                                                                                section.key,
                                                                                section.rows,
                                                                                row,
                                                                                "px-2 py-3"
                                                                            )}
                                                                        </tr>
                                                                    ))}
                                                                    {section.rows.length > 0 && (
                                                                        <tr className="bg-gray-100 font-semibold">
                                                                            <td
                                                                                colSpan={4}
                                                                                className="px-2 py-2 text-center border-r border-gray-300 cursor-pointer transition-colors hover:bg-blue-50"
                                                                                onClick={() =>
                                                                                    openTimesheetTotalPanel(
                                                                                        section.title,
                                                                                        section.rows
                                                                                    )
                                                                                }
                                                                            >
                                                                                Total
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + getTimesheetRowTotalHoursForGrid(row), 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekdayNormal"), 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekdayAfter"), 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekendNormal"), 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + getTimesheetRowChargeBucketForFooter(row, "weekendAfter"), 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + row.travelWeekday, 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-2 py-2 text-center border-r border-gray-300 font-bold">
                                                                                {Math.round(section.rows.reduce((sum, row) => sum + row.travelWeekend, 0) * 10) / 10}
                                                                            </td>
                                                                            <td className="px-0 py-2 text-center font-bold">
                                                                                <div className="flex min-h-[20px] w-full items-stretch">
                                                                                    <div className="flex min-w-0 flex-1 items-center justify-center border-r border-gray-200 px-0.5">
                                                                                        {getSectionMealsTotal(
                                                                                            section.title,
                                                                                            section.key,
                                                                                            section.rows
                                                                                        )}
                                                                                    </div>
                                                                                    {(() => {
                                                                                        const lodgingTotal =
                                                                                            getSectionLodgingArrivalTotal(
                                                                                                section.title,
                                                                                                section.key,
                                                                                                section.rows
                                                                                            );
                                                                                        return (
                                                                                            <div
                                                                                                className={`flex min-w-0 flex-1 items-center justify-center px-0.5 tabular-nums ${
                                                                                                    lodgingTotal > 0
                                                                                                        ? "font-semibold text-gray-900"
                                                                                                        : "text-gray-400"
                                                                                                }`}
                                                                                            >
                                                                                                {lodgingTotal}
                                                                                            </div>
                                                                                        );
                                                                                    })()}
                                                                                </div>
                                                                            </td>
                                                                        </tr>
                                                                    )}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                        <div className="text-sm text-gray-700">
                                                            {section
                                                                ? renderTimesheetCommentsBlock(
                                                                      section,
                                                                      sectionAutoComments
                                                                  )
                                                                : null}
                                                        </div>
                                                    </div>
                                            </>
                                        ) : (
                                            <div className="text-sm text-gray-500">
                                                표시할 타임시트가 없습니다.
                                            </div>
                                        )}
                                    </div>
                                    );
                                    })()}
                            </div>

                            {/* 우측: JOB DESCRIPTION(상단) + INVOICE */}
                            <div className="flex flex-col gap-6">
                                {/* JOB DESCRIPTION 섹션 */}
                                <div className="flex flex-col gap-4 bg-white border border-gray-200 rounded-xl p-6">
                                    <h2 className="text-3xl font-bold text-black mb-2">JOB DESCRIPTION</h2>
                                    <div className="grid grid-cols-4 gap-4">
                                        {/* Row 1 - Card 1: SHIP NAME */}
                                        <div
                                            className={`group relative rounded-lg border border-gray-200 bg-white p-4 transition-shadow ${
                                                invoiceInlineEditField ===
                                                "shipName"
                                                    ? "shadow-sm ring-1 ring-blue-200"
                                                    : "hover:shadow-sm hover:ring-1 hover:ring-blue-200"
                                            }`}
                                        >
                                            {invoiceInlineEditField ===
                                            "shipName" ? null : (
                                                <button
                                                    type="button"
                                                    className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                                                    onClick={() =>
                                                        startInvoiceInlineEdit(
                                                            "shipName",
                                                            shipNameDisplay,
                                                            vesselBase
                                                        )
                                                    }
                                                    aria-label="SHIP NAME 수정"
                                                >
                                                    <IconEdit className="h-4 w-4" />
                                                </button>
                                            )}
                                            <div className="mb-2 pr-10 text-xs font-semibold text-gray-700">
                                                SHIP NAME
                                            </div>
                                            {invoiceInlineEditField ===
                                            "shipName" ? (
                                                renderInvoiceInlineEditInput({
                                                    className:
                                                        "w-full rounded-md border border-blue-300 bg-white px-2 py-1.5 text-sm text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20",
                                                })
                                            ) : (
                                                <div className="text-sm text-gray-900">
                                                    {shipNameDisplay || "—"}
                                                </div>
                                            )}
                                        </div>
                                        {/* Row 1 - Card 2: Engineer Name and Title */}
                                        {renderEditablePersonnelCard(
                                            "Engineer Name and Title",
                                            jobDescriptionPersonnel.engineerDisplay,
                                            "JOB_DESCRIPTION",
                                            "JOB DESCRIPTION",
                                            "engineer",
                                            allTimesheetPeople
                                        )}
                                        {/* Row 1 - Card 3: Work Order From */}
                                        <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                            <div className="text-xs font-semibold text-gray-700 mb-2">Work Order From</div>
                                            <div className="text-sm text-gray-900">{workOrderFromDisplay}</div>
                                        </div>
                                        {/* Row 1 - Card 4: Departure date & time, from place */}
                                        <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                            <div className="text-xs font-semibold text-gray-700 mb-2">Departure date & time, from place</div>
                                            <div className="text-sm text-gray-900">{jobDescriptionDepartureDisplay}</div>
                                        </div>
                                        {/* Row 2 - Card 5: WORK PLACE */}
                                        <div
                                            className={`group relative rounded-lg border border-gray-200 bg-white p-4 transition-shadow ${
                                                invoiceInlineEditField ===
                                                "workPlace"
                                                    ? "shadow-sm ring-1 ring-blue-200"
                                                    : "hover:shadow-sm hover:ring-1 hover:ring-blue-200"
                                            }`}
                                        >
                                            {invoiceInlineEditField ===
                                            "workPlace" ? null : (
                                                <button
                                                    type="button"
                                                    className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                                                    onClick={() =>
                                                        startInvoiceInlineEdit(
                                                            "workPlace",
                                                            workPlaceDisplay,
                                                            workPlaceBase
                                                        )
                                                    }
                                                    aria-label="WORK PLACE 수정"
                                                >
                                                    <IconEdit className="h-4 w-4" />
                                                </button>
                                            )}
                                            <div className="mb-2 pr-10 text-xs font-semibold text-gray-700">
                                                WORK PLACE
                                            </div>
                                            {invoiceInlineEditField ===
                                            "workPlace" ? (
                                                renderInvoiceInlineEditInput({
                                                    className:
                                                        "w-full rounded-md border border-blue-300 bg-white px-2 py-1.5 text-sm text-gray-900 shadow-sm outline-none ring-2 ring-blue-500/20",
                                                })
                                            ) : (
                                                <div className="text-sm text-gray-900">
                                                    {workPlaceDisplay || "—"}
                                                </div>
                                            )}
                                        </div>
                                        {/* Row 2 - Card 6: Mechanic names and numbers */}
                                        {renderEditablePersonnelCard(
                                            "Mechanic names and numbers",
                                            jobDescriptionPersonnel.mechanicDisplay,
                                            "JOB_DESCRIPTION",
                                            "JOB DESCRIPTION",
                                            "mechanic",
                                            allTimesheetPeople
                                        )}
                                        {renderEditableInvoiceCard(
                                            "jobDescriptionPoNumber",
                                            "P.O No.",
                                            poNumberDisplay,
                                            ""
                                        )}
                                        {/* Row 2 - Card 8: Return date & time, to place */}
                                        <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col">
                                            <div className="text-xs font-semibold text-gray-700 mb-2">Return date & time, to place</div>
                                            <div className="text-sm text-gray-900">{jobDescriptionReturnDisplay}</div>
                                        </div>
                                    </div>
                                </div>

                                {/* INVOICE 섹션 */}
                                <div className="flex min-w-0 flex-col gap-6 bg-white border border-gray-200 rounded-xl p-6">
                                    {/* INVOICE 제목 - 크고 굵게 */}
                                    <h2 className="text-3xl font-bold text-black mb-2">INVOICE</h2>
                                    
                                    {/* Top Information Sections - 3 columns (가운데는 minmax로 줄바꿈 가능) */}
                                    <div className="grid grid-cols-1 gap-6 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-start">
                                        {/* Invoice to (Left Column) */}
                                        <div className="flex max-w-full flex-col gap-3">
                                            <h3 className="text-sm font-semibold text-gray-900">Invoice to</h3>
                                            {invoiceRecipientDisplay.companyName ? (
                                                <div className="text-sm text-gray-900">
                                                    {invoiceRecipientDisplay.companyName}
                                                </div>
                                            ) : null}
                                            {invoiceRecipientDisplay.addressLines.map((line) => (
                                                <div key={line} className="text-sm text-gray-900">
                                                    {line}
                                                </div>
                                            ))}
                                        </div>

                                        {/* Job Information (Middle Column) */}
                                        <div className="flex min-w-0 flex-col gap-3">
                                            <h3 className="text-sm font-semibold text-gray-900">Job information</h3>
                                            {renderEditableInvoiceJobInfoRow(
                                                "hullNo",
                                                "Hull no.",
                                                hullNoDisplay,
                                                vesselBase
                                            )}
                                            {renderEditableInvoiceJobInfoRow(
                                                "engineType",
                                                "Engine type:",
                                                engineTypeDisplay,
                                                engineTypeBase
                                            )}
                                            {renderEditableInvoiceJobInfoRow(
                                                "workPeriodPlace",
                                                "Work Period & Place:",
                                                invoiceWorkPeriodDisplay,
                                                invoiceWorkPeriodBase
                                            )}
                                            <div className="group inline-flex w-max max-w-full flex-wrap items-center gap-x-2 gap-y-1 self-start rounded-md border border-transparent transition-shadow hover:border-gray-200 hover:bg-gray-50 hover:shadow-sm hover:ring-1 hover:ring-blue-200">
                                                <span className="shrink-0 text-sm text-gray-700">
                                                    Work Item:
                                                </span>
                                                <span className="min-w-0 max-w-full break-words text-sm text-gray-900">
                                                    {workItemDisplay || "—"}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition-all hover:border-blue-200 hover:text-blue-600 group-hover:opacity-100"
                                                    onClick={() => {
                                                        const def =
                                                            pickDefaultWorkItemSubject(
                                                                workLogDataList
                                                            );
                                                        const effective =
                                                            invoiceWorkItemOverride !==
                                                            null
                                                                ? invoiceWorkItemOverride
                                                                : def;
                                                        setInvoiceWorkItemModalDraft(
                                                            effective
                                                        );
                                                        const matchedReport =
                                                            workLogDataList.find(
                                                                (d) =>
                                                                    (d.workLog.subject?.trim() ??
                                                                        "") === effective
                                                            );
                                                        setInvoiceWorkItemModalSelectedReportId(
                                                            matchedReport?.workLog.id ??
                                                                null
                                                        );
                                                        setInvoiceWorkItemModalOpen(
                                                            true
                                                        );
                                                    }}
                                                    aria-label="Work Item 수정"
                                                >
                                                    <IconEdit className="h-4 w-4" />
                                                </button>
                                            </div>
                                        </div>

                                        {/* Invoice Numbers & Dates (Right Column) */}
                                        <div className="flex shrink-0 flex-col gap-3 md:justify-self-end">
                                            {renderEditableInvoiceJobInfoRow(
                                                "invoicePoNumber",
                                                "P.O No:",
                                                poNumberDisplay,
                                                ""
                                            )}
                                            {renderEditableInvoiceJobInfoRow(
                                                "invoiceNumber",
                                                "INVOICE No:",
                                                invoiceNumberDisplay,
                                                ""
                                            )}
                                            <div className="flex items-center gap-2">
                                                <span className="text-sm text-gray-700">Date:</span>
                                                <span className="text-sm text-gray-900">{invoiceDateDisplay}</span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className="text-sm text-gray-700">Validity:</span>
                                                <span className="text-sm text-gray-900">14 days</span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className="text-sm text-gray-700">Currency unit:</span>
                                                <span className="text-sm text-gray-900">EUR</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Line Items Table */}
                                    <div className="flex flex-col gap-4 mt-4">
                                        <div className="border border-gray-300 rounded overflow-hidden">
                                            <table className="w-full text-sm border-collapse">
                                                <thead className="bg-gray-100">
                                                    <tr>
                                                        <th className="px-4 py-3 text-left font-semibold text-gray-900 border-b border-gray-300">Description</th>
                                                        <th className="px-4 py-3 text-center font-semibold text-gray-900 border-b border-gray-300 border-l border-gray-300 w-20">Q'ty</th>
                                                        <th className="px-4 py-3 text-center font-semibold text-gray-900 border-b border-gray-300 border-l border-gray-300 w-24">Unit</th>
                                                        <th className="px-4 py-3 text-right font-semibold text-gray-900 border-b border-gray-300 border-l border-gray-300 w-32">Unit price</th>
                                                        <th className="px-4 py-3 text-right font-semibold text-gray-900 border-b border-gray-300 border-l border-gray-300 w-32">Total</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {/* 1. MANPOWER */}
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 font-semibold border-b border-gray-300">1. MANPOWER</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                    </tr>
                                                    {/* 1.1 Skilled Fitter */}
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-8 border-b border-gray-300">
                                                            {`  1.1 ${
                                                                invoiceSkilledFitterPeople.length > 1
                                                                    ? "Skilled Fitters"
                                                                    : "Skilled Fitter"
                                                            }${
                                                                jobDescriptionPersonnel.engineerPeople.length > 0
                                                                    ? ` (${jobDescriptionPersonnel.engineerPeople
                                                                          .map((person) =>
                                                                              getEnglishPersonName(person)
                                                                          )
                                                                          .join(", ")})`
                                                                    : ""
                                                            }`}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {invoiceSkilledFitterPeople.length > 0
                                                                ? invoiceSkilledFitterPeople.length
                                                                : ""}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {invoiceSkilledFitterPeople.length > 1
                                                                ? "MEN"
                                                                : invoiceSkilledFitterPeople.length ===
                                                                    1
                                                                  ? "MAN"
                                                                  : ""}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                    </tr>
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        skilledFitterInvoiceSummary.weekdayNormal
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekday/ Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                skilledFitterInvoiceSummary.weekdayNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekdayNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                skilledFitterInvoiceSummary.weekdayNormal,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekdayNormal
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        skilledFitterInvoiceSummary.weekdayAfter
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekday/ After Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                skilledFitterInvoiceSummary.weekdayAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekdayAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                skilledFitterInvoiceSummary.weekdayAfter,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekdayAfter
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        skilledFitterInvoiceSummary.weekendNormal
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekend &amp; Holiday/ Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                skilledFitterInvoiceSummary.weekendNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekendNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                skilledFitterInvoiceSummary.weekendNormal,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekendNormal
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        skilledFitterInvoiceSummary.weekendAfter
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekend &amp; Holiday/ After Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                skilledFitterInvoiceSummary.weekendAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekendAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                skilledFitterInvoiceSummary.weekendAfter,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .weekendAfter
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        skilledFitterInvoiceSummary.travelWeekday
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekday/ Waiting & Travel Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                skilledFitterInvoiceSummary.travelWeekday
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .travelWeekday
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                skilledFitterInvoiceSummary.travelWeekday,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .travelWeekday
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        skilledFitterInvoiceSummary.travelWeekend
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekend &amp; Holiday/ Waiting &amp; Travel Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                skilledFitterInvoiceSummary.travelWeekend
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .travelWeekend
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                skilledFitterInvoiceSummary.travelWeekend,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.skilled
                                                                    .travelWeekend
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {renderInvoiceLineItemsSpacerRow()}
                                                    {/* 1.2 Fitters */}
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-8 border-b border-gray-300">
                                                            {`  1.2 ${
                                                                invoiceFitterPeople.length > 1
                                                                    ? "Fitters"
                                                                    : "Fitter"
                                                            }${
                                                                jobDescriptionPersonnel.mechanicPeople.length > 0
                                                                    ? ` (${jobDescriptionPersonnel.mechanicPeople
                                                                          .map((person) =>
                                                                              getEnglishPersonName(person)
                                                                          )
                                                                          .join(", ")})`
                                                                    : ""
                                                            }`}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {invoiceFitterPeople.length > 0
                                                                ? invoiceFitterPeople.length
                                                                : ""}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {invoiceFitterPeople.length > 1
                                                                ? "MEN"
                                                                : invoiceFitterPeople.length ===
                                                                    1
                                                                  ? "MAN"
                                                                  : ""}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                    </tr>
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        fitterInvoiceSummary.weekdayNormal
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekday/ Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                fitterInvoiceSummary.weekdayNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekdayNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                fitterInvoiceSummary.weekdayNormal,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekdayNormal
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        fitterInvoiceSummary.weekdayAfter
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekday/ After Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                fitterInvoiceSummary.weekdayAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekdayAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                fitterInvoiceSummary.weekdayAfter,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekdayAfter
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        fitterInvoiceSummary.weekendNormal
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekend &amp; Holiday/ Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                fitterInvoiceSummary.weekendNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekendNormal
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                fitterInvoiceSummary.weekendNormal,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekendNormal
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        fitterInvoiceSummary.weekendAfter
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekend &amp; Holiday/ After Normal Working Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                fitterInvoiceSummary.weekendAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekendAfter
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                fitterInvoiceSummary.weekendAfter,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .weekendAfter
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        fitterInvoiceSummary.travelWeekday
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekday/ Waiting & Travel Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                fitterInvoiceSummary.travelWeekday
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .travelWeekday
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                fitterInvoiceSummary.travelWeekday,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .travelWeekday
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {shouldShowInvoiceManpowerHourRow(
                                                        fitterInvoiceSummary.travelWeekend
                                                    ) && (
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-12 border-b border-gray-300">: Weekend &amp; Holiday/ Waiting &amp; Travel Hours</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {formatHourQuantity(
                                                                fitterInvoiceSummary.travelWeekend
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">hours</td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerKrwWithCommas(
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .travelWeekend
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300 tabular-nums">
                                                            {formatInvoiceManpowerLineTotalKrw(
                                                                fitterInvoiceSummary.travelWeekend,
                                                                INVOICE_MANPOWER_UNIT_PRICE_EUR.fitter
                                                                    .travelWeekend
                                                            )}
                                                        </td>
                                                    </tr>
                                                    )}
                                                    {renderInvoiceLineItemsSpacerRow()}
                                                    {/* 2. Daily Allowance */}
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 font-semibold border-b border-gray-300">2. Daily Allowance</td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300"></td>
                                                    </tr>
                                                    <tr>
                                                        <td className="px-4 py-2 text-gray-900 pl-8 border-b border-gray-300">
                                                            {invoiceDailyAllowanceDescription}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300">
                                                            {invoiceMealsTotal}
                                                        </td>
                                                        <td className="px-4 py-2 text-center border-b border-gray-300 border-l border-gray-300 leading-tight">
                                                            Meals
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300">
                                                            {formatEurWithCommas(
                                                                DAILY_ALLOWANCE_MEAL_UNIT_PRICE_EUR
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-2 text-right border-b border-gray-300 border-l border-gray-300">
                                                            {formatEurWithCommas(
                                                                invoiceDailyAllowanceLineTotal
                                                            )}
                                                        </td>
                                                    </tr>
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        </div>
                    )}
                </div>

                <BaseModal
                    isOpen={invoiceExcelTemplateModalOpen}
                    onClose={() => {
                        setInvoiceExcelTemplateModalOpen(false);
                        setInvoiceExcelModalStep("root");
                    }}
                    title="엑셀 양식 선택"
                    maxWidth="max-w-md"
                >
                    {invoiceExcelModalStep === "root" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <button
                                type="button"
                                className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-base font-semibold text-gray-800 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => setInvoiceExcelModalStep("normal")}
                                disabled={invoiceExcelExporting}
                            >
                                Normal
                            </button>
                            <button
                                type="button"
                                className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-base font-semibold text-gray-800 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => {
                                    setInvoiceExcelTemplateModalOpen(false);
                                    setInvoiceExcelModalStep("root");
                                    void handleInvoiceExcelExport("rnd");
                                }}
                                disabled={invoiceExcelExporting}
                            >
                                R&amp;D
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <button
                                type="button"
                                className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-base font-semibold text-gray-800 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => {
                                    setInvoiceExcelTemplateModalOpen(false);
                                    setInvoiceExcelModalStep("root");
                                    void handleInvoiceExcelExport("normal-person");
                                }}
                                disabled={invoiceExcelExporting}
                            >
                                인원별
                            </button>
                            <button
                                type="button"
                                className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-base font-semibold text-gray-800 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => {
                                    setInvoiceExcelTemplateModalOpen(false);
                                    setInvoiceExcelModalStep("root");
                                    void handleInvoiceExcelExport("normal-date");
                                }}
                                disabled={invoiceExcelExporting}
                            >
                                날짜별
                            </button>
                        </div>
                    )}
                </BaseModal>

                <BaseModal
                    isOpen={invoiceResetConfirmOpen}
                    onClose={() => setInvoiceResetConfirmOpen(false)}
                    title="기본값으로 되돌리기"
                    maxWidth="max-w-md"
                    footer={
                        <>
                            <button
                                type="button"
                                className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                                onClick={handleConfirmInvoiceResetToInitial}
                            >
                                완전 초기화
                            </button>
                            <button
                                type="button"
                                className="rounded-full bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={handleConfirmInvoiceResetToDraft}
                                disabled={!loadedDraftBaselinePayloadRef.current}
                            >
                                드래프트 초기화
                            </button>
                        </>
                    }
                >
                    <p className="text-sm leading-relaxed text-gray-700">
                        원하는 초기화 방식을 선택해 주세요.
                    </p>
                </BaseModal>

                <BaseModal
                    isOpen={invoicePdfDownloadConfirmOpen}
                    onClose={() => setInvoicePdfDownloadConfirmOpen(false)}
                    title="PDF 다운로드"
                    maxWidth="max-w-md"
                    footer={
                        <>
                            <button
                                type="button"
                                className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                                onClick={() =>
                                    setInvoicePdfDownloadConfirmOpen(false)
                                }
                            >
                                취소
                            </button>
                            <button
                                type="button"
                                className="rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
                                onClick={handleConfirmInvoicePdfDownload}
                            >
                                다운로드
                            </button>
                        </>
                    }
                >
                    <p className="text-sm leading-relaxed text-gray-700">
                        선택한 보고서 PDF를 다운로드하시겠습니까?
                    </p>
                </BaseModal>

                <BaseModal
                    isOpen={invoiceWorkItemModalOpen}
                    onClose={() => {
                        setInvoiceWorkItemModalOpen(false);
                        setInvoiceWorkItemModalSelectedReportId(null);
                    }}
                    title="Work Item"
                    maxWidth="max-w-3xl"
                    footer={
                        <>
                            <button
                                type="button"
                                className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                                onClick={() => {
                                    setInvoiceWorkItemModalOpen(false);
                                    setInvoiceWorkItemModalSelectedReportId(null);
                                }}
                            >
                                취소
                            </button>
                            <button
                                type="button"
                                className="rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
                                onClick={() => {
                                    const def =
                                        pickDefaultWorkItemSubject(workLogDataList);
                                    const trimmed =
                                        invoiceWorkItemModalDraft.trim();
                                    const nextOverride =
                                        trimmed === "" || trimmed === def
                                            ? null
                                            : trimmed;
                                    pushInvoiceUndoSnapshot();
                                    setInvoiceWorkItemOverride(nextOverride);
                                    setInvoiceWorkItemModalOpen(false);
                                    setInvoiceWorkItemModalSelectedReportId(null);
                                }}
                            >
                                저장
                            </button>
                        </>
                    }
                >
                    <p className="mb-4 shrink-0 text-sm text-gray-600">

                    </p>
                    {/* 고정 높이 + min-h-0 로 좌측 목록만 스크롤 (보고서 많을 때 모달이 무한히 길어지지 않음) */}
                    <div className="flex min-h-0 flex-col gap-4 md:h-[min(52vh,440px)] md:flex-row md:gap-0">
                        {/* 좌측: 보고서 Subject 목록 */}
                        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:w-1/2 md:max-w-[50%] md:pr-4">
                            <h4 className="mb-2 shrink-0 text-xs font-semibold uppercase tracking-wide text-gray-600">
                                보고서 Subject
                            </h4>
                            <div
                                className={[
                                    "min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain rounded-lg border border-gray-200 bg-gray-50 p-3",
                                    "max-h-[38vh] md:max-h-full",
                                    "[scrollbar-gutter:stable]",
                                ].join(" ")}
                            >
                                {workLogDataList.length === 0 ? (
                                    <p className="text-sm text-gray-500">
                                        보고서가 없습니다.
                                    </p>
                                ) : (
                                    workLogDataList.map((data) => {
                                        const subjectText =
                                            data.workLog.subject?.trim() ?? "";
                                        const isSelected =
                                            invoiceWorkItemModalSelectedReportId ===
                                            data.workLog.id;
                                        return (
                                            <button
                                                key={data.workLog.id}
                                                type="button"
                                                onClick={() => {
                                                    setInvoiceWorkItemModalDraft(
                                                        subjectText
                                                    );
                                                    setInvoiceWorkItemModalSelectedReportId(
                                                        data.workLog.id
                                                    );
                                                }}
                                                className={[
                                                    "w-full rounded-md border px-3 py-2 text-left transition-colors",
                                                    isSelected
                                                        ? "border-blue-400 bg-blue-50/80 ring-2 ring-blue-400"
                                                        : "border-gray-200 bg-white hover:border-blue-200 hover:bg-gray-50",
                                                ].join(" ")}
                                            >
                                                <div className="text-xs font-medium text-gray-500">
                                                    보고서 #{data.workLog.id}
                                                    {data.workLog.vessel
                                                        ? ` · ${data.workLog.vessel}`
                                                        : ""}
                                                </div>
                                                <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                                    목적
                                                </div>
                                                <div className="text-sm text-gray-900">
                                                    {subjectText || "—"}
                                                </div>
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                        {/* 우측: Work Item 입력 */}
                        <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-gray-200 pt-4 md:w-1/2 md:max-w-[50%] md:border-t-0 md:border-l md:pt-0 md:pl-4">
                            <label
                                htmlFor="invoice-work-item-override"
                                className="mb-2 shrink-0 text-xs font-semibold uppercase tracking-wide text-gray-600"
                            >
                                Work Item
                            </label>
                            <textarea
                                id="invoice-work-item-override"
                                className="min-h-[10rem] w-full flex-1 resize-y rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 md:min-h-0"
                                rows={6}
                                value={invoiceWorkItemModalDraft}
                                onChange={(e) => {
                                    setInvoiceWorkItemModalDraft(e.target.value);
                                    setInvoiceWorkItemModalSelectedReportId(null);
                                }}
                                placeholder="비우고 저장하면 자동 선택 목적(한글 제외 최장)과 동일하게 처리됩니다."
                            />
                        </div>
                    </div>
                </BaseModal>

                <BaseModal
                    isOpen={timesheetCommentTrashModalOpen}
                    onClose={() => {
                        setTimesheetCommentTrashModalOpen(false);
                        setTimesheetCommentTrashModalSectionKey(null);
                    }}
                    title="삭제된 코멘트"
                    maxWidth="max-w-2xl"
                    footer={
                        <button
                            type="button"
                            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                            onClick={() => {
                                setTimesheetCommentTrashModalOpen(false);
                                setTimesheetCommentTrashModalSectionKey(null);
                            }}
                        >
                            닫기
                        </button>
                    }
                >
                    {timesheetCommentTrashModalSectionKey ? (
                        (() => {
                            const trashedComments = getTimesheetSectionTrashedComments(
                                timesheetCommentTrashModalSectionKey
                            );
                            if (trashedComments.length === 0) {
                                return (
                                    <p className="text-sm text-gray-500">
                                        삭제된 코멘트가 없습니다.
                                    </p>
                                );
                            }
                            return (
                                <div className="flex max-h-[min(52vh,440px)] flex-col gap-2 overflow-y-auto">
                                    {trashedComments.map((item, index) => (
                                        <div
                                            key={`${item.comment}-${item.isManual ? "manual" : "auto"}-${index}`}
                                            className="flex items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5"
                                        >
                                            <p className="min-w-0 flex-1 text-sm leading-relaxed text-gray-800">
                                                {item.comment}
                                            </p>
                                            <button
                                                type="button"
                                                className="shrink-0 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                                                onClick={() => {
                                                    if (!timesheetCommentTrashModalSectionKey) {
                                                        return;
                                                    }
                                                    restoreTimesheetSectionComment(
                                                        timesheetCommentTrashModalSectionKey,
                                                        item.comment,
                                                        item.isManual
                                                    );
                                                }}
                                            >
                                                복원
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            );
                        })()
                    ) : (
                        <p className="text-sm text-gray-500">
                            삭제된 코멘트가 없습니다.
                        </p>
                    )}
                </BaseModal>

                <BaseModal
                    isOpen={timesheetCommentAddModalOpen}
                    onClose={() => {
                        setTimesheetCommentAddModalOpen(false);
                        setTimesheetCommentAddModalSectionKey(null);
                        setTimesheetCommentAddModalDraft("");
                        setSnackReplacePanelOpen(false);
                        setSnackReplaceMeal("Lunch");
                        setSnackReplaceDate("");
                    }}
                    title="코멘트 추가"
                    maxWidth="max-w-2xl"
                    footer={
                        <>
                            <button
                                type="button"
                                className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50"
                                onClick={() => {
                                    setTimesheetCommentAddModalOpen(false);
                                    setTimesheetCommentAddModalSectionKey(null);
                                    setTimesheetCommentAddModalDraft("");
                                    setSnackReplacePanelOpen(false);
                                    setSnackReplaceMeal("Lunch");
                                    setSnackReplaceDate("");
                                }}
                            >
                                취소
                            </button>
                            <button
                                type="button"
                                className="rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                                disabled={!timesheetCommentAddModalDraft.trim()}
                                onClick={() => {
                                    if (!timesheetCommentAddModalSectionKey) {
                                        return;
                                    }
                                    addTimesheetSectionComment(
                                        timesheetCommentAddModalSectionKey,
                                        timesheetCommentAddModalDraft
                                    );
                                    setTimesheetCommentAddModalOpen(false);
                                    setTimesheetCommentAddModalSectionKey(null);
                                    setTimesheetCommentAddModalDraft("");
                                    setSnackReplacePanelOpen(false);
                                    setSnackReplaceMeal("Lunch");
                                    setSnackReplaceDate("");
                                }}
                            >
                                추가
                            </button>
                        </>
                    }
                >
                    <label
                        htmlFor="timesheet-comment-add-input"
                        className="mb-2 block text-xs font-semibold uppercase tracking-wide text-gray-600"
                    >
                        Comment
                    </label>
                    <textarea
                        id="timesheet-comment-add-input"
                        className="min-h-[3.5rem] w-full resize-y rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        rows={2}
                        value={timesheetCommentAddModalDraft}
                        onChange={(event) =>
                            setTimesheetCommentAddModalDraft(event.target.value)
                        }
                        placeholder="추가할 코멘트를 입력하세요."
                    />
                    <div className="mt-3">
                        <Button
                            type="button"
                            variant={snackReplacePanelOpen ? "secondary" : "outline"}
                            size="sm"
                            onClick={() => {
                                const dates = Array.from(
                                    new Set(
                                        timesheetRows
                                            .map((row) => row.date)
                                            .filter(Boolean)
                                    )
                                ).sort();
                                const nextDate =
                                    snackReplaceDate && dates.includes(snackReplaceDate)
                                        ? snackReplaceDate
                                        : (dates[0] ?? "");
                                const nextMeal = snackReplaceMeal;
                                setSnackReplaceDate(nextDate);
                                setSnackReplacePanelOpen(true);
                                if (nextDate) {
                                    setTimesheetCommentAddModalDraft(
                                        `${nextMeal} were replaced with snacks without taking meal breaks in order to continue the work on ${formatDate(nextDate)}.`
                                    );
                                }
                            }}
                        >
                            간식으로 대체
                        </Button>
                    </div>
                    {snackReplacePanelOpen ? (
                        <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-2">
                            <Select
                                label="식사"
                                size="sm"
                                fullWidth
                                value={snackReplaceMeal}
                                options={[
                                    { value: "Lunch", label: "Lunch" },
                                    { value: "Dinner", label: "Dinner" },
                                ]}
                                onChange={(value) => {
                                    const meal =
                                        value === "Dinner" ? "Dinner" : "Lunch";
                                    setSnackReplaceMeal(meal);
                                    if (!snackReplaceDate) return;
                                    setTimesheetCommentAddModalDraft(
                                        `${meal} were replaced with snacks without taking meal breaks in order to continue the work on ${formatDate(snackReplaceDate)}.`
                                    );
                                }}
                            />
                            <Select
                                label="날짜"
                                size="sm"
                                fullWidth
                                value={snackReplaceDate}
                                placeholder="날짜 선택"
                                options={Array.from(
                                    new Set(
                                        timesheetRows
                                            .map((row) => row.date)
                                            .filter(Boolean)
                                    )
                                )
                                    .sort()
                                    .map((date) => ({
                                        value: date,
                                        label: formatDate(date),
                                    }))}
                                onChange={(value) => {
                                    setSnackReplaceDate(value);
                                    if (!value) return;
                                    setTimesheetCommentAddModalDraft(
                                        `${snackReplaceMeal} were replaced with snacks without taking meal breaks in order to continue the work on ${formatDate(value)}.`
                                    );
                                }}
                            />
                        </div>
                    ) : null}
                </BaseModal>

                <InvoiceReportsPickerModal
                    isOpen={invoiceReportsModalOpen}
                    onClose={() => setInvoiceReportsModalOpen(false)}
                    initialSelectedIds={workLogDataList.map(
                        (data) => data.workLog.id
                    )}
                    onApply={applyInvoiceReportSelection}
                />

                <InvoiceDraftLoadModal
                    isOpen={invoiceDraftLoadModalOpen}
                    onClose={() => setInvoiceDraftLoadModalOpen(false)}
                    drafts={invoiceDrafts}
                    loading={invoiceDraftListLoading}
                    onRefresh={() => {
                        void refreshInvoiceDraftList();
                    }}
                    onSelectDraft={(draftId) => {
                        void handleSelectInvoiceDraft(draftId);
                    }}
                />

                <PersonnelSelectionModal
                    isOpen={personnelEditor !== null}
                    onClose={() => setPersonnelEditor(null)}
                    title={
                        personnelEditor?.mode === "engineer"
                            ? "Skilled fitter 수정"
                            : "Fitter 대표자 수정"
                    }
                    scopeTitle={personnelEditor?.scopeTitle ?? ""}
                    candidates={
                        personnelEditor === null
                            ? []
                            : (
                                  personnelEditor.mode === "engineer"
                                      ? getTopSelectableSkilledFitters(
                                            personnelEditor.people
                                        )
                                      : getTopSelectableMechanics(
                                            getPersonnelDisplayData(
                                            personnelEditor.scopeKey,
                                            personnelEditor.people
                                            ).mechanicPeople
                                        )
                              ).map((person) => ({
                                  name: person,
                                  displayName: getEnglishPersonName(person),
                                  selected:
                                      personnelEditor.mode === "engineer"
                                          ? selectedSkilledFitters.includes(person)
                                          : getPersonnelDisplayData(
                                                personnelEditor.scopeKey,
                                                personnelEditor.people
                                            ).mechanicRepresentative === person,
                              }))
                    }
                    onCandidateClick={(person: string) => {
                        if (!personnelEditor) return;

                        if (personnelEditor.mode === "engineer") {
                            toggleSkilledFitterSelection(person);
                            return;
                        }

                        selectMechanicRepresentative(personnelEditor.scopeKey, person);
                    }}
                />
                <TimesheetRowDetailSidePanel
                    isOpen={selectedTimesheetRow !== null}
                    onClose={() => setSelectedTimesheetRow(null)}
                    sectionTitle={selectedTimesheetRow?.sectionTitle ?? ""}
                    selectedPersons={selectedTimesheetRow?.selectedPersons ?? []}
                    day={selectedTimesheetRow?.day ?? ""}
                    dateFormatted={selectedTimesheetRow?.dateFormatted ?? ""}
                    timeFrom={selectedTimesheetRow?.timeFrom ?? ""}
                    timeTo={selectedTimesheetRow?.timeTo ?? ""}
                    description={selectedTimesheetRow?.description ?? ""}
                    sourceEntries={selectedTimesheetRow?.sourceEntries ?? []}
                    groupSourceEntries={
                        selectedTimesheetRow?.groupSourceEntries ?? []
                    }
                    previousWorkLocations={
                        selectedTimesheetRow?.previousWorkLocations ?? {}
                    }
                    nextWorkLocations={selectedTimesheetRow?.nextWorkLocations ?? {}}
                    holidayDateKeys={holidayDateSet}
                    travelChargeOverrides={travelChargeOverrides}
                    onTravelChargeOverrideChange={setTravelChargeOverrideTarget}
                    onTravelChargeOverrideMoveAll={batchTravelChargeOverrideTargets}
                    onTravelChargeOverrideResetEntry={resetTravelChargeOverridesForEntry}
                    requiredSkilledFittersInRemarks={
                        selectedTimesheetRow
                            ? resolveRequiredSkilledFittersForSectionTitle(
                                  selectedTimesheetRow.sectionTitle
                              )
                            : []
                    }
                    personVesselHistoryByPerson={personVesselHistoryByPerson}
                    invoiceTimesheetPeople={allInvoicePeople}
                    getOriginalTimesheetEntryPersons={getOriginalTimesheetEntryPersons}
                    getTimesheetEntryEditBaseline={getTimesheetEntryEditBaseline}
                    onReplaceTimesheetEntryPerson={replaceTimesheetEntryPerson}
                    manualBillableHoursByEntryId={entryManualBillableHours}
                    manualBillableSplitHoursByEntryId={
                        entryManualBillableSplitHours
                    }
                    deletedEntries={deletedTimesheetEntries}
                    onRestoreDeletedTimesheetEntry={(entryId) =>
                        restoreDeletedTimesheetEntriesBatch([entryId])
                    }
                    onRestoreAllDeletedTimesheetEntriesInScope={
                        restoreDeletedTimesheetEntriesBatch
                    }
                    timesheetRowCalendarDate={
                        selectedTimesheetRow?.timesheetRowCalendarDate ?? ""
                    }
                    isInvoiceEffectiveSkilledFitter={
                        isInvoiceEffectiveSkilledFitterForPanel
                    }
                    getEntryInvoiceSkilledFitterDesignation={
                        getEntryInvoiceSkilledFitterDesignation
                    }
                    onSetEntryInvoiceSkilledFitter={setEntryInvoiceSkilledFitterForEntry}
                />
                <TimesheetDateGroupDetailSidePanel
                    isOpen={selectedTimesheetDateGroupPanel !== null}
                    onClose={() => {
                        setTimesheetRowSidebarHighlightKey(null);
                        setSelectedTimesheetDateGroupPanel(null);
                    }}
                    sectionTitle={selectedTimesheetDateGroupPanel?.sectionTitle ?? ""}
                    disableOutsideClose={
                        selectedTimesheetDateGroupPanel?.blockKey ===
                        "ALL DATE GROUP DETAIL-total"
                    }
                    fullGroupEntries={
                        selectedTimesheetDateGroupPanel?.fullGroupEntries ?? []
                    }
                    workLocationsByDate={
                        selectedTimesheetDateGroupPanel?.workLocationsByDate ?? {}
                    }
                    holidayDateKeys={holidayDateSet}
                    travelChargeOverrides={travelChargeOverrides}
                    onTravelChargeOverrideChange={setTravelChargeOverrideTarget}
                    onTravelChargeOverrideMoveAll={batchTravelChargeOverrideTargets}
                    onTravelChargeOverrideResetEntry={resetTravelChargeOverridesForEntry}
                    requiredSkilledFittersInRemarks={
                        selectedTimesheetDateGroupPanel
                            ? resolveRequiredSkilledFittersForSectionTitle(
                                  selectedTimesheetDateGroupPanel.sectionTitle
                              )
                            : []
                    }
                    personVesselHistoryByPerson={personVesselHistoryByPerson}
                    invoiceTimesheetPeople={allInvoicePeople}
                    getOriginalTimesheetEntryPersons={getOriginalTimesheetEntryPersons}
                    getTimesheetEntryEditBaseline={getTimesheetEntryEditBaseline}
                    onReplaceTimesheetEntryPerson={replaceTimesheetEntryPerson}
                    onSwapPersonsForInvoiceDate={swapPersonsForInvoiceDate}
                    onDuplicateTimesheetEntry={duplicateTimesheetEntry}
                    onDeleteTimesheetEntry={deleteTimesheetEntry}
                    onUndo={handleInvoiceUndo}
                    onRedo={handleInvoiceRedo}
                    onFullGroupResetToDefault={openInvoiceResetConfirmModal}
                    resetToInitialDisabled={workLogDataList.length === 0}
                    undoDisabled={invoiceUndoRedoCounts.past === 0}
                    redoDisabled={invoiceUndoRedoCounts.future === 0}
                    manualBillableHoursByEntryId={entryManualBillableHours}
                    manualBillableSplitHoursByEntryId={
                        entryManualBillableSplitHours
                    }
                    onUpdateTimesheetEntry={updateTimesheetEntry}
                    onResetSingleTimesheetEntryToInitial={
                        resetSingleTimesheetEntryToInitial
                    }
                    timesheetEntryEditorRemountTickById={
                        timesheetEntryEditorRemountTickById
                    }
                    deletedEntries={deletedTimesheetEntries}
                    onRestoreDeletedTimesheetEntry={(entryId) =>
                        restoreDeletedTimesheetEntriesBatch([entryId])
                    }
                    onRestoreAllDeletedTimesheetEntriesInScope={
                        restoreDeletedTimesheetEntriesBatch
                    }
                    panelCalendarDates={
                        selectedTimesheetDateGroupPanel?.panelCalendarDates ?? []
                    }
                    scrollToFullGroupDate={
                        selectedTimesheetDateGroupPanel?.scrollToFullGroupDate
                    }
                    scrollToFullGroupNonce={
                        selectedTimesheetDateGroupPanel?.scrollToFullGroupNonce
                    }
                    isInvoiceEffectiveSkilledFitter={
                        isInvoiceEffectiveSkilledFitterForPanel
                    }
                    getEntryInvoiceSkilledFitterDesignation={
                        getEntryInvoiceSkilledFitterDesignation
                    }
                    onSetEntryInvoiceSkilledFitter={setEntryInvoiceSkilledFitterForEntry}
                />
            </div>
        </div>
    );
}
