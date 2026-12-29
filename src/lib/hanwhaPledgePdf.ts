// 일정 등록 > 양식 작성 > 한화 > 출입자 안전수칙 준수 서약서 (PDF)
// 미리보기와 같은 목록(hanwhaPledgePage)을 그린다. 여러 사람이면 한 사람에 한 쪽씩 한 파일로 묶는다.
// 맑은 고딕이 든 바탕 파일은 scripts/build-hanwha-pledge-fonts.mjs 로 만든다.
import type { PDFFont } from "pdf-lib";
import baseUrl from "../assets/forms/hanwha-pledge-base.pdf?url";
import { drawSignatureOnPdf } from "./formSignature";
import type { HanwhaPledge } from "./hanwhaPledgeDocx";
import { PLEDGE_GLYPHS } from "./hanwhaPledgeGlyphs";
import { layoutPledgePage, type PledgeItem, type PledgeText } from "./hanwhaPledgePage";
import {
    HANWHA_PLEDGE_PAGE,
    WIDE_SPACE_EXTRA,
    measurePledgeText,
    pledgeCharWidth,
    splitWideSpaces,
    type PledgeWeight,
} from "./hanwhaPledgeSheet";

const FALLBACK_FONT_URLS: Record<PledgeWeight, string> = {
    normal: "/fonts/NanumGothic-Regular.ttf",
    bold: "/fonts/NanumGothic-Bold.ttf",
};

/** 바탕 파일의 맑은 고딕에 없는 글자 */
type MissingText = { text: string; x: number; y: number; size: number; weight: PledgeWeight };

const GLYPH_CODES = new Map(
    [...PLEDGE_GLYPHS].map((char, index) => [char, (index + 1).toString(16).padStart(4, "0")])
);

async function fetchBytes(url: string, errorMessage: string): Promise<ArrayBuffer> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(errorMessage);
    return response.arrayBuffer();
}

const n = (value: number) => value.toFixed(3);

function drawText(item: PledgeText, y: number, missing: MissingText[]): string {
    const weight: PledgeWeight = item.bold ? "bold" : "normal";
    const natural = measurePledgeText(item.text, item.size, weight);
    const scale = item.width && natural > 0 ? item.width / natural : 1;
    let x = item.anchor === "middle" ? item.x - (natural * scale) / 2 : item.x;
    const commands = [
        `BT /${item.bold ? "PledgeBold" : "PledgeRegular"} ${n(item.size)} Tf ${n(scale * 100)} Tz`,
    ];
    let run = { x, codes: "" };
    const flush = () => {
        if (run.codes) commands.push(`1 0 0 1 ${n(run.x)} ${n(y)} Tm <${run.codes}> Tj`);
    };
    for (const part of splitWideSpaces(item.text)) {
        for (const char of part.text) {
            const code = GLYPH_CODES.get(char);
            if (code) {
                run.codes += code;
            } else {
                missing.push({ text: char, x, y, size: item.size, weight });
            }
            x += pledgeCharWidth(char, weight) * item.size * scale;
            if (!code) {
                flush();
                run = { x, codes: "" };
            }
        }
        // 넓은 빈칸 뒤의 글자는 자리를 다시 잡는다
        if (part.wide) {
            flush();
            x += part.text.length * WIDE_SPACE_EXTRA * item.size * scale;
            run = { x, codes: "" };
        }
    }
    flush();
    commands.push("ET");
    return commands.join("\n");
}

function drawItem(item: PledgeItem, missing: MissingText[]): string {
    // PDF 의 y 는 아래에서 위로 커진다
    const flip = (y: number) => HANWHA_PLEDGE_PAGE.height - y;
    if (item.kind === "text") return drawText(item, flip(item.y), missing);
    if (item.kind === "line") {
        return `${n(item.stroke)} w ${n(item.x1)} ${n(flip(item.y1))} m ${n(item.x2)} ${n(flip(item.y2))} l S`;
    }
    const box = `${n(item.x)} ${n(flip(item.y + item.height))} ${n(item.width)} ${n(item.height)} re`;
    const commands: string[] = [];
    if (item.fill !== undefined) commands.push(`q ${n(item.fill)} g ${box} f Q`);
    if (item.stroke) commands.push(`${n(item.stroke)} w ${box} S`);
    return commands.join("\n");
}

/** 서약서를 한 사람에 한 쪽씩, 한 PDF 로 만든다 */
export async function buildHanwhaPledgePdf(pledges: HanwhaPledge[]): Promise<Blob> {
    // PDF 라이브러리와 글꼴은 내려받을 때만 불러온다
    const [{ PDFDict, PDFDocument, PDFName }, base] = await Promise.all([
        import("pdf-lib"),
        fetchBytes(baseUrl, "양식을 불러오지 못했습니다."),
    ]);
    const doc = await PDFDocument.load(base);
    const { width, height } = HANWHA_PLEDGE_PAGE;
    const fonts = doc.getPage(0).node.Resources()?.lookup(PDFName.of("Font"));
    if (!(fonts instanceof PDFDict)) throw new Error("양식을 읽지 못했습니다.");

    const fallbackFonts = new Map<PledgeWeight, Promise<PDFFont>>();
    const loadFallback = (weight: PledgeWeight) => {
        const loaded =
            fallbackFonts.get(weight) ??
            Promise.all([
                import("@pdf-lib/fontkit"),
                fetchBytes(FALLBACK_FONT_URLS[weight], "글꼴을 불러오지 못했습니다."),
            ]).then(([{ default: fontkit }, bytes]) => {
                doc.registerFontkit(fontkit);
                return doc.embedFont(bytes, { subset: true });
            });
        fallbackFonts.set(weight, loaded);
        return loaded;
    };

    for (const [index, { values, signature }] of pledges.entries()) {
        const page = index === 0 ? doc.getPage(0) : doc.addPage([width, height]);
        // 글꼴은 모든 쪽이 함께 쓰고, 목록은 쪽마다 나눈다 (서명 그림 등이 쪽마다 더해진다)
        page.node.set(PDFName.of("Resources"), doc.context.obj({ Font: fonts.clone() }));
        const missing: MissingText[] = [];
        const content = layoutPledgePage(values).map((item) => drawItem(item, missing));
        page.node.set(
            PDFName.of("Contents"),
            doc.context.register(doc.context.flateStream(`q\n${content.join("\n")}\nQ\n`))
        );
        for (const { weight, text, ...options } of missing) {
            page.drawText(text, { ...options, font: await loadFallback(weight) });
        }
        if (signature) {
            await drawSignatureOnPdf(doc, page, HANWHA_PLEDGE_PAGE, signature.signature, signature.placement);
        }
    }
    return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
}
