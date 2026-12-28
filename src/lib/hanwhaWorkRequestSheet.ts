// 한화 「내방 작업신청서」에 들어갈 값과 자리. 미리보기와 엑셀이 같은 값을 쓴다.
// 자리는 받은 양식을 엑셀에서 PDF 로 저장해 잰 값이다 (pt).
import { parseHanwhaPlace } from "./hanwhaPledgeSheet";

/** 양식의 라디오 · 체크 한 칸 */
export type WorkRequestOption = {
    label: string;
    /** 엑셀 안에서의 도형 번호 */
    shapeId: string;
    /** xl/ctrlProps/ctrlProp?.xml */
    control: number;
    /** 표시의 가운데 */
    x: number;
    y: number;
};

export const WORK_PLACES: WorkRequestOption[] = [
    { label: "가공공장", shapeId: "1061", control: 17, x: 148.95, y: 158.65 },
    { label: "조립 1공장", shapeId: "1062", control: 18, x: 208.25, y: 159.2 },
    { label: "조립 2공장", shapeId: "1063", control: 19, x: 269.5, y: 159.9 },
    { label: "조립 3공장", shapeId: "1064", control: 20, x: 333.1, y: 159.2 },
    { label: "중속 공장", shapeId: "1073", control: 28, x: 395, y: 159.9 },
    { label: "기타", shapeId: "1065", control: 21, x: 454.2, y: 159.2 },
];
export const WORK_KINDS: WorkRequestOption[] = [
    { label: "제작 불량", shapeId: "1066", control: 22, x: 150, y: 181.1 },
    { label: "계약 작업", shapeId: "1067", control: 23, x: 224.95, y: 180.45 },
    { label: "당사 요구", shapeId: "1068", control: 24, x: 298.3, y: 180.45 },
    { label: "선주 요구", shapeId: "1069", control: 25, x: 374.2, y: 180.45 },
    { label: "설계 불량", shapeId: "1070", control: 26, x: 442.2, y: 181.1 },
    { label: "기타", shapeId: "1071", control: 27, x: 507.7, y: 181.1 },
];
export const WORK_PROCESSES: WorkRequestOption[] = [
    { label: "가공 공정", shapeId: "1039", control: 1, x: 187.55, y: 290.45 },
    { label: "조립 공정", shapeId: "1042", control: 4, x: 274.45, y: 289.05 },
    { label: "시운전 공정", shapeId: "1043", control: 5, x: 355, y: 289.05 },
    { label: "기타", shapeId: "1045", control: 6, x: 431.65, y: 289.45 },
];
/** 받은 양식에 「유해물질 사용」이 두 번 있다. 그대로 둔다 */
export const WORK_HAZARDS: WorkRequestOption[] = [
    { label: "고소 작업", shapeId: "1049", control: 8, x: 151.4, y: 374.4 },
    { label: "화기 작업", shapeId: "1050", control: 9, x: 238.9, y: 373.75 },
    { label: "크레인, 지게차 사용 작업", shapeId: "1051", control: 10, x: 341.75, y: 374.4 },
    { label: "위험기계기구 사용 작업", shapeId: "1052", control: 11, x: 470.15, y: 373.75 },
    { label: "유해물질 사용", shapeId: "1053", control: 12, x: 151.4, y: 393.05 },
    { label: "유해물질 사용", shapeId: "1054", control: 13, x: 238.25, y: 393.05 },
    { label: "안전수칙 준수", shapeId: "1055", control: 14, x: 341.75, y: 393.05 },
    { label: "기타", shapeId: "1056", control: 15, x: 470.25, y: 393.05 },
];

export const WORK_PLACE_OTHER = "1065";
export const DEFAULT_WORK_KIND = "1071";
export const DEFAULT_WORK_PROCESS = "1042";
export const DEFAULT_WORK_HAZARDS = ["1055"];

export type HanwhaWorkRequestValues = {
    /** HH:mm (00:00 ~ 23:30) */
    startTime: string;
    endTime: string;
    /** YYYY-MM-DD. 하루면 두 값이 같다 */
    startDate: string;
    endDate: string;
    /** 고른 칸의 도형 번호 */
    place: string;
    /** 작업 장소가 「기타」일 때 적는 글자 */
    placeText: string;
    kind: string;
    process: string;
    hazards: string[];
    managerName: string;
    managerPhone: string;
    workers: string;
    title: string;
    plan: string;
};

/** Work location → 작업 장소. 양식에 있는 공장이면 그 칸, 아니면 「기타」에 공장을 적는다 */
export function parseWorkRequestPlace(workLocation: string): { place: string; placeText: string } {
    const patterns: [RegExp, string][] = [
        [/가공\s*공장/, "1061"],
        [/조립\s*1\s*공장/, "1062"],
        [/조립\s*2\s*공장/, "1063"],
        [/조립\s*3\s*공장/, "1064"],
        [/중속\s*공장/, "1073"],
    ];
    const found = patterns.filter(([pattern]) => pattern.test(workLocation));
    if (found.length === 1 && !/공장/.test(workLocation.replace(found[0][0], ""))) {
        return { place: found[0][1], placeText: "" };
    }
    const factories = parseHanwhaPlace(workLocation).replace(/ 공장/g, "공장").split("\n").join(", ");
    // 「한화엔진 출하부두」처럼 공장이 아닌 곳
    const rest = /한화\s*엔진/.test(workLocation) ? workLocation.replace(/한화\s*엔진/, "").trim() : "";
    return {
        place: WORK_PLACE_OTHER,
        placeText: found.length > 0 ? rest : factories || rest,
    };
}

