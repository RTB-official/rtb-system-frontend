// 한화 「출입자 안전수칙 준수 서약서」 한 쪽에 그릴 글자 · 선 · 칸. 미리보기와 PDF 가 같은 목록을 그린다.
import {
    PLEDGE_LINE_HEIGHT,
    PURPOSE_ROW_HEIGHT,
    layoutPledge,
    type HanwhaPledgeValues,
} from "./hanwhaPledgeSheet";

/** 받은 양식을 워드에서 PDF 로 저장해 잰 자리 (쪽 왼쪽 위 기준 pt) */
const COLUMNS = { left: 39.2, value: 148.8, middle: 319, contact: 381.5, phone: 464.3, right: 569.2 };
const TABLE_TOP = 143.3;
const ROW_LINES = [163.94, 184.46, 205.1, 225.7, 246.26, 266.9, 287.57, 308.1];
const RULES_BOX = { top: 372.8, bottom: 620.5 };
const TEXT_SIZE = 11.04;

/** [왼쪽, 오른쪽, 밑선, 글자] */
const RULES: [number, number, number, string][] = [
    [53.88, 419.9, 388.49, "1. 모든 방문자는 공장 내 출입 시 한화엔진의 안내자와 함께 동행하여야 한다."],
    [53.88, 527.2, 405.77, "2. 방문자는 공장 내 출입 시 한화엔진의 요구하는 바에 따라 안전보호구(안전모, 안전화 등)와 적절한"],
    [64.22, 181.8, 423.05, "복장을 착용 하여야 한다."],
    [53.88, 330, 440.33, "3. 방문자는 공장 내 안전보건표지 사항을 준수하여야 한다."],
    [53.88, 491.3, 457.61, "4. 도로에서의 차량 제한속도 30km/h, 지게차는 10km/h을 준수하고 지정장소에 주·정차한다."],
    [53.88, 314.9, 474.91, "5. 공장 내에서는 휴대폰이나 카메라의 사용을 금지한다."],
    [53.88, 489.4, 492.19, '6. 공장 내 위험지역 및 “관계자 외 출입금지" 장소에는 담당자의 허가 없이 출입하지 않는다.'],
    [53.88, 299.9, 509.47, "7. 흡연은 반드시 지정된 장소 내에서만 하여야 한다."],
    [53.88, 422.5, 526.87, "8. 공장 내 표시된 보행로가 있는 경우, 반드시 보행로를 따라 이동하여야 한다."],
    [53.88, 492.8, 544.15, "9. 공장 내에서 뛰거나, 의도적인 파손 행위, 음주, 승인되지 않은 휴대품을 사용해서는 안된다."],
    [53.88, 545.6, 561.43, "10. 공장 내에서는 함부로 장치나 기계류를 만지지 않도록 하며 지정된 작업내용 및 작업구역을 엄수한다."],
    [54.12, 560.9, 578.71, "11. 공장 내 작업을 하고자 하는 경우 방문 전 해당 작업을 신청하여 한화엔진 담당자의 승인을 받아야 한다."],
    [53.88, 405.6, 595.99, "12. 방문자는 사고를 당하거나 목격할 경우 한화엔진 직원에게 알려야 한다."],
    [74.8, 278.6, 613.27, "(한화엔진 비상상황 연락처 : 055-260-6119)"],
];

const LINE_WIDTH = 0.48;
const GRAY = 0.851;

/** 자리는 쪽 왼쪽 위 기준 pt. 색은 0(검정) ~ 1(흰색) */
export type PledgeRect = {
    kind: "rect";
    x: number;
    y: number;
    width: number;
    height: number;
    fill?: number;
    /** 테두리 굵기 */
    stroke?: number;
};
export type PledgeLine = { kind: "line"; x1: number; y1: number; x2: number; y2: number; stroke: number };
export type PledgeText = {
    kind: "text";
    text: string;
    x: number;
    /** 글자 밑선 */
    y: number;
    size: number;
    bold: boolean;
    anchor: "start" | "middle";
    /** 이 폭에 맞춰 글자를 늘이거나 줄인다 */
    width?: number;
};
export type PledgeItem = PledgeRect | PledgeLine | PledgeText;

const center = (left: number, right: number) => (left + right) / 2;

