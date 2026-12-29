import type { FormSignatureState } from "../../hooks/useFormSignature";
import { layoutPledgePage, type PledgeItem } from "../../lib/hanwhaPledgePage";
import {
    HANWHA_PLEDGE_PAGE,
    PLEDGE_FONT,
    WIDE_SPACE_EXTRA,
    splitWideSpaces,
    type HanwhaPledgeValues,
} from "../../lib/hanwhaPledgeSheet";
import FormPreviewFrame from "./FormPreviewFrame";

const gray = (level: number) => `rgb(${Array(3).fill(Math.round(level * 255)).join(" ")})`;

function PageItem({ item }: { item: PledgeItem }) {
    if (item.kind === "rect") {
        const { x, y, width, height, fill, stroke } = item;
        return (
            <rect
                x={x}
                y={y}
                width={width}
                height={height}
                fill={fill === undefined ? "none" : gray(fill)}
                stroke={stroke ? "#000" : "none"}
                strokeWidth={stroke}
            />
        );
    }
    if (item.kind === "line") {
        const { x1, y1, x2, y2, stroke } = item;
        return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#000" strokeWidth={stroke} />;
    }
    return (
        <text
            x={item.x}
            y={item.y}
            fontSize={item.size}
            fontWeight={item.bold ? 700 : 400}
            textAnchor={item.anchor}
            textLength={item.width}
            lengthAdjust={item.width ? "spacingAndGlyphs" : undefined}
            style={{ whiteSpace: "pre" }}
        >
            {splitWideSpaces(item.text).map((part, index) =>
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

/** 서약서 미리보기. 워드 · PDF 와 같은 글자를 같은 자리에 그린다. */
export default function HanwhaPledgePreview({ values, signature }: HanwhaPledgePreviewProps) {
    const page = HANWHA_PLEDGE_PAGE;
    return (
        <FormPreviewFrame page={page} signature={signature}>
            <svg
                viewBox={`0 0 ${page.width} ${page.height}`}
                className="absolute inset-0 h-full w-full"
                role="img"
                aria-label={`${values.memberName.trim()} 서약서 미리보기`}
                fontFamily={PLEDGE_FONT}
                fill="#000"
            >
                {layoutPledgePage(values).map((item, index) => (
                    <PageItem key={index} item={item} />
                ))}
            </svg>
        </FormPreviewFrame>
    );
}
