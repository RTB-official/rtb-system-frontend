// 현대 비일상작업 위험성평가 시트의 칸 배치. 미리보기와 엑셀이 같은 계산을 쓴다.
// 1~10행(제목 · 결재 · 표 머리)은 받은 양식 그대로이고, 11행부터는 본문 내용에 맞춰 줄 수가 바뀐다.
import {
    RISK_INFO_FIELDS,
    compactRiskBody,
    getHazardNumber,
    type RiskBody,
    type RiskInfoKey,
} from "./riskBody";

export const RISK_WORKER_COUNT = 10;
/** 결재 칸의 대표이사 */
export const RISK_CEO_NAME = "김영";

/** 시트의 왼쪽 위를 (0, 0) 으로 하는 pt 좌표 */
export type SheetBox = { x: number; y: number; width: number; height: number };

const PT_PER_PX = 0.75;
/** 엑셀 글자 크기 대비 한 줄의 높이 (맑은 고딕) */
const LINE_HEIGHT = 1.4375;
const FONT = '"Malgun Gothic", "맑은 고딕", Pretendard, sans-serif';
const FONT_SIZE = 12;

/** [몇 번째 열까지, 너비(px)] */
const COLUMN_WIDTHS: [number, number][] = [
    [61, 16],
    [65, 18],
    [66, 42],
    [79, 18],
    [88, 19],
    [89, 37],
    [105, 19],
];
/** 1~10행. [몇 번째 행까지, 높이(pt)] */
const HEAD_ROW_HEIGHTS: [number, number][] = [
    [2, 21.75],
    [10, 24.75],
];
/** 본문이 시작하는 행 */
export const BODY_FIRST_ROW = 11;
export const BODY_ROW_HEIGHT = 17.25;
/** 본문 아래 「주의 포인트」 세 행 */
export const FOOTER_ROW_HEIGHTS = [13.5, 13.5, 15];
/** 받은 양식의 본문 줄 수. 내용이 적어도 이만큼은 둔다 */
export const TEMPLATE_BODY_ROWS = 38;

const HEAD_ROWS = BODY_FIRST_ROW - 1;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** 앞에서부터 count 개의 크기를 더한다 */
function sumSizes(sizes: [number, number][], count: number): number {
    let total = 0;
    let previous = 0;
    for (const [until, size] of sizes) {
        total += (Math.min(until, count) - previous) * size;
        if (count <= until) break;
        previous = until;
    }
    return total;
}

export const getColumnLeft = (index: number) => sumSizes(COLUMN_WIDTHS, index) * PT_PER_PX;

/** 0부터 세는 행의 위쪽. bodyRows 는 본문의 줄 수 */
export function getRowTop(index: number, bodyRows: number): number {
    if (index <= HEAD_ROWS) return sumSizes(HEAD_ROW_HEIGHTS, index);
    const inBody = Math.min(index - HEAD_ROWS, bodyRows);
    const inFooter = Math.max(0, index - HEAD_ROWS - bodyRows);
    return (
        sumSizes(HEAD_ROW_HEIGHTS, HEAD_ROWS) +
        inBody * BODY_ROW_HEIGHT +
        sum(FOOTER_ROW_HEIGHTS.slice(0, inFooter))
    );
}

/** 「A」 → 0부터 세는 열 */
export const parseColumn = (letters: string): number =>
    [...letters].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;

/** 0부터 세는 열 → 「A」 */
export function toColumnName(index: number): string {
    let name = "";
    for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
        name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
    }
    return name;
}

export function getSheetBox(range: string, bodyRows = TEMPLATE_BODY_ROWS): SheetBox {
    const [from, to] = range.split(":").map((cell) => {
        const [, letters, digits] = cell.match(/^([A-Z]+)(\d+)$/)!;
        return { column: parseColumn(letters), row: Number(digits) - 1 };
    });
    const x = getColumnLeft(from.column);
    const y = getRowTop(from.row, bodyRows);
    return {
        x,
        y,
        width: getColumnLeft(to.column + 1) - x,
        height: getRowTop(to.row + 1, bodyRows) - y,
    };
}

