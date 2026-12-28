// 유니패스 승선신고서 승선자명단 양식(엑셀)을 만든다. 양식이 바뀔 때만 다시 실행한다.
//   node scripts/build-unipass-crew-template.mjs "<받은 양식.xlsx>"
//
// 받은 엑셀에서 5행부터의 명단(이름 · 생년월일 · 여권번호 · 주소)과 저장 경로 · 저장한 사람 · 프린터 정보를 버린다.
// 안내 문구 · 제목 줄 · sample 시트는 받은 그대로 둔다.
import fs from "node:fs";
import JSZip from "jszip";

const [sourceXlsx] = process.argv.slice(2);
if (!sourceXlsx) throw new Error("받은 양식(.xlsx)을 넣어 주세요.");
const TARGET = new URL("../src/assets/forms/unipass-crew.xlsx", import.meta.url);
const SHEETS = ["xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"];

const zip = await JSZip.loadAsync(fs.readFileSync(sourceXlsx));
const read = (path) => zip.file(path).async("string");
async function edit(path, pattern, replacement) {
    const before = await read(path);
    const after = before.replace(pattern, replacement);
    if (after === before) throw new Error(`${path} 에서 바꿀 곳을 찾지 못했습니다.`);
    zip.file(path, after, { createFolders: false });
}

await edit(SHEETS[0], /<row r="([5-9]|\d{2,})"[\s\S]*<\/row>(?=<\/sheetData>)/, "");
await edit(SHEETS[0], /<dimension ref="[^"]*"\/>/, '<dimension ref="A1:K4"/>');
await edit(SHEETS[0], /<selection [^>]*\/>/, '<selection activeCell="A5" sqref="A5"/>');

// 아무 칸도 쓰지 않는 글자를 비운다. 번호가 밀리지 않도록 자리는 남긴다
const used = new Set();
for (const path of SHEETS) {
    for (const [, index] of (await read(path)).matchAll(/<c [^>]*t="s"[^>]*><v>(\d+)<\/v>/g)) {
        used.add(Number(index));
    }
}
let index = -1;
let strings = (await read("xl/sharedStrings.xml")).replace(/<si>[\s\S]*?<\/si>/g, (item) => {
    index += 1;
    return used.has(index) ? item : "<si><t/></si>";
});
// 맨 뒤의 빈 자리는 없앤다
strings = strings.replace(/(<si><t\/><\/si>)+(?=<\/sst>)/, "");
zip.file("xl/sharedStrings.xml", strings, { createFolders: false });

// ---- 저장 경로 · 저장한 사람 · 프린터 ----
await edit("xl/workbook.xml", /<mc:AlternateContent[\s\S]*?<\/mc:AlternateContent>/, "");
await edit("docProps/core.xml", /<cp:lastModifiedBy>[^<]*<\/cp:lastModifiedBy>/, "");
for (const path of SHEETS) {
    await edit(path, /(<pageSetup [^>]*?) r:id="[^"]*"/, "$1");
    zip.remove(path.replace("worksheets/", "worksheets/_rels/") + ".rels");
}
zip.remove("xl/printerSettings");
await edit("[Content_Types].xml", /<Default Extension="bin"[^>]*\/>/, "");

const output = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
fs.writeFileSync(TARGET, output);
console.log("unipass-crew.xlsx", output.length);
