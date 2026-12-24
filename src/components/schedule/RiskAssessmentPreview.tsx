import { memo, useEffect, useId, useState } from "react";
import { SIGNATURE_PEN_WIDTH, strokesToPath } from "../../lib/formSignature";
import { fitRiskSignature, type RiskAssessmentContent } from "../../lib/hyundaiRiskAssessmentXlsx";
import {
    BODY_COLUMNS,
    BODY_FIRST_ROW,
    FOOTER_ROW_HEIGHTS,
    RISK_PREVIEW,
    getSheetBox,
    loadRiskPreview,
    type RiskBodyLayout,
    type RiskText,
    type SheetBox,
} from "../../lib/hyundaiRiskSheet";
import { IconPlus } from "../icons/Icons";

/** 눌러서 고치는 칸 */
export type RiskPreviewTarget = {
    key: string;
    range: string;
    label: string;
    empty: boolean;
    onClick: () => void;
};

type RiskAssessmentPreviewProps = RiskAssessmentContent & { targets: RiskPreviewTarget[] };

const LINE_WIDTH = { medium: 0.66, thin: 0.14, hair: 0.14 };

function toPercentStyle(box: SheetBox, pageHeight: number) {
    const { x, y, width, height } = RISK_PREVIEW.toPage(box);
    return {
        left: `${(x / RISK_PREVIEW.width) * 100}%`,
        top: `${(y / pageHeight) * 100}%`,
        width: `${(width / RISK_PREVIEW.width) * 100}%`,
        height: `${(height / pageHeight) * 100}%`,
    };
}

function SheetText({ item, bodyRows }: { item: RiskText; bodyRows: number }) {
    const { range, lines, size, bold, align } = item;
    const box = RISK_PREVIEW.toPage(getSheetBox(range, bodyRows));
    const fontSize = size * RISK_PREVIEW.scale;
    const lineHeight = fontSize * RISK_PREVIEW.lineHeight;
    const middle = box.y + box.height / 2;
    const isLeft = align === "left";
    return (
        <text
            textAnchor={isLeft ? "start" : "middle"}
            fontSize={fontSize}
            fontWeight={bold ? "bold" : undefined}
            style={{ whiteSpace: "pre" }}
        >
            {lines.map((line, index) => (
                <tspan
                    key={index}
                    x={isLeft ? box.x + RISK_PREVIEW.padding : box.x + box.width / 2}
                    y={middle + (index - (lines.length - 1) / 2) * lineHeight + fontSize * 0.32}
                >
                    {line}
                </tspan>
            ))}
        </text>
    );
}

/** 본문의 칸 선. 엑셀에 넣는 테두리와 같은 자리다 */
function BodyLines({ layout }: { layout: RiskBodyLayout }) {
    const { bodyRows, infoRows, stepRows } = layout;
    const lastRow = BODY_FIRST_ROW + bodyRows + FOOTER_ROW_HEIGHTS.length - 1;
    const toBox = (from: string, to: string, firstRow: number, endRow: number) =>
        RISK_PREVIEW.toPage(getSheetBox(`${from}${firstRow}:${to}${endRow}`, bodyRows));
    const outline = toBox("A", "DA", BODY_FIRST_ROW, lastRow);
    const right = outline.x + outline.width;
    const info = toBox("A", "K", BODY_FIRST_ROW, lastRow);
    const step = toBox("AC", "AC", BODY_FIRST_ROW, BODY_FIRST_ROW);
    const footer = toBox("L", "DA", BODY_FIRST_ROW + bodyRows, lastRow);
    const topOf = (row: number) => toBox("A", "A", BODY_FIRST_ROW + row, BODY_FIRST_ROW + row);
    const stepLines = stepRows
        .filter((row) => row > 0)
        .map((row) => `M${step.x},${topOf(row).y}H${right}`);
    const infoLines = infoRows.flatMap((row) => {
        const { y, height } = topOf(row);
        const bottom = `M${info.x},${y + height}H${info.x + info.width}`;
        return row > 0 ? [`M${info.x},${y}H${info.x + info.width}`, bottom] : [bottom];
    });
    return (
        <g fill="none" stroke="#000">
            <path
                strokeWidth={LINE_WIDTH.medium}
                d={[
                    `M${outline.x},${outline.y}H${right}V${outline.y + outline.height}H${outline.x}Z`,
                    `M${footer.x},${footer.y}V${footer.y + footer.height}`,
                    `M${footer.x},${footer.y}H${right}`,
                    ...stepLines,
                ].join("")}
            />
            <path strokeWidth={LINE_WIDTH.hair} d={infoLines.join("")} />
            {BODY_COLUMNS.slice(1).map(({ key, from, left }) => {
                const { x } = toBox(from, from, BODY_FIRST_ROW, BODY_FIRST_ROW);
                return (
                    <path
                        key={key}
                        strokeWidth={LINE_WIDTH[left]}
                        d={`M${x},${outline.y}V${footer.y}`}
                    />
                );
            })}
        </g>
    );
}

