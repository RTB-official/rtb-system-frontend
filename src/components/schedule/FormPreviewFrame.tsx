import { useEffect, useRef, type ReactNode } from "react";
import type { FormSignatureState } from "../../hooks/useFormSignature";
import type { FormPageBox } from "../../lib/formSignature";
import Button from "../common/Button";
import FormSignatureLayer from "./FormSignatureLayer";

type FormPreviewFrameProps = {
    page: FormPageBox;
    signature: FormSignatureState;
    /** 쪽을 꽉 채우는 양식 그림 */
    children: ReactNode;
};

/** 양식 미리보기의 틀. 그 위에서 서명을 옮기거나 그린다. */
export default function FormPreviewFrame({ page, signature, children }: FormPreviewFrameProps) {
    const { drawing, strokes } = signature;
    const containerRef = useRef<HTMLDivElement>(null);

    // 폰에서는 양식이 화면 아래에 있으므로 그리기를 시작하면 서명 자리가 보이게 옮긴다
    useEffect(() => {
        if (drawing) containerRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, [drawing]);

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
                {children}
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
