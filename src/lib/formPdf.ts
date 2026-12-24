// 받은 양식 PDF 의 본문을 고쳐 글자와 서명을 넣는다 (일정 등록 > 양식 작성).
// 양식 파일에는 바뀌는 자리마다 %%NAME%% 같은 표시와 원본과 같은 굴림 글자가 들어 있다.
// 양식 파일은 scripts/build-hyundai-form-templates.mjs 로 만든다.
import { FORM_EXTRA_GLYPHS, FORM_GLYPHS, FORM_GLYPH_WIDTHS } from "./formGlyphs";
import {
    drawSignatureOnPdf,
    type FormPageBox,
    type FormSignature,
    type SignaturePlacement,
} from "./formSignature";

const FALLBACK_FONT_URL = "/fonts/NanumGothic-Regular.ttf";

export type FormTemplate = {
    pdfUrl: string;
    /** 글자를 넣기 전의 양식 (SVG. 채워 넣는 글자와 선명도가 같다) */
    previewUrl: string;
    /** 양식 PDF 의 쪽 영역 (MediaBox, pt). y 는 아래에서 위로 커진다 */
    page: FormPageBox;
    /** 서명의 처음 자리: 「(인)」 위 (쪽 왼쪽 위 기준 pt) */
    signatureBox: SignaturePlacement;
};

/** 양식에 들어갈 글자. 미리보기와 PDF 가 같은 값을 쓴다. */
export type FormText = {
    /** 양식 본문의 표시 이름 (%%SLOT%%) */
    slot: string;
    lines: string[];
    size: number;
    align: "left" | "center" | "right";
    /** align 기준 가로 위치 (pt) */
    x: number;
    /** 첫 줄 글자 밑선 (pt) */
    y: number;
    lineHeight?: number;
    /** 글자 사이 간격 (pt) */
    letterSpacing?: number;
};

export type PlacedSignature = { signature: FormSignature; placement: SignaturePlacement };

export function measureFormText(text: string, size: number, letterSpacing = 0): number {
    const chars = [...text];
    const width = chars.reduce((sum, char) => sum + (FORM_GLYPH_WIDTHS[char] ?? 1), 0);
    return width * size + letterSpacing * Math.max(0, chars.length - 1);
}

/** 폭에 맞춰 낱말 단위로 줄을 나눈다. 직접 넣은 줄바꿈은 그대로 둔다. */
export function wrapFormText(text: string, size: number, maxWidth: number): string[] {
    const fits = (line: string) => measureFormText(line, size) <= maxWidth;
    return text.split("\n").flatMap((paragraph) => {
        const lines: string[] = [];
        let line = "";
        // 낱말과 그 앞의 공백을 함께 다룬다 (문단 들여쓰기 유지)
        for (const piece of paragraph.match(/\s*\S+/g) ?? []) {
            if (fits(line + piece)) {
                line += piece;
                continue;
            }
            if (line) lines.push(line);
            line = "";
            // 한 낱말이 한 줄보다 길면 글자 단위로 나눈다
            for (const char of line === "" && lines.length > 0 ? piece.trimStart() : piece) {
                if (line && !fits(line + char)) {
                    lines.push(line);
                    line = "";
                }
                line += char;
            }
        }
        return [...lines, line];
    });
}

type PlacedLine = { text: string; x: number; y: number };

function placeLines(item: FormText): PlacedLine[] {
    return item.lines.map((text, index) => {
        const width = measureFormText(text, item.size, item.letterSpacing);
        const shift = item.align === "left" ? 0 : item.align === "right" ? width : width / 2;
        return { text, x: item.x - shift, y: item.y - index * (item.lineHeight ?? 0) };
    });
}

/** 양식의 굴림으로 적을 수 있는 부분과 없는 글자를 나눈다 */
function splitByGlyphs(line: PlacedLine, item: FormText) {
    const runs: { x: number; text: string; hex: string | null }[] = [];
    let x = line.x;
    for (const char of line.text) {
        let index = FORM_GLYPHS.indexOf(char);
        if (index < 0) {
            const extra = FORM_EXTRA_GLYPHS.indexOf(char);
            if (extra >= 0) index = FORM_GLYPHS.length + extra;
        }
        const hex = index < 0 ? null : (index + 1).toString(16).padStart(4, "0");
        const last = runs[runs.length - 1];
        if (last && (last.hex === null) === (hex === null)) {
            last.text += char;
            if (hex !== null) last.hex += hex;
        } else {
            runs.push({ x, text: char, hex });
        }
        x += measureFormText(char, item.size) + (item.letterSpacing ?? 0);
    }
    return runs;
}

