// 한화엔진 「출입자 안전수칙 준수 서약서」 PDF 의 바탕(빈 쪽 + 맑은 고딕)을 만든다. 글자를 늘릴 때만 다시 실행한다.
//   node scripts/build-hanwha-pledge-fonts.mjs [C:/Windows/Fonts]
//
// 맑은 고딕은 문서 편집용 포함이 허용된 글꼴이라 PDF 안에 넣는다. 글꼴 파일은 따로 두지 않는다.
// 서약서의 글자와 선은 src/lib/hanwhaPledgePdf.ts 가 그린다.
import fs from "node:fs";
import fontkitModule from "@pdf-lib/fontkit";
import { PDFDocument, PDFName } from "pdf-lib";

const fontkit = fontkitModule.default ?? fontkitModule;
const [fontDir = "C:/Windows/Fonts"] = process.argv.slice(2);
const OUT_PDF = new URL("../src/assets/forms/hanwha-pledge-base.pdf", import.meta.url);
const OUT_GLYPHS = new URL("../src/lib/hanwhaPledgeGlyphs.ts", import.meta.url);

const files = ["malgun.ttf", "malgunbd.ttf"].map((name) => fs.readFileSync(`${fontDir}/${name}`));
const faces = files.map((file) => fontkit.create(file));

/** 완성형(KS X 1001)의 한 줄 */
const eucKr = new TextDecoder("euc-kr");
const row = (lead) => Array.from({ length: 94 }, (_, i) => eucKr.decode(Uint8Array.of(lead, 0xa1 + i)));
const candidates = [
    ...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)),
    // 한글 2350자
    ...Array.from({ length: 25 }, (_, i) => row(0xb0 + i)).flat(),
    // 기호 · 단위 · 원문자
    ...[0xa1, 0xa2, 0xa7, 0xa8, 0xa9].flatMap(row),
];
// 글자마다 모양이 하나씩 있는 것만 넣는다 (PDF 안의 글자 번호 = 순서 + 1)
const seen = faces.map(() => new Set());
const glyphs = [...new Set(candidates)].filter((char) => {
    // \u00ad: 화면에 보이지 않는 붙임표
    if ([...char].length !== 1 || char === "\ufffd" || char === "\u00ad") return false;
    const ids = faces.map((face) => face.glyphForCodePoint(char.codePointAt(0)).id);
    if (ids.some((id, i) => id === 0 || seen[i].has(id))) return false;
    ids.forEach((id, i) => seen[i].add(id));
    return true;
});

const doc = await PDFDocument.create({ updateMetadata: false });
doc.registerFontkit(fontkit);
const page = doc.addPage([595.32, 841.92]);
const fonts = doc.context.obj({});
for (const [i, name] of ["PledgeRegular", "PledgeBold"].entries()) {
    const font = await doc.embedFont(files[i], { subset: true });
    glyphs.forEach((char, index) => {
        if (parseInt(font.encodeText(char).asString(), 16) !== index + 1) {
            throw new Error(`글자 번호가 순서대로가 아닙니다: ${char}`);
        }
    });
    fonts.set(PDFName.of(name), font.ref);
}
page.node.set(PDFName.of("Resources"), doc.context.obj({ Font: fonts }));
fs.writeFileSync(OUT_PDF, await doc.save());

/** 글자 크기 1 일 때의 폭. 1 인 글자(한글 등)는 적지 않는다 */
const widthsOf = (face) =>
    Object.fromEntries(
        glyphs
            .map((char) => [char, face.glyphForCodePoint(char.codePointAt(0)).advanceWidth / face.unitsPerEm])
            .filter(([, width]) => width !== 1)
            .map(([char, width]) => [char, Number(width.toFixed(4))])
    );
fs.writeFileSync(
    OUT_GLYPHS,
    `// scripts/build-hanwha-pledge-fonts.mjs 가 만든 파일. 직접 고치지 않는다.
/** hanwha-pledge-base.pdf 에 넣어 둔 맑은 고딕 글자. PDF 안의 글자 번호 = 이 순서 + 1 */
export const PLEDGE_GLYPHS =
    ${JSON.stringify(glyphs.join(""))};
/** 글자 크기 1 일 때의 폭. 여기 없는 글자는 1 */
export const PLEDGE_GLYPH_WIDTHS: Record<"normal" | "bold", Record<string, number>> = {
    normal: ${JSON.stringify(widthsOf(faces[0]))},
    bold: ${JSON.stringify(widthsOf(faces[1]))},
};
`
);
console.log("글자", glyphs.length, "· PDF", fs.statSync(OUT_PDF).size);
