import type { FormSignatureState } from "../../hooks/useFormSignature";
import {
    HANWHA_PLEDGE_PAGE,
    PLEDGE_FONT,
    PLEDGE_LINE_HEIGHT,
    PURPOSE_ROW_HEIGHT,
    WIDE_SPACE_EXTRA,
    layoutPledge,
    splitWideSpaces,
    type HanwhaPledgeValues,
} from "../../lib/hanwhaPledgeSheet";
import FormPreviewFrame from "./FormPreviewFrame";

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

type TextProps = {
    x: number;
    y: number;
    size?: number;
    bold?: boolean;
    anchor?: "start" | "middle";
    /** 글꼴이 달라도 칸을 벗어나지 않게 맞출 폭 */
    width?: number;
    children: string;
};

function PageText({ x, y, size = TEXT_SIZE, bold, anchor = "start", width, children }: TextProps) {
    return (
        <text
            x={x}
            y={y}
            fontSize={size}
            fontWeight={bold ? 700 : 400}
            textAnchor={anchor}
            textLength={width}
            lengthAdjust={width ? "spacingAndGlyphs" : undefined}
            style={{ whiteSpace: "pre" }}
        >
            {splitWideSpaces(children).map((part, index) =>
                part.wide ? (
                    <tspan key={index} style={{ wordSpacing: `${WIDE_SPACE_EXTRA}em` }}>
                        {part.text}
                    </tspan>
                ) : (
                    part.text
                )
            )}
        </text>
    );
}

type HanwhaPledgePreviewProps = { values: HanwhaPledgeValues; signature: FormSignatureState };

