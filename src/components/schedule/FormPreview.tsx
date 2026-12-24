import { useEffect, useMemo, useRef, useState } from "react";
import type { FormSignatureState } from "../../hooks/useFormSignature";
import {
    getFormPreviewGlyphs,
    loadFormOutlines,
    type FormTemplate,
    type FormText,
} from "../../lib/formPdf";
import Button from "../common/Button";
import FormSignatureLayer from "./FormSignatureLayer";

type FormPreviewProps = {
    title: string;
    template: FormTemplate;
    texts: FormText[];
    signature: FormSignatureState;
};

/** 양식 미리보기. PDF 와 같은 글자 모양 · 같은 자리로 그리고, 그 위에서 서명을 옮기거나 그린다. */
export default function FormPreview({ title, template, texts, signature }: FormPreviewProps) {
    const { page } = template;
    const { drawing, strokes } = signature;
    const containerRef = useRef<HTMLDivElement>(null);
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

    // 폰에서는 양식이 화면 아래에 있으므로 그리기를 시작하면 서명 자리가 보이게 옮긴다
    useEffect(() => {
        if (drawing) containerRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, [drawing]);

    const glyphs = useMemo(
        () => (outlines ? getFormPreviewGlyphs(template, texts, outlines) : []),
        [template, texts, outlines]
    );

    return (
        <div ref={containerRef} className="w-full max-w-[720px]">
            {drawing ? (
                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border border-b-0 border-gray-200 bg-white px-3 py-2">
                    <span className="text-sm font-medium text-gray-700">양식 위에 서명하세요</span>
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={signature.cancelDrawing}
                        >
                            취소
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={strokes.length === 0}
                            onClick={() => signature.setStrokes([])}
                        >
                            지우기
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            disabled={strokes.length === 0}
                            onClick={signature.finishDrawing}
                        >
                            완료
                        </Button>
                    </div>
                </div>
            ) : null}
            <div
                className="relative w-full overflow-hidden border border-gray-200 bg-white shadow-sm"
                style={{ aspectRatio: `${page.width} / ${page.height}` }}
            >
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
                <FormSignatureLayer
                    page={page}
                    signature={signature.signature}
                    placement={signature.placement}
                    onPlacementChange={signature.move}
                    drawing={drawing}
                    strokes={strokes}
                    onStrokesChange={signature.setStrokes}
                />
            </div>
        </div>
    );
}