/** 작업자 확인 서명: 왼쪽 두 칸을 위에서 아래로, 그다음 오른쪽 두 칸 */
export const RISK_WORKER_CELLS = Array.from({ length: RISK_WORKER_COUNT }, (_, index) => {
    const row = 4 + (index % 5);
    return index < 5
        ? { name: `BJ${row}:BO${row}`, signature: `BP${row}:BU${row}` }
        : { name: `BV${row}:CA${row}`, signature: `CB${row}:CG${row}` };
});
export const RISK_WRITER_SIGNATURE_CELL = "CJ5:CO7";
export const RISK_CEO_SIGNATURE_CELL = "CP5:DA7";

// ---- 칸에 글자 맞추기 ----

/** 칸 하나에 들어갈 글자 */
export type RiskText = {
    range: string;
    text: string;
    /** 미리보기에서 나눈 줄. 엑셀은 칸 너비에 맞춰 스스로 나눈다 */
    lines: string[];
    size: number;
    /** 양식의 글자 크기보다 줄였다 */
    shrunk: boolean;
    bold: boolean;
    align: "left" | "center";
};

let measureContext: CanvasRenderingContext2D | null = null;
function measure(text: string, size: number, bold: boolean): number {
    measureContext ??= document.createElement("canvas").getContext("2d");
    if (!measureContext) return text.length * size;
    measureContext.font = `${bold ? "bold " : ""}100px ${FONT}`;
    return (measureContext.measureText(text).width * size) / 100;
}

function wrapLines(text: string, size: number, bold: boolean, maxWidth: number): string[] {
    return text.split("\n").flatMap((paragraph) => {
        const lines: string[] = [];
        let line = "";
        for (const piece of paragraph.match(/\s*\S+/g) ?? []) {
            if (line && measure(line + piece, size, bold) > maxWidth) {
                lines.push(line);
                line = piece.trimStart();
            } else {
                line += piece;
            }
        }
        return [...lines, line];
    });
}

/** 한 줄이 칸보다 길면 낱말 안에서도 나눈다 */
function wrapHard(text: string, maxWidth: number): string[] {
    return wrapLines(text, FONT_SIZE, false, maxWidth).flatMap((line) => {
        const pieces: string[] = [];
        let rest = "";
        for (const char of line) {
            if (rest && measure(rest + char, FONT_SIZE, false) > maxWidth) {
                pieces.push(rest);
                rest = "";
            }
            rest += char;
        }
        return [...pieces, rest];
    });
}

/** 엑셀이 칸 양옆에 두는 여백 */
const CELL_PADDING = 3;

/** 칸을 벗어나면 글자를 줄인다 */
function fitText(
    range: string,
    text: string,
    {
        size: baseSize = FONT_SIZE,
        bold = false,
        align = "center",
        bodyRows,
    }: { size?: number; bold?: boolean; align?: RiskText["align"]; bodyRows?: number } = {}
): RiskText {
    const box = getSheetBox(range, bodyRows);
    const width = box.width - CELL_PADDING;
    for (let size = baseSize; ; size -= 1) {
        const lines = wrapLines(text, size, bold, width);
        const fits =
            lines.length * size * LINE_HEIGHT <= box.height + 0.5 &&
            lines.every((line) => measure(line, size, bold) <= width);
        if (fits || size <= 6) {
            return { range, text, lines, size, shrunk: size < baseSize, bold, align };
        }
    }
}

// ---- 1~10행 ----

export type RiskHeadValues = {
    /** 작업 장소. 「EMD 대형엔진 3공장」 다음 줄에 선명 */
    place: string;
    /** 작업명 「Ship name_Work Item」 */
    workName: string;
    /** 작성일 YYYY-MM-DD. 제정일자와 결재 일자에 쓴다 */
    date: string;
    writer: string;
    workerNames: string[];
};

export function getRiskHeadTexts(values: RiskHeadValues): RiskText[] {
    const { date, writer } = values;
    const [, month = "", day = ""] = date.split("-");
    const approvedOn = date ? `${month} 月 ${day} 日` : "";
    return [
        fitText("AU3:BI4", values.place.trim()),
        fitText("AU5:BI7", date),
        fitText("I7:AN8", values.workName.trim(), { size: 16, bold: true }),
        fitText("AU8:BI8", `${writer} /   RTB`),
        fitText("CJ8:CO8", approvedOn),
        fitText("CP8:DA8", approvedOn),
        ...RISK_WORKER_CELLS.map((cell, index) =>
            fitText(cell.name, values.workerNames[index]?.trim() ?? "")
        ),
    ];
}