/** 서약서 미리보기. 워드 파일과 같은 글자를 같은 자리에 그린다. */
export default function HanwhaPledgePreview({ values, signature }: HanwhaPledgePreviewProps) {
    const page = HANWHA_PLEDGE_PAGE;
    const { texts, purpose, lift, shift } = layoutPledge(values);
    const center = (left: number, right: number) => (left + right) / 2;
    const { left, value, middle, contact, phone, right } = COLUMNS;
    const labelX = center(left, value);
    const wideX = center(value, contact);
    const phoneLabelX = center(contact, phone);
    const phoneX = center(phone, right);
    const purposeBottom = TABLE_TOP + purpose.rowHeight + 0.5;
    const purposePitch = purpose.size * PLEDGE_LINE_HEIGHT;
    const purposeTop =
        TABLE_TOP + 0.55 + Math.max(0, (PURPOSE_ROW_HEIGHT - purpose.lines.length * purposePitch) / 2);

    return (
        <FormPreviewFrame page={page} signature={signature}>
            <svg
                viewBox={`0 0 ${page.width} ${page.height}`}
                className="absolute inset-0 h-full w-full"
                role="img"
                aria-label={`${texts.MEMBER} 서약서 미리보기`}
                fontFamily={PLEDGE_FONT}
                stroke="none"
                fill="#000"
            >
                <g transform={`translate(0 ${-lift})`}>
                    <rect x={109.7} y={73.2} width={386.5} height={36.9} fill="#808080" />
                    <rect x={103.8} y={64.9} width={386.9} height={42} fill="#fff" stroke="#000" strokeWidth={0.75} />
                    <PageText x={296.1} y={93.38} size={18} bold anchor="middle">
                        한화엔진 출입자 안전수칙 준수 서약서
                    </PageText>
                    <rect x={left} y={TABLE_TOP} width={value - left} height={purposeBottom - TABLE_TOP} fill="#d9d9d9" />
                    <PageText x={labelX} y={(TABLE_TOP + purposeBottom) / 2 + 4.55} anchor="middle">
                        출입목적
                    </PageText>
                    {purpose.lines.map((line, index) => (
                        <PageText
                            key={index}
                            x={153.86}
                            y={purposeTop + purpose.size * 1.26 + index * purposePitch}
                            size={purpose.size}
                            bold
                        >
                            {line}
                        </PageText>
                    ))}
                    <path
                        d={`M${left} ${TABLE_TOP}H${right}M${left} ${TABLE_TOP}V${purposeBottom}M${value} ${TABLE_TOP}V${purposeBottom}M${right} ${TABLE_TOP}V${purposeBottom}`}
                        stroke="#000"
                        strokeWidth={0.48}
                    />
                </g>
                <g transform={`translate(0 ${shift})`}>
                    <g fill="#d9d9d9">
                        <rect x={left} y={ROW_LINES[0]} width={value - left} height={ROW_LINES[7] - ROW_LINES[0]} />
                        <rect x={middle} y={ROW_LINES[1]} width={contact - middle} height={ROW_LINES[4] - ROW_LINES[1]} />
                        <rect x={contact} y={ROW_LINES[4]} width={phone - contact} height={ROW_LINES[7] - ROW_LINES[4]} />
                    </g>
                    <g stroke="#000" strokeWidth={0.48} fill="none">
                        {ROW_LINES.map((y, index) =>
                            index === 2 || index === 3 ? (
                                // 출입장소 · 담당자 이름 칸은 세 줄이 합쳐져 있다
                                <path key={y} d={`M${value} ${y}H${middle}M${contact} ${y}H${right}`} />
                            ) : (
                                <path key={y} d={`M${left} ${y}H${right}`} />
                            )
                        )}
                        <path
                            d={
                                [left, value, right].map((x) => `M${x} ${ROW_LINES[0]}V${ROW_LINES[7]}`).join("") +
                                `M${middle} ${ROW_LINES[1]}V${ROW_LINES[4]}` +
                                `M${contact} ${ROW_LINES[1]}V${ROW_LINES[7]}` +
                                `M${phone} ${ROW_LINES[4]}V${ROW_LINES[7]}`
                            }
                        />
                        <rect
                            x={left}
                            y={RULES_BOX.top}
                            width={right - left}
                            height={RULES_BOX.bottom - RULES_BOX.top}
                        />
                    </g>

                    <PageText x={labelX} y={178.94} anchor="middle">출입일자(기간)</PageText>
                    <PageText x={153.86} y={178.94}>{texts.PERIOD}</PageText>
                    <PageText x={labelX} y={220.1} anchor="middle">출입장소</PageText>
                    <PageText x={center(middle, contact)} y={220.1} anchor="middle">담당자</PageText>
                    <PageText x={153.86} y={199.58}>{texts.PLACE1}</PageText>
                    <PageText x={153.86} y={220.1}>{texts.PLACE2}</PageText>
                    <PageText x={153.86} y={240.74}>{texts.PLACE3}</PageText>
                    <PageText x={386.59} y={199.58}>{texts.CONTACT1}</PageText>
                    <PageText x={386.59} y={220.1}>{texts.CONTACT2}</PageText>
                    <PageText x={labelX} y={261.38} anchor="middle">출입업체명 / 대표</PageText>
                    <PageText x={wideX} y={261.38} anchor="middle">㈜알티비 / 김영</PageText>
                    <PageText x={phoneLabelX} y={261.38} anchor="middle">연락처</PageText>
                    <PageText x={phoneX} y={261.38} anchor="middle">{texts.COMPANY_PHONE}</PageText>
                    <PageText x={labelX} y={281.93} anchor="middle">출입자 / 소속</PageText>
                    <PageText x={wideX} y={281.93} anchor="middle">{`${texts.MEMBER} / ㈜알티비`}</PageText>
                    <PageText x={phoneLabelX} y={281.93} anchor="middle">연락처</PageText>
                    <PageText x={phoneX} y={281.93} anchor="middle">{texts.MEMBER_PHONE}</PageText>
                    <PageText x={labelX} y={302.57} anchor="middle">출입차량(장비)명</PageText>
                    <PageText x={wideX} y={302.57} anchor="middle">{texts.VEHICLE_TYPE}</PageText>
                    <PageText x={phoneLabelX} y={302.57} anchor="middle">차량(장비)번호</PageText>
                    <PageText x={phoneX} y={302.57} anchor="middle">{texts.VEHICLE_PLATE}</PageText>

                    <PageText x={304.1} y={346.61} size={14.04} bold anchor="middle">
                        [안전수칙 준수사항]
                    </PageText>
                    {RULES.map(([from, to, y, text]) => (
                        <PageText key={y} x={from} y={y} size={9.96} bold width={to - from}>
                            {text}
                        </PageText>
                    ))}
                    <PageText x={77.54} y={656.14} size={12} bold width={453.5}>
                        본인은 상기의 안전수칙 준수사항을 숙지하였으며, 안전수칙을 위반하여 발생하는
                    </PageText>
                    <PageText x={176.54} y={676.9} size={12} bold width={255.5}>
                        불이익에 대해서는 감수할 것임을 서약합니다.
                    </PageText>
                    <PageText x={298.8} y={716.98} anchor="middle">
                        {`${texts.YEAR}년    ${texts.MONTH} 월    ${texts.DAY} 일`}
                    </PageText>
                    <PageText x={298.7} y={757.18} anchor="middle">
                        {`서약자 :               ${texts.SIGNER}     (서 명)`}
                    </PageText>
                    <PageText x={305.8} y={800.74} size={14.04} bold anchor="middle">
                        한화엔진 주식회사
                    </PageText>
                </g>
            </svg>
        </FormPreviewFrame>
    );
}