export const WORK_REQUEST_FONT = '"Malgun Gothic", "맑은 고딕", Pretendard, sans-serif';
const FONT_SIZE = 8.52;

let context: CanvasRenderingContext2D | null | undefined;
function measure(text: string): number {
    if (context === undefined) context = document.createElement("canvas").getContext("2d");
    if (!context) return text.length * FONT_SIZE;
    context.font = `bold 1000px ${WORK_REQUEST_FONT}`;
    return (context.measureText(text).width / 1000) * FONT_SIZE;
}

/** 작업 계획 칸의 안쪽 폭. 엑셀에서 한 번 더 넘어가지 않게 조금 남긴다 */
const PLAN_WIDTH = 415;
/** 칸에 다섯 줄이 들어가고, 첫 줄은 「(상세기술)」이다 */
export const PLAN_MAX_LINES = 4;
const PLAN_HEAD = "(상세기술)";

/** 작업 계획을 칸 폭에 맞춰 나눈 줄 */
export function layoutPlan(plan: string): string[] {
    return plan
        .trim()
        .split("\n")
        .flatMap((paragraph) => {
            const lines: string[] = [];
            let line = "";
            for (const piece of paragraph.match(/\s*\S+/g) ?? []) {
                if (measure(line + piece) <= PLAN_WIDTH) {
                    line += piece;
                    continue;
                }
                if (line) lines.push(line);
                line = "";
                for (const char of piece.trimStart()) {
                    if (line && measure(line + char) > PLAN_WIDTH) {
                        lines.push(line);
                        line = "";
                    }
                    line += char;
                }
            }
            return [...lines, line];
        });
}

export type WorkRequestText = {
    cell: string;
    lines: string[];
    x: number;
    /** 첫 줄의 밑줄 자리 */
    y: number;
    size: number;
    align: "left" | "center";
};

/** 엑셀의 「2026-12-20」 · 「8:00」 표시 */
const formatTime = (time: string) => time.replace(/^0(?=\d)/, "");

/** 칸에 적는 글자. 엑셀은 칸보다 긴 글자를 줄여서 보여 준다 (「셀에 맞춤」) */
export function layoutWorkRequest(values: HanwhaWorkRequestValues): WorkRequestText[] {
    const text = (
        cell: string,
        content: string,
        x: number,
        y: number,
        align: WorkRequestText["align"],
        maxWidth = Infinity
    ): WorkRequestText => {
        const width = measure(content);
        return {
            cell,
            lines: [content],
            x,
            y,
            size: width > maxWidth ? (FONT_SIZE * maxWidth) / width : FONT_SIZE,
            align,
        };
    };
    const placeText = values.place === WORK_PLACE_OTHER ? values.placeText.trim() : "";
    return [
        text("H5", formatTime(values.startTime), 171.5, 140.9, "center"),
        text("M5", formatTime(values.endTime), 263.3, 140.9, "center"),
        text("V5", values.startDate, 428.6, 140.9, "center"),
        text("AA5", values.endDate, 529.5, 140.9, "center"),
        text("AC6", placeText, 548.4, 162.14, "center", 51),
        text("O8", values.managerName.trim(), 276.2, 207.05, "left", 75),
        text("Y8", values.managerPhone, 459.9, 207.05, "left"),
        text("O10", values.workers.trim(), 276.2, 249.53, "left", 295),
        text("H11", values.title.trim(), 355.1, 271.25, "center", 435),
        {
            cell: "H13",
            lines: [PLAN_HEAD, ...layoutPlan(values.plan)],
            x: 147.74,
            y: 309.41,
            size: FONT_SIZE,
            align: "left",
        },
    ];
}

/** 고른 라디오와 체크 */
export function getCheckedOptions(values: HanwhaWorkRequestValues): WorkRequestOption[] {
    return [
        ...WORK_PLACES.filter(({ shapeId }) => shapeId === values.place),
        ...WORK_KINDS.filter(({ shapeId }) => shapeId === values.kind),
        ...WORK_PROCESSES.filter(({ shapeId }) => shapeId === values.process),
        ...WORK_HAZARDS.filter(({ shapeId }) => values.hazards.includes(shapeId)),
    ];
}

/** 미리보기에 보이는 범위. 양식 아래의 빈 종이는 뺀다 */
export const WORK_REQUEST_VIEW = { x: 0, y: 42, width: 595.2, height: 376 };
export const PLAN_LINE_PITCH = 12.6;

/** 바탕 그림 */
export async function loadWorkRequestPreview(): Promise<string> {
    const { default: svg } = await import("../assets/forms/hanwha-work-request.svg?raw");
    return svg.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
}