// ---- 본문 ----

/** 본문의 세로 칸. 테두리는 받은 양식과 같다 */
export const BODY_COLUMNS = [
    { key: "info", from: "A", to: "K", left: "medium", right: "medium" },
    { key: "drawing", from: "L", to: "AB", left: "medium", right: "medium" },
    { key: "step", from: "AC", to: "AS", left: "medium", right: "medium" },
    { key: "hazard", from: "AT", to: "BN", left: "medium", right: "thin" },
    { key: "frequency", from: "BO", to: "BP", left: "thin", right: "hair" },
    { key: "severity", from: "BQ", to: "BR", left: "hair", right: "hair" },
    { key: "score", from: "BS", to: "BT", left: "hair", right: "thin" },
    { key: "action", from: "BU", to: "CK", left: "thin", right: "medium" },
    { key: "note", from: "CL", to: "DA", left: "medium", right: "medium" },
] as const;
export type BodyColumnKey = (typeof BODY_COLUMNS)[number]["key"];

const COLUMN = Object.fromEntries(
    BODY_COLUMNS.map((column) => [column.key, column])
) as unknown as Record<BodyColumnKey, (typeof BODY_COLUMNS)[number]>;

/** 본문 안의 줄 번호(0부터) → 칸 범위 */
function toBodyRange(key: BodyColumnKey, row: number, rowSpan = 1, to = COLUMN[key].to): string {
    const first = BODY_FIRST_ROW + row;
    return `${COLUMN[key].from}${first}:${to}${first + rowSpan - 1}`;
}

const getBodyColumnWidth = (key: BodyColumnKey) =>
    getSheetBox(toBodyRange(key, 0)).width - CELL_PADDING * 2;

/** 작업 기간 · 인원과 줄 단위 항목. base 는 받은 양식의 줄 수 */
const INFO_SECTIONS: { key: RiskInfoKey | "period" | "people"; label: string; base: number }[] = [
    { key: "period", label: "작업진행 기간/주기", base: 2 },
    { key: "people", label: "작업인원", base: 3 },
    ...RISK_INFO_FIELDS.map(({ key, label }) => ({
        key,
        label,
        base: key === "tools" || key === "equipment" ? 6 : key === "materials" ? 1 : 2,
    })),
];
/** 자재정보는 「주의 포인트」 옆 세 행까지 이어진다. 본문 두 줄만큼의 높이다 */
const MATERIALS_EXTRA_LINES = 2;

export type RiskBodyLayout = {
    /** 본문 줄 수 */
    bodyRows: number;
    /** 그리고 합칠 칸. 글자가 없어도 합친다 */
    texts: RiskText[];
    /** 정보수집항목 제목이 놓인 줄 (0부터) */
    infoRows: number[];
    /** 굵은 선이 놓이는 줄 (0부터). 수순마다 하나씩 */
    stepRows: number[];
    images: { src: string; box: SheetBox }[];
};

type HazardBlock = { hazard: string[]; action: string[]; scores: [string, string, string] };
type StepBlock = { title: string[]; note: string; noteLines: number; hazards: HazardBlock[] };

function toStepBlocks(body: RiskBody): StepBlock[] {
    /** 둘째 줄부터는 두 칸 들여 쓴다 */
    const toLines = (key: BodyColumnKey, number: string, text: string) =>
        wrapHard(
            [number, text.trim().replace(/\s*\n\s*/g, " ")].filter(Boolean).join(" "),
            getBodyColumnWidth(key) - measure("  ", FONT_SIZE, false)
        ).map((line, index) => (index === 0 ? line : `  ${line}`));

    return body.steps.map((step, stepIndex) => ({
        title: toLines("step", `${stepIndex + 1}.`, step.title),
        note: step.note.trim(),
        noteLines: step.note.trim()
            ? wrapHard(step.note.trim(), getBodyColumnWidth("note")).length
            : 0,
        hazards: step.hazards.map((hazard, hazardIndex) => ({
            hazard: toLines(
                "hazard",
                getHazardNumber(stepIndex, hazardIndex, hazard.text),
                hazard.text
            ),
            action: hazard.actions.flatMap((action, actionIndex) => {
                const number = getHazardNumber(stepIndex, hazardIndex, action.text);
                return toLines("action", number && `${number}.${actionIndex + 1}`, action.text);
            }),
            scores: [hazard.frequency, hazard.severity, hazard.score],
        })),
    }));
}

