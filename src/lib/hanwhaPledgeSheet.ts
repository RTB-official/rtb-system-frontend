// 한화 「출입자 안전수칙 준수 서약서」에 들어갈 글자와, 출입목적의 줄 수에 따른 자리
// 미리보기 · 워드 · PDF 가 같은 값을 쓴다. 자리는 받은 양식을 워드에서 PDF 로 저장해 잰 값이다 (pt).
import { PLEDGE_GLYPH_WIDTHS } from "./hanwhaPledgeGlyphs";

export type HanwhaPledgeValues = {
    purpose: string;
    /** YYYY-MM-DD. 하루면 두 값이 같다 */
    startDate: string;
    endDate: string;
    /** HH:mm (24:00 까지) */
    startTime: string;
    endTime: string;
    /** 출입 장소. 「3-2 공장」처럼 적은 그대로 들어간다 */
    place: string;
    managerName: string;
    managerPhone: string;
    supervisorName: string;
    supervisorPhone: string;
    companyPhone: string;
    memberName: string;
    memberPhone: string;
    vehicleType: string;
    vehiclePlate: string;
    /** 작성일 YYYY-MM-DD */
    date: string;
};

export type PledgeTexts = Record<
    | "PERIOD"
    | "PLACE1"
    | "PLACE2"
    | "PLACE3"
    | "CONTACT1"
    | "CONTACT2"
    | "CONTACT3"
    | "COMPANY_PHONE"
    | "MEMBER"
    | "MEMBER_PHONE"
    | "VEHICLE_TYPE"
    | "VEHICLE_PLATE"
    | "YEAR"
    | "MONTH"
    | "DAY"
    | "SIGNER",
    string
>;

export const PLEDGE_FONT = '"Malgun Gothic", "맑은 고딕", Pretendard, sans-serif';

/** 칸 안쪽 폭은 409pt 남짓. 워드에서 한 번 더 넘어가지 않게 조금 남긴다 */
const PURPOSE_WIDTH = 405;
/** 한 줄일 때의 행 높이 */
export const PURPOSE_ROW_HEIGHT = 20.1;
/** 아래 내용이 이만큼까지 내려가도 한 쪽에 들어간다 */
const PAGE_SLACK = 18;
/** 그보다 더 내려가면 위쪽 여백(42.5pt)을 이만큼까지 줄인다 */
const MAX_LIFT = 25;
const PURPOSE_SIZES = [11, 10, 9, 8];

/** 워드는 한글 옆의 빈칸을 0.5em 으로 그린다. 맑은 고딕의 빈칸(0.352em)에 더할 폭 */
export const WIDE_SPACE_EXTRA = 0.148;

/** 글자를 「한글 옆의 빈칸」과 나머지로 나눈다 */
export function splitWideSpaces(text: string): { text: string; wide: boolean }[] {
    return text
        .split(/((?<=[가-힣]) +| +(?=[가-힣]))/)
        .filter(Boolean)
        .map((part) => ({ text: part, wide: part.trim() === "" }));
}

export type PledgeWeight = "bold" | "normal";

/** 맑은 고딕 글자 하나의 폭 (글자 크기 1 기준). 빈칸은 넓히기 전의 폭 */
export const pledgeCharWidth = (char: string, weight: PledgeWeight): number =>
    PLEDGE_GLYPH_WIDTHS[weight][char] ?? 1;

/** 맑은 고딕으로 적었을 때의 폭 (pt). 글꼴이 없는 기기에서도 워드 · PDF 와 같은 자리에서 줄이 바뀐다 */
export function measurePledgeText(text: string, size: number, weight: PledgeWeight): number {
    const width = splitWideSpaces(text).reduce(
        (sum, part) =>
            sum +
            [...part.text].reduce((partSum, char) => partSum + pledgeCharWidth(char, weight), 0) +
            (part.wide ? part.text.length * WIDE_SPACE_EXTRA : 0),
        0
    );
    return width * size;
}

/** 폭에 맞춰 낱말 단위로 나눈 줄 */
function wrap(text: string, size: number, maxWidth: number, weight: PledgeWeight): string[] {
    const isOver = (line: string) => measurePledgeText(line, size, weight) > maxWidth;
    return text.split("\n").flatMap((paragraph) => {
        const lines: string[] = [];
        let line = "";
        for (const piece of paragraph.match(/\s*\S+/g) ?? []) {
            if (!isOver(line + piece)) {
                line += piece;
                continue;
            }
            if (line) lines.push(line);
            line = "";
            for (const char of piece.trimStart()) {
                if (line && isOver(line + char)) {
                    lines.push(line);
                    line = "";
                }
                line += char;
            }
        }
        return [...lines, line];
    });
}

export const PLEDGE_LINE_HEIGHT = 1.73;

export type PurposeLayout = { lines: string[]; size: number; rowHeight: number; fits: boolean };