const PreviewSheet = memo(function PreviewSheet({
    headTexts,
    layout,
}: Pick<RiskAssessmentContent, "headTexts" | "layout">) {
    const { bodyRows, texts, images } = layout;
    return (
        <>
            <BodyLines layout={layout} />
            {[...headTexts, ...texts]
                .filter(({ text }) => text)
                .map((item) => (
                    <SheetText key={item.range} item={item} bodyRows={bodyRows} />
                ))}
            {images.map(({ src, box }, index) => (
                <image key={index} href={src} {...RISK_PREVIEW.toPage(box)} />
            ))}
        </>
    );
});

/** 위험성평가 미리보기. 바탕과 채운 글자를 한 그림 안에 같은 글꼴로 그린다. */
export default function RiskAssessmentPreview({
    headTexts,
    layout,
    signatures,
    targets,
}: RiskAssessmentPreviewProps) {
    const clipId = useId();
    const [background, setBackground] = useState("");
    const { bodyRows } = layout;
    const pageHeight = RISK_PREVIEW.getHeight(bodyRows);
    const bodyTop = RISK_PREVIEW.toPage(getSheetBox(`A${BODY_FIRST_ROW}:A${BODY_FIRST_ROW}`)).y;

    useEffect(() => {
        let cancelled = false;
        loadRiskPreview()
            .then((loaded) => {
                if (!cancelled) setBackground(loaded);
            })
            .catch((err) => console.error("미리보기 불러오기 실패:", err));
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <div className="overflow-x-auto">
            <div
                className="relative w-full min-w-[860px] border border-gray-200 bg-white shadow-sm"
                style={{ aspectRatio: `${RISK_PREVIEW.width} / ${pageHeight}` }}
            >
                <svg
                    viewBox={`0 0 ${RISK_PREVIEW.width} ${pageHeight}`}
                    className="absolute inset-0 h-full w-full"
                    fontFamily={RISK_PREVIEW.font}
                    role="img"
                    aria-label="비일상작업 위험성평가 미리보기"
                >
                    <clipPath id={clipId}>
                        <rect width={RISK_PREVIEW.width} height={bodyTop} />
                    </clipPath>
                    {/* 저장소에 든 양식 그림이다 (사용자가 넣은 내용이 아니다) */}
                    <g clipPath={`url(#${clipId})`} dangerouslySetInnerHTML={{ __html: background }} />
                    <PreviewSheet headTexts={headTexts} layout={layout} />
                    {signatures.map(({ range, signature }) => {
                        const box = RISK_PREVIEW.toPage(fitRiskSignature(range, signature));
                        return signature.kind === "image" ? (
                            <image key={range} href={signature.url} {...box} />
                        ) : (
                            <path
                                key={range}
                                d={strokesToPath(signature.strokes, box.width, box.height)}
                                transform={`translate(${box.x} ${box.y})`}
                                fill="none"
                                stroke="#000"
                                strokeWidth={SIGNATURE_PEN_WIDTH * RISK_PREVIEW.scale}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        );
                    })}
                </svg>
                {targets.map(({ key, range, label, empty, onClick }) => (
                    <button
                        key={key}
                        type="button"
                        aria-label={label}
                        title={label}
                        onClick={onClick}
                        className="absolute flex cursor-pointer items-center justify-center bg-blue-500/5 text-blue-400 outline-none ring-inset transition-colors hover:bg-blue-500/15 hover:ring-1 hover:ring-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500"
                        style={toPercentStyle(getSheetBox(range), pageHeight)}
                    >
                        {empty ? <IconPlus className="h-3 w-3" /> : null}
                    </button>
                ))}
            </div>
        </div>
    );
}