/** 수순 하나가 차지하는 줄 수. gap 은 위험요인 사이와 끝에 비우는 줄 */
function countStepRows(step: StepBlock, gap: number): number {
    const hazards = step.hazards.map(({ hazard, action }) => Math.max(hazard.length, action.length));
    const hazardRows = sum(hazards) + gap * Math.max(0, hazards.length - 1);
    return Math.max(step.title.length, step.noteLines, hazardRows) + gap;
}

/** 왼쪽 항목마다 줄 수를 나눈다. 받은 양식의 줄 수에서 시작해 넘치는 만큼 다른 빈 줄을 줄인다 */
function shareInfoRows(needs: number[], total: number): number[] {
    const rows = INFO_SECTIONS.map(({ base }, index) => Math.max(base, needs[index]));
    while (sum(rows) > total) {
        const spare = rows.map((count, index) => count - needs[index]);
        rows[spare.indexOf(Math.max(...spare))] -= 1;
    }
    // 남는 줄은 작업도구부터 차례로 늘린다
    for (let index = 2; sum(rows) < total; index = index + 1 < rows.length ? index + 1 : 2) {
        rows[index] += 1;
    }
    return rows;
}

function placeImages(images: RiskBody["images"], bodyRows: number): RiskBodyLayout["images"] {
    const gap = 8;
    const cell = getSheetBox(toBodyRange("drawing", 0, bodyRows), bodyRows);
    const area = {
        x: cell.x + 6,
        y: cell.y + 6,
        width: cell.width - 12,
        height: cell.height - 12,
    };
    const heights = images.map(({ width, height }) => (area.width * height) / width);
    const room = area.height - gap * Math.max(0, images.length - 1);
    const scale = Math.min(1, room / Math.max(1, sum(heights)));
    let y = area.y;
    return images.map(({ src }, index) => {
        const width = area.width * scale;
        const height = heights[index] * scale;
        const box = { x: area.x + (area.width - width) / 2, y, width, height };
        y += height + gap;
        return { src, box };
    });
}

export type RiskBodyValues = {
    body: RiskBody;
    /** 작업 기간 YYYY-MM-DD. 하루면 두 값이 같다 */
    startDate: string;
    endDate: string;
    /** 작업 인원 (숫자) */
    people: string;
};