export function layoutPurpose(purpose: string): PurposeLayout {
    const layouts = PURPOSE_SIZES.map((size) => {
        const lines = wrap(purpose.trim(), size, PURPOSE_WIDTH, "bold");
        const rowHeight = Math.max(PURPOSE_ROW_HEIGHT, lines.length * size * PLEDGE_LINE_HEIGHT);
        return { lines, size, rowHeight, fits: rowHeight - PURPOSE_ROW_HEIGHT <= PAGE_SLACK + MAX_LIFT };
    });
    return layouts.find((layout) => layout.fits) ?? layouts[layouts.length - 1];
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 「2026.12.20. 일」 */
function formatDay(date: string): string {
    if (!date) return "";
    return `${date.replace(/-/g, ".")}. ${WEEKDAYS[new Date(`${date}T00:00:00`).getDay()]}`;
}

/** 「2026.12.20. 일, 08:00 ~ 20:00」 · 「2026.12.21. 월 ~ 2026.12.24. 목, 08:00 ~ 20:00」 */
function formatPeriod({ startDate, endDate, startTime, endTime }: HanwhaPledgeValues): string {
    const days = [...new Set([startDate, endDate])].map(formatDay).filter(Boolean).join(" ~ ");
    const times = startTime && endTime ? `${startTime} ~ ${endTime}` : "";
    return [days, times].filter(Boolean).join(", ");
}

function formatContact(name: string, title: string, phone: string): string {
    if (!name.trim()) return "";
    return `${name.trim()} ${title}${phone ? `(${phone})` : ""}`;
}

/** 출입장소 칸 안쪽 폭은 160pt */
const PLACE_WIDTH = 156;
/** 양식의 출입장소는 세 줄이다 */
export const PLACE_MAX_LINES = 3;

/** 출입장소를 칸 폭에 맞춰 나눈 줄 */
export function layoutPlace(place: string): string[] {
    return wrap(place, 11, PLACE_WIDTH, "normal")
        .map((line) => line.trim())
        .filter(Boolean);
}

export function layoutPledge(values: HanwhaPledgeValues): {
    texts: PledgeTexts;
    purpose: PurposeLayout;
    /** 한 쪽에 넣으려고 위쪽 여백을 줄인 만큼 (pt) */
    lift: number;
    /** 출입목적이 한 줄일 때보다 아래 내용이 내려간 만큼 (pt). lift 를 뺀 값 */
    shift: number;
} {
    const places = layoutPlace(values.place);
    const [year = "", month = "", day = ""] = values.date.split("-");
    const member = values.memberName.trim();
    const purpose = layoutPurpose(values.purpose);
    const grown = purpose.rowHeight - PURPOSE_ROW_HEIGHT;
    const lift = Math.min(MAX_LIFT, Math.max(0, grown - PAGE_SLACK));
    return {
        texts: {
            PERIOD: formatPeriod(values),
            PLACE1: places[0] ?? "",
            PLACE2: places[1] ?? "",
            PLACE3: places[2] ?? "",
            CONTACT1: formatContact(values.managerName, "담당자님", values.managerPhone),
            CONTACT2: formatContact(values.supervisorName, "감독님", values.supervisorPhone),
            CONTACT3: "",
            COMPANY_PHONE: values.companyPhone,
            MEMBER: member,
            MEMBER_PHONE: values.memberPhone,
            VEHICLE_TYPE: values.vehicleType.trim(),
            VEHICLE_PLATE: values.vehiclePlate.trim(),
            YEAR: year,
            MONTH: month,
            DAY: day,
            SIGNER: member,
        },
        purpose,
        lift,
        shift: grown - lift,
    };
}

export const HANWHA_PLEDGE_PAGE = { x: 0, y: 0, width: 595.32, height: 841.92 };
/** 서명의 처음 자리: 「(서 명)」 위 */
export const HANWHA_SIGNATURE_BOX = { x: 367, y: 738, width: 46, height: 28 };

/** Work location 의 「한화엔진 3-2 공장」 → 「3-2 공장」. 공장이 여럿이면 한 줄에 하나씩, 없으면 빈 값 */
export function parseHanwhaPlace(workLocation: string): string {
    const found = [...workLocation.matchAll(/(\d+(?:\s*-\s*\d+)?)\s*공장/g)];
    return [...new Set(found.map((match) => `${match[1].replace(/\s+/g, "")} 공장`))].join("\n");
}

const FILE_TITLE = "한화엔진 출입자 안전수칙 준수 서약서";

/** 양식의 파일 이름에서 「양식」 자리에 출입자 이름이나 배 이름을 넣는다 */
export function hanwhaPledgeFileName(name: string, extension: "docx" | "pdf"): string {
    const safeName = name.replace(/\s+/g, " ").replace(/[\\/:*?"<>|]/g, "_").trim();
    return `${FILE_TITLE}${safeName ? `_${safeName}` : ""}.${extension}`;
}