/** 뒤에 있는 것이 위에 그려진다 */
export function layoutPledgePage(values: HanwhaPledgeValues): PledgeItem[] {
    const { texts, purpose, lift, shift } = layoutPledge(values);
    const { left, value, middle, contact, phone, right } = COLUMNS;
    const items: PledgeItem[] = [];
    /** 지금 그리는 부분이 내려간 만큼 */
    let offset = 0;
    const rect = (x1: number, y1: number, x2: number, y2: number, style: Pick<PledgeRect, "fill" | "stroke">) =>
        items.push({ kind: "rect", x: x1, y: y1 + offset, width: x2 - x1, height: y2 - y1, ...style });
    const line = (x1: number, y1: number, x2: number, y2: number) =>
        items.push({ kind: "line", x1, y1: y1 + offset, x2, y2: y2 + offset, stroke: LINE_WIDTH });
    const text = (
        content: string,
        x: number,
        y: number,
        style: Partial<Pick<PledgeText, "size" | "bold" | "anchor" | "width">> = {}
    ) => {
        if (!content) return;
        items.push({
            kind: "text",
            text: content,
            x,
            y: y + offset,
            size: TEXT_SIZE,
            bold: false,
            anchor: "start",
            ...style,
        });
    };
    const middleText = (content: string, x: number, y: number, style: { size?: number; bold?: boolean } = {}) =>
        text(content, x, y, { anchor: "middle", ...style });

    // 제목과 출입목적
    offset = -lift;
    const purposeBottom = TABLE_TOP + purpose.rowHeight + 0.5;
    const purposePitch = purpose.size * PLEDGE_LINE_HEIGHT;
    const purposeTop =
        TABLE_TOP + 0.55 + Math.max(0, (PURPOSE_ROW_HEIGHT - purpose.lines.length * purposePitch) / 2);
    const labelX = center(left, value);
    rect(109.7, 73.2, 496.2, 110.1, { fill: 0.502 });
    rect(103.8, 64.9, 490.7, 106.9, { fill: 1, stroke: 0.75 });
    middleText("한화엔진 출입자 안전수칙 준수 서약서", 296.1, 93.38, { size: 18, bold: true });
    rect(left, TABLE_TOP, value, purposeBottom, { fill: GRAY });
    middleText("출입목적", labelX, (TABLE_TOP + purposeBottom) / 2 + 4.55);
    purpose.lines.forEach((content, index) =>
        text(content, 153.86, purposeTop + purpose.size * 1.26 + index * purposePitch, {
            size: purpose.size,
            bold: true,
        })
    );
    line(left, TABLE_TOP, right, TABLE_TOP);
    for (const x of [left, value, right]) line(x, TABLE_TOP, x, purposeBottom);

    // 나머지 칸
    offset = shift;
    const top = ROW_LINES[0];
    const bottom = ROW_LINES[7];
    rect(left, top, value, bottom, { fill: GRAY });
    rect(middle, ROW_LINES[1], contact, ROW_LINES[4], { fill: GRAY });
    rect(contact, ROW_LINES[4], phone, bottom, { fill: GRAY });
    ROW_LINES.forEach((y, index) => {
        if (index === 2 || index === 3) {
            // 출입장소 · 담당자 이름 칸은 세 줄이 합쳐져 있다
            line(value, y, middle, y);
            line(contact, y, right, y);
        } else {
            line(left, y, right, y);
        }
    });
    for (const x of [left, value, right]) line(x, top, x, bottom);
    line(middle, ROW_LINES[1], middle, ROW_LINES[4]);
    line(contact, ROW_LINES[1], contact, bottom);
    line(phone, ROW_LINES[4], phone, bottom);
    rect(left, RULES_BOX.top, right, RULES_BOX.bottom, { stroke: LINE_WIDTH });

    const wideX = center(value, contact);
    const phoneLabelX = center(contact, phone);
    const phoneX = center(phone, right);
    middleText("출입일자(기간)", labelX, 178.94);
    text(texts.PERIOD, 153.86, 178.94);
    middleText("출입장소", labelX, 220.1);
    text(texts.PLACE1, 153.86, 199.58);
    text(texts.PLACE2, 153.86, 220.1);
    text(texts.PLACE3, 153.86, 240.74);
    middleText("담당자", center(middle, contact), 220.1);
    text(texts.CONTACT1, 386.59, 199.58);
    text(texts.CONTACT2, 386.59, 220.1);
    middleText("출입업체명 / 대표", labelX, 261.38);
    middleText("㈜알티비 / 김영", wideX, 261.38);
    middleText("연락처", phoneLabelX, 261.38);
    middleText(texts.COMPANY_PHONE, phoneX, 261.38);
    middleText("출입자 / 소속", labelX, 281.93);
    middleText(`${texts.MEMBER} / ㈜알티비`, wideX, 281.93);
    middleText("연락처", phoneLabelX, 281.93);
    middleText(texts.MEMBER_PHONE, phoneX, 281.93);
    middleText("출입차량(장비)명", labelX, 302.57);
    middleText(texts.VEHICLE_TYPE, wideX, 302.57);
    middleText("차량(장비)번호", phoneLabelX, 302.57);
    middleText(texts.VEHICLE_PLATE, phoneX, 302.57);

    // 안전수칙과 서약
    middleText("[안전수칙 준수사항]", 304.1, 346.61, { size: 14.04, bold: true });
    for (const [from, to, y, content] of RULES) {
        text(content, from, y, { size: 9.96, bold: true, width: to - from });
    }
    text("본인은 상기의 안전수칙 준수사항을 숙지하였으며, 안전수칙을 위반하여 발생하는", 77.54, 656.14, {
        size: 12,
        bold: true,
        width: 453.5,
    });
    text("불이익에 대해서는 감수할 것임을 서약합니다.", 176.54, 676.9, {
        size: 12,
        bold: true,
        width: 255.5,
    });
    middleText(`${texts.YEAR}년    ${texts.MONTH} 월    ${texts.DAY} 일`, 298.8, 716.98);
    middleText(`서약자 :               ${texts.SIGNER}     (서 명)`, 298.7, 757.18);
    middleText("한화엔진 주식회사", 305.8, 800.74, { size: 14.04, bold: true });
    return items;
}