/** 미리보기용 글자 하나. 좌표는 쪽 왼쪽 위 기준 pt, path 는 크기 1000 기준 모양 */
export type FormPreviewGlyph = { char: string; path: string | null; x: number; y: number; size: number };

/** PDF 에 들어가는 것과 같은 글자 모양. 미리보기를 열 때만 불러온다. */
export async function loadFormOutlines(): Promise<string[]> {
    return (await import("../assets/forms/form-glyphs.json")).default;
}

export function getFormPreviewGlyphs(
    template: FormTemplate,
    texts: FormText[],
    outlines: string[]
): FormPreviewGlyph[] {
    return texts.flatMap((item) =>
        placeLines(item).flatMap((line) => {
            let x = line.x - template.page.x;
            const y = template.page.y + template.page.height - line.y;
            return [...line.text].map((char) => {
                const glyph = { char, path: outlines[FORM_GLYPHS.indexOf(char)] ?? null, x, y, size: item.size };
                x += measureFormText(char, item.size) + (item.letterSpacing ?? 0);
                return glyph;
            });
        })
    );
}

async function fetchBytes(url: string, errorMessage: string): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(errorMessage);
    return res.arrayBuffer();
}

export async function buildFormPdf(
    template: FormTemplate,
    texts: FormText[],
    signed: PlacedSignature | null
): Promise<Blob> {
    // PDF 편집 라이브러리는 내려받을 때만 불러온다
    const [{ PDFDocument, PDFName, PDFRawStream, decodePDFRawStream }, bytes] = await Promise.all([
        import("pdf-lib"),
        fetchBytes(template.pdfUrl, "양식을 불러오지 못했습니다."),
    ]);
    const doc = await PDFDocument.load(bytes);
    const page = doc.getPage(0);

    const stream = page.node.Contents();
    if (!(stream instanceof PDFRawStream)) throw new Error("양식을 읽지 못했습니다.");
    let content = "";
    for (const byte of decodePDFRawStream(stream).decode()) content += String.fromCharCode(byte);

    // 양식 본문의 %%NAME%% 같은 표시를 글자로 바꾼다
    const missing: { x: number; y: number; text: string; size: number }[] = [];
    for (const item of texts) {
        const slot = `%%${item.slot}%%`;
        if (!content.includes(slot)) throw new Error("양식을 읽지 못했습니다.");
        const commands = [`/FormGulim ${item.size.toFixed(3)} Tf`];
        if (item.letterSpacing) commands.push(`${item.letterSpacing} Tc`);
        for (const line of placeLines(item)) {
            for (const run of splitByGlyphs(line, item)) {
                if (run.hex === null) {
                    missing.push({ x: run.x, y: line.y, text: run.text, size: item.size });
                } else {
                    commands.push(`1 0 0 1 ${run.x.toFixed(3)} ${line.y.toFixed(3)} Tm <${run.hex}> Tj`);
                }
            }
        }
        content = content.replace(slot, commands.join("\n"));
    }
    page.node.set(
        PDFName.of("Contents"),
        doc.context.register(
            doc.context.flateStream(Uint8Array.from(content, (char) => char.charCodeAt(0)))
        )
    );

    // 양식의 굴림에 없는 드문 글자만 나눔고딕으로 적는다
    if (missing.length > 0) {
        const [{ default: fontkit }, fontBytes] = await Promise.all([
            import("@pdf-lib/fontkit"),
            fetchBytes(FALLBACK_FONT_URL, "글꼴을 불러오지 못했습니다."),
        ]);
        doc.registerFontkit(fontkit);
        const font = await doc.embedFont(fontBytes, { subset: true });
        for (const { text, ...options } of missing) page.drawText(text, { ...options, font });
    }

    if (signed) {
        await drawSignatureOnPdf(doc, page, template.page, signed.signature, signed.placement);
    }

    return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
}

export function downloadBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    // 직접 적은 이름에 파일 이름으로 쓸 수 없는 글자가 있을 수 있다
    link.download = fileName.replace(/[\\/:*?"<>|]/g, "_");
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}
