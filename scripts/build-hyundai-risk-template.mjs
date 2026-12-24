// 현대 비일상작업 위험성평가 양식(엑셀)과 미리보기 바탕을 만든다. 양식이 바뀔 때만 다시 실행한다.
//   node scripts/build-hyundai-risk-template.mjs "<받은 양식.xlsx>" "<그 양식을 엑셀에서 PDF 로 저장한 파일>"
//
// 하는 일
//  1. 받은 엑셀에서 작성자 정보 · 저장 경로 · 프린터 정보를 버린다 (칸 · 서식 · 그림은 그대로 둔다)
//  2. PDF 를 미리보기 바탕(*.svg)으로 바꾼다. 화면에서 채워 넣는 글자는 바탕에서 뺀다
//     본문(11행부터)은 내용에 따라 줄 수가 바뀌어 화면에서 그리므로 바탕에 두지 않는다
//     글자는 선이 아닌 글자로 두어, 채워 넣는 글자와 같은 글꼴 · 같은 선명도로 보인다
//
// mupdf 는 이 스크립트에서만 쓰므로 package.json 에 없다. 실행 전에 따로 설치한다: npm i --no-save mupdf
import fs from "node:fs";
import JSZip from "jszip";
import * as mupdf from "mupdf";

const [sourceXlsx, sourcePdf] = process.argv.slice(2);
if (!sourceXlsx || !sourcePdf) throw new Error("받은 양식(.xlsx)과 PDF 를 넣어 주세요.");
const ASSETS = new URL("../src/assets/forms/", import.meta.url);
const NAME = "hyundai-risk-assessment";

/** 화면에서 채워 넣는 자리의 예시 글자 */
const PLACEHOLDERS = [
    "EMD 대형엔진 m공장",
    "Ship name",
    "Ship name_Work Item",
    "yyyy-mm-dd",
    "작성자 / RTB",
    "mm 月 dd日",
    "mm 月 dd 日",
    "n 명",
];

const zip = await JSZip.loadAsync(fs.readFileSync(sourceXlsx));
async function edit(path, change) {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} 이 없습니다.`);
    zip.file(path, change(await file.async("string")), { createFolders: false });
}
await edit("xl/workbook.xml", (xml) =>
    xml.replace(/<mc:AlternateContent[\s\S]*?<\/mc:AlternateContent>/, "")
);
await edit("docProps/core.xml", (xml) =>
    xml
        .replace(/<dc:creator>[^<]*<\/dc:creator>/, "<dc:creator></dc:creator>")
        .replace(/<cp:lastModifiedBy>[^<]*<\/cp:lastModifiedBy>/, "")
);
await edit("xl/worksheets/_rels/sheet1.xml.rels", (xml) =>
    xml.replace(/<Relationship [^>]*printerSettings[^>]*\/>/, "")
);
await edit("xl/worksheets/sheet1.xml", (xml) =>
    xml.replace(/(<pageSetup [^>]*?) r:id="[^"]*"/, "$1")
);
zip.remove("xl/printerSettings");
fs.writeFileSync(
    new URL(`${NAME}.xlsx`, ASSETS),
    await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
);

const page = mupdf.Document.openDocument(fs.readFileSync(sourcePdf), "application/pdf").loadPage(0);
const buffer = new mupdf.Buffer();
const writer = new mupdf.DocumentWriter(buffer, "svg", "text=text");
page.run(writer.beginPage(page.getBounds()), mupdf.Matrix.identity);
writer.endPage();
writer.close();

const decode = (text) =>
    text.replace(/&#x([0-9a-f]+);/gi, (_all, hex) => String.fromCodePoint(parseInt(hex, 16)));
const left = new Set(PLACEHOLDERS);
/** 본문의 위쪽 경계. PDF 좌표는 아래에서 위로 커진다 */
const BODY_TOP = 425;
/** 바탕에 남길 줄인지 (표 머리 위쪽의 글자와 선) */
function isAboveBody(line) {
    if (line.startsWith("<text")) return -Number(line.match(/tspan y="([^"]+)"/)[1]) > BODY_TOP;
    if (!line.startsWith("<path")) return true;
    const path = line.match(/ d="([^"]+)"/)[1];
    const heights = [...path.matchAll(/-?[\d.]+ (-?[\d.]+)|V(-?[\d.]+)/g)].map((m) => Number(m[1] ?? m[2]));
    return Math.max(...heights) > BODY_TOP + 0.6;
}
const svg = buffer
    .asString()
    // 칸마다 붙은 자르기 영역은 필요 없고, 높이가 0 인 그림은 보이지 않는다
    .replace(/<defs>[\s\S]*?<\/defs>/, "")
    .replace(/<image[^>]*\/>/g, "")
    .replace(/<use [^>]*\/>/g, "")
    .replace(/<\/?g[^>]*>/g, "")
    .replace(/<text[^>]*>([\s\S]*?)<\/text>/g, (element, inner) => {
        const text = decode(inner.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
        if (!text) return "";
        if (!PLACEHOLDERS.includes(text)) {
            return decode(element).replaceAll('font-family="Malgun Gothic"', "");
        }
        left.delete(text);
        return "";
    })
    .replace(/ xmlns:(xlink|inkscape)="[^"]*"/g, "")
    .replace(/\n+/g, "\n")
    .split("\n")
    .filter(isAboveBody)
    .join("\n");
if (left.size > 0) throw new Error(`PDF 에서 찾지 못한 글자: ${[...left].join(", ")}`);
fs.writeFileSync(new URL(`${NAME}.svg`, ASSETS), svg);
console.log(`${NAME}.svg ${svg.length}`);