export function layoutRiskBody(values: RiskBodyValues): RiskBodyLayout {
    const { startDate, endDate, people } = values;
    const body = compactRiskBody(values.body);
    const isOneDay = startDate === endDate || !startDate || !endDate;
    const infoTexts = INFO_SECTIONS.map(({ key }) => {
        // 이틀 이상이면 한 줄에 다 들어가지 않는다
        if (key === "period") return isOneDay ? startDate || endDate : `${startDate}~\n${endDate}`;
        if (key === "people") return people ? `${people} 명` : "";
        return body.info[key].map((item) => item.text.trim()).join("\n");
    });
    const infoWidth = getBodyColumnWidth("info");
    const infoNeeds = infoTexts.map((text, index) => {
        const lines = text ? wrapHard(text, infoWidth).length : 0;
        const extra = INFO_SECTIONS[index].key === "materials" ? MATERIALS_EXTRA_LINES : 0;
        return Math.max(1, lines - extra);
    });

    const steps = toStepBlocks(body);
    const countRows = (gap: number) => sum(steps.map((step) => countStepRows(step, gap)));
    // 받은 양식에 들어가면 위험요인 사이를 한 줄씩 띄우고, 넘치면 붙여 쓴다
    const gap = countRows(1) <= TEMPLATE_BODY_ROWS ? 1 : 0;
    const bodyRows = Math.max(
        TEMPLATE_BODY_ROWS,
        countRows(gap),
        INFO_SECTIONS.length + sum(infoNeeds)
    );

    const texts: RiskText[] = [];
    const addText = (
        range: string,
        text: string,
        options: { align?: RiskText["align"]; bold?: boolean; size?: number } = {}
    ) => texts.push(fitText(range, text, { ...options, bodyRows }));

    const infoRows: number[] = [];
    let infoRow = 0;
    shareInfoRows(infoNeeds, bodyRows - INFO_SECTIONS.length).forEach((rows, index) => {
        const isLast = index === INFO_SECTIONS.length - 1;
        infoRows.push(infoRow);
        addText(toBodyRange("info", infoRow), INFO_SECTIONS[index].label, { bold: true });
        addText(
            toBodyRange("info", infoRow + 1, rows + (isLast ? FOOTER_ROW_HEIGHTS.length : 0)),
            infoTexts[index]
        );
        infoRow += rows + 1;
    });

    const stepRows: number[] = [];
    let stepRow = 0;
    steps.forEach((step, stepIndex) => {
        stepRows.push(stepRow);
        let rows = countStepRows(step, gap);
        const left = bodyRows - stepRow - rows;
        // 끝에 한두 줄만 남으면 빈 칸을 따로 나누지 않고 마지막 수순에 붙인다
        if (stepIndex === steps.length - 1 && left < 3) rows += left;
        step.title.forEach((line, index) =>
            addText(toBodyRange("step", stepRow + index), line, { align: "left" })
        );
        addText(toBodyRange("note", stepRow, rows), step.note, { align: "left" });
        let row = stepRow;
        for (const { hazard, action, scores } of step.hazards) {
            hazard.forEach((line, index) =>
                addText(toBodyRange("hazard", row + index), line, { align: "left" })
            );
            action.forEach((line, index) =>
                addText(toBodyRange("action", row + index), line, { align: "left" })
            );
            (["frequency", "severity", "score"] as const).forEach((key, index) =>
                addText(toBodyRange(key, row), scores[index])
            );
            row += Math.max(hazard.length, action.length) + gap;
        }
        stepRow += rows;
    });
    if (steps.length === 0) {
        // 받은 양식의 빈 칸 셋
        stepRows.push(0, 24, 33);
    } else if (stepRow < bodyRows) {
        stepRows.push(stepRow);
    }

    addText(toBodyRange("drawing", 0, bodyRows), "");
    addText(
        toBodyRange("drawing", bodyRows, FOOTER_ROW_HEIGHTS.length, "DA"),
        ` 주의 포인트 : ${body.caution.trim()}`,
        { size: 14, bold: true, align: "left" }
    );
    return { bodyRows, texts, infoRows, stepRows, images: placeImages(body.images, bodyRows) };
}

// ---- 인쇄한 모습 ----

const PAGE = { width: 841.68, height: 595.2 };
const PAGE_LEFT = 14.1;
const PAGE_TOP = 28.85;
const SCALE_X = 0.5909;
const SCALE_Y = 0.585;

/** 미리보기 좌표. 받은 양식을 인쇄한 쪽(pt)과 같고, 본문이 길어지면 아래로 늘어난다 */
export const RISK_PREVIEW = {
    width: PAGE.width,
    font: FONT,
    lineHeight: LINE_HEIGHT,
    scale: SCALE_Y,
    padding: CELL_PADDING * SCALE_X,
    getHeight: (bodyRows: number) =>
        PAGE.height + (bodyRows - TEMPLATE_BODY_ROWS) * BODY_ROW_HEIGHT * SCALE_Y,
    toPage: (box: SheetBox): SheetBox => ({
        x: PAGE_LEFT + box.x * SCALE_X,
        y: PAGE_TOP + box.y * SCALE_Y,
        width: box.width * SCALE_X,
        height: box.height * SCALE_Y,
    }),
};

/** 한 장에 맞춰 인쇄했을 때의 본문 글자 크기 (pt) */
export function getPrintedFontSize(bodyRows: number): number {
    const sheetHeight = getRowTop(HEAD_ROWS + bodyRows + FOOTER_ROW_HEIGHTS.length, bodyRows);
    return FONT_SIZE * Math.min(SCALE_Y, (PAGE.height - PAGE_TOP - 14) / sheetHeight);
}

/** 1~10행의 바탕 그림 */
export async function loadRiskPreview(): Promise<string> {
    const { default: svg } = await import("../assets/forms/hyundai-risk-assessment.svg?raw");
    return svg.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
}
