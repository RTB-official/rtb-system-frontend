// 일정 등록 > 양식 작성 > 현대 > 안전작업이행각서
import previewUrl from "../assets/forms/hyundai-safety-pledge.svg";
import pdfUrl from "../assets/forms/hyundai-safety-pledge.pdf?url";
import { measureFormText, wrapFormText, type FormTemplate, type FormText } from "./formPdf";

export const HYUNDAI_SAFETY_PLEDGE: FormTemplate = {
    pdfUrl,
    previewUrl,
    page: { x: -12.0189, y: 11.9906, width: 595.1999, height: 841.6804 },
    signatureBox: { x: 462, y: 688, width: 60, height: 44 },
};

/** 상단 표의 칸 (선 안쪽, pt) */
const CELLS = {
    name: { left: 376.08, right: 525.12, bottom: 690.24, top: 722.88 },
    people: { left: 129.36, right: 276, bottom: 656.64, top: 689.28 },
    period: { left: 376.08, right: 525.12, bottom: 656.64, top: 689.28 },
    reason: { left: 129.36, right: 525.12, bottom: 623.04, top: 655.68 },
} as const;
const CELL_PADDING_X = 6;
const CELL_PADDING_Y = 2.5;
const CELL_FONT_SIZE = 11.04;
const CELL_LINE_HEIGHT = 1.15;
/** 글자 밑선에서 글자 가운데까지의 높이 (글자 크기 대비) */
const GLYPH_MIDDLE = 0.37;

/** 출입 사유를 자동으로 줄일 때 쓰는 크기 */
const REASON_AUTO_SIZES = [CELL_FONT_SIZE, 10.5, 10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6];
/** 이 크기까지는 줄을 나누는 대신 글자를 줄인다 (한 낱말만 아랫줄로 떨어지지 않게) */
const REASON_MIN_UNWRAPPED_SIZE = 9;
/** 직접 고르는 크기 */
export const SAFETY_REASON_SIZES = [12, 11, 10, 9, 8, 7, 6];

const BODY = { x: 14.467, y: 569.989, size: 14.04, lineHeight: 21.12, width: 512 };

/** 하단 「대표자」와 「(인)」 사이 */
const SIGNER = { x: 415.2, y: 134.867, size: 18, width: 88 };

type Cell = { left: number; right: number; bottom: number; top: number };

/** 칸의 가로 · 세로 가운데에 놓는다 */
function centerInCell(slot: string, cell: Cell, lines: string[], size: number): FormText {
    const lineHeight = size * CELL_LINE_HEIGHT;
    const middle = (cell.top + cell.bottom) / 2;
    return {
        slot,
        lines,
        size,
        align: "center",
        x: (cell.left + cell.right) / 2,
        y: middle + ((lines.length - 1) / 2) * lineHeight - size * GLYPH_MIDDLE,
        lineHeight,
    };
}

/** 양식처럼 이름 글자 사이를 띄운다. 자리가 모자라면 붙여 쓰고, 그래도 길면 글자를 줄인다. */
function fitName(name: string, size: number, width: number): { text: string; size: number } {
    const spaced = /\s/.test(name) ? name : [...name].join(" ");
    if (measureFormText(spaced, size) <= width) return { text: spaced, size };
    const needed = measureFormText(name, size);
    return { text: name, size: needed <= width ? size : (size * width) / needed };
}

export type SafetyPledgeValues = {
    leaderName: string;
    /** 출입 인원 (숫자) */
    people: string;
    /** 출입 기간 YYYY-MM-DD. 하루면 두 값이 같다 */
    startDate: string;
    endDate: string;
    reason: string;
    /** 출입 사유 글자 크기. null 이면 칸에 맞춰 자동 */
    reasonSize: number | null;
    /** 작성일 YYYY-MM-DD */
    date: string;
};

/** 출입 사유를 칸에 맞춰 나눈 줄과 크기. fits 가 false 면 칸을 벗어난다 */
export function layoutSafetyReason(
    reason: string,
    fixedSize: number | null
): { lines: string[]; size: number; fits: boolean } {
    const cell = CELLS.reason;
    const width = cell.right - cell.left - CELL_PADDING_X * 2;
    const height = cell.top - cell.bottom - CELL_PADDING_Y * 2;
    const text = reason.trimEnd();
    const layout = (size: number) => {
        const lines = wrapFormText(text, size, width);
        // 줄 사이 여백은 마지막 줄 아래에는 필요 없다
        const used = size * (1 + (lines.length - 1) * CELL_LINE_HEIGHT);
        return { lines, size, fits: used <= height };
    };
    if (fixedSize !== null) return layout(fixedSize);

    const layouts = REASON_AUTO_SIZES.map(layout);
    const typedLines = text.split("\n").length;
    return (
        layouts.find(
            ({ lines, size, fits }) =>
                fits && size >= REASON_MIN_UNWRAPPED_SIZE && lines.length === typedLines
        ) ??
        layouts.find(({ fits }) => fits) ??
        layouts[layouts.length - 1]
    );
}

export function getSafetyPledgeTexts(values: SafetyPledgeValues): FormText[] {
    const { leaderName, people, startDate, endDate, date } = values;
    const cellName = fitName(
        leaderName,
        CELL_FONT_SIZE,
        CELLS.name.right - CELLS.name.left - CELL_PADDING_X * 2
    );
    const signer = fitName(leaderName, SIGNER.size, SIGNER.width);
    const oneDay = startDate === endDate;
    const dotted = (value: string) => (value ? `${value.replace(/-/g, ".")}.` : "");
    const period = oneDay || !startDate || !endDate ? startDate || endDate : `${startDate}~${endDate}`;
    const bodyPeriod =
        oneDay || !startDate || !endDate
            ? dotted(startDate || endDate)
            : `${dotted(startDate)}~${dotted(endDate)}`;
    const body =
        `     위 본인은 HD현대중공업㈜에서 ${bodyPeriod}까지 작업 함에 있어 아래 사항을 ` +
        "철저히 준수 할 것이며, 만약 아래사항을 이행하지 않는 경우 어떠한 제재조치도 감수할 것과, " +
        "제 3자에게 가해사고 유발 시 그에 대한 구상권 행사 및 민,형사상의 제반 책임도 감수하겠습니다.";
    const [year = "", month = "", day = ""] = date.split("-");
    const reason = layoutSafetyReason(values.reason, values.reasonSize);

    return [
        centerInCell("NAME", CELLS.name, [cellName.text], cellName.size),
        centerInCell("PEOPLE", CELLS.people, [people ? `${people}명` : ""], CELL_FONT_SIZE),
        centerInCell("PERIOD", CELLS.period, [period], CELL_FONT_SIZE),
        centerInCell("REASON", CELLS.reason, reason.lines, reason.size),
        {
            slot: "BODY",
            lines: wrapFormText(body, BODY.size, BODY.width),
            size: BODY.size,
            align: "left",
            x: BODY.x,
            y: BODY.y,
            lineHeight: BODY.lineHeight,
        },
        {
            slot: "DATE",
            lines: [date ? `${year}년 ${month}월 ${day}일` : ""],
            size: 18,
            align: "right",
            x: 518.6,
            y: 201.155,
            letterSpacing: 3,
        },
        {
            slot: "SIGNER",
            lines: [signer.text],
            size: signer.size,
            align: "center",
            x: SIGNER.x,
            y: SIGNER.y,
        },
    ];
}

/** @param work 「Ship name_Work Item」 */
export function safetyPledgeFileName(work: string): string {
    return `안전작업이행각서-${work.replace(/\s+/g, " ").trim()}.pdf`;
}
