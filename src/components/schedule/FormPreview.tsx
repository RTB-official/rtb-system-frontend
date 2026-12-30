import { useEffect, useMemo, useState } from "react";
import type { FormSignatureState } from "../../hooks/useFormSignature";
import {
    getFormPreviewGlyphs,
    loadFormOutlines,
    type FormTemplate,
    type FormText,
} from "../../lib/formPdf";
import FormPreviewFrame from "./FormPreviewFrame";

type FormPreviewProps = {
    title: string;
    template: FormTemplate;
    texts: FormText[];
    signature: FormSignatureState;
};

/** 양식 미리보기. PDF 와 같은 글자 모양 · 같은 자리로 그리고, 그 위에서 서명을 옮기거나 그린다. */
export default function FormPreview({ title, template, texts, signature }: FormPreviewProps) {
    const { page } = template;
    const [outlines, setOutlines] = useState<string[] | null>(null);

    useEffect(() => {
        let cancelled = false;
        loadFormOutlines()
            .then((loaded) => {
                if (!cancelled) setOutlines(loaded);
            })
            .catch((err) => console.error("미리보기 글자 불러오기 실패:", err));
        return () => {
            cancelled = true;
        };
    }, []);

    const glyphs = useMemo(
        () => (outlines ? getFormPreviewGlyphs(template, texts, outlines) : []),
        [template, texts, outlines]
    );

    return (
        <FormPreviewFrame page={page} signature={signature}>
            <img
                src={template.previewUrl}
                alt={`${title} 미리보기`}
                draggable={false}
                className="absolute inset-0 h-full w-full"
            />
            <svg
                viewBox={`0 0 ${page.width} ${page.height}`}
                className="absolute inset-0 h-full w-full"
                role="img"
                aria-label={texts
                    .map((item) => item.lines.join(" ").trim())
                    .filter(Boolean)
                    .join(", ")}
            >
                {glyphs.map((glyph, index) =>
                    glyph.path !== null ? (
                        <path
                            key={index}
                            d={glyph.path}
                            transform={`translate(${glyph.x} ${glyph.y}) scale(${glyph.size / 1000})`}
                        />
                    ) : (
                        <text
                            key={index}
                            x={glyph.x}
                            y={glyph.y}
                            fontSize={glyph.size}
                            fontFamily='Gulim, "굴림", NanumGothic, sans-serif'
                            // 아주 조금 기울여, 작은 굴림이 화면용 도트 글꼴로 바뀌지 않게 한다
                            transform={`rotate(0.05 ${glyph.x} ${glyph.y})`}
                        >
                            {glyph.char}
                        </text>
                    )
                )}
            </svg>
        </FormPreviewFrame>
    );
}
