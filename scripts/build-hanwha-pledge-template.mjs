// 한화엔진 「출입자 안전수칙 준수 서약서」 양식(워드)을 만든다. 양식이 바뀔 때만 다시 실행한다.
//   node scripts/build-hanwha-pledge-template.mjs "<받은 양식.docx>"
//
// 하는 일
//  1. 첫 쪽(샘플)을 버리고 둘째 쪽만 남긴다
//  2. 채워 넣는 자리의 예시 글자를 %%NAME%% 표시로 바꾼다. 글꼴 · 크기 · 굵기는 그대로다
//  3. 저장소가 공개라서 서명 그림 · 휴대폰 번호 · 작성자 정보를 버린다
//  4. 표 아래의 빈 문단을 아주 작게 만든다 (출입목적이 두 줄이면 빈 쪽이 하나 더 생겼다)
import fs from "node:fs";
import JSZip from "jszip";

const [source] = process.argv.slice(2);
if (!source) throw new Error("받은 양식(.docx)을 넣어 주세요.");
const OUTPUT = new URL("../src/assets/forms/hanwha-safety-pledge.docx", import.meta.url);

const zip = await JSZip.loadAsync(fs.readFileSync(source));
async function edit(path, change) {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} 이 없습니다.`);
    zip.file(path, change(await file.async("string")), { createFolders: false });
}
function replaceOnce(text, pattern, replacement) {
    const next = text.replace(pattern, replacement);
    if (next === text) throw new Error(`양식이 예상과 다릅니다: ${pattern}`);
    return next;
}

const RUN = /<w:r[ >](?:(?!<\/w:r>)[\s\S])*<\/w:r>/g;
const textOf = (xml) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1]).join("");
const runOf = (rPr, text) => `<w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const rPrOf = (run) => run.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? "";

/** 칸의 글자를 통째로 표시 하나로 바꾼다. 빈 칸이면 rPr 로 새로 넣는다 */
function setCell(cell, text, rPr) {
    const runs = cell.match(RUN) ?? [];
    const format = rPr ?? rPrOf(runs.at(-1) ?? "");
    if (!format) throw new Error(`서식이 없습니다: ${text}`);
    return cell.replace(RUN, "").replace("</w:p>", `${runOf(format, text)}</w:p>`);
}

await edit("word/document.xml", (xml) => {
    const tables = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)];
    if (tables.length !== 2) throw new Error("쪽마다 표가 하나씩, 둘이어야 합니다.");
    let table = tables[1][0]
        .replace(/ w:rsid\w*="[^"]*"/g, "")
        .replace(/<w:proofErr [^>]*\/>/g, "");

    let placeFormat = "";
    let contactFormat = "";
    const rows = table.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g);
    const edited = rows.map((row) => {
        const cells = row.match(/<w:tc>[\s\S]*?<\/w:tc>/g);
        const label = textOf(cells[1] ?? "").trim();
        const change = (index, text, format) => {
            cells[index] = setCell(cells[index], text, format);
        };
        const rebuild = () => {
            let index = 0;
            return row.replace(/<w:tc>[\s\S]*?<\/w:tc>/g, () => cells[index++]);
        };
        const place = rows.indexOf(row) - rows.findIndex((r) => textOf(r).startsWith("출입장소"));
        if (label === "출입목적") change(2, "%%PURPOSE%%");
        else if (label === "출입일자(기간)") change(2, "%%PERIOD%%");
        else if (place >= 0 && place <= 2) {
            placeFormat ||= rPrOf(cells[2].match(RUN).at(-1));
            contactFormat ||= rPrOf(cells[4].match(RUN).at(-1));
            change(2, `%%PLACE${place + 1}%%`, placeFormat);
            change(4, `%%CONTACT${place + 1}%%`, contactFormat);
        } else if (label === "출입업체명 / 대표") change(4, "%%COMPANY_PHONE%%");
        else if (label === "출입자 / 소속") {
            change(2, "%%MEMBER%% / ㈜알티비");
            change(4, "%%MEMBER_PHONE%%");
        } else if (label === "출입차량(장비)명") {
            change(2, "%%VEHICLE_TYPE%%");
            change(4, "%%VEHICLE_PLATE%%");
        } else if (textOf(row).startsWith("yyyy년")) {
            cells[0] = cells[0]
                .replace(">yyyy<", ">%%YEAR%%<")
                .replace(">mm<", ">%%MONTH%%<")
                .replace(">dd<", ">%%DAY%%<");
        } else if (textOf(row).startsWith("서약자")) {
            // 서명 그림이 있던 자리. 그림은 버리고 표시만 남긴다
            const drawing = cells[0].match(RUN).find((run) => run.includes("<w:drawing>"));
            cells[0] = cells[0].replace(drawing, "%%SIGNATURE%%").replace(">출입자<", ">%%SIGNER%%<");
        }
        return rebuild();
    });
    let index = 0;
    table = table.replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, () => edited[index++]);

    const section = xml.match(/<w:sectPr[\s\S]*<\/w:sectPr>/)[0].replace(/ w:rsid\w*="[^"]*"/g, "");
    const tail =
        '<w:p><w:pPr><w:spacing w:after="0" w:line="20" w:lineRule="exact"/>' +
        '<w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>';
    return `${xml.slice(0, xml.indexOf("<w:body>"))}<w:body>${table}${tail}${section}</w:body></w:document>`;
});
await edit("word/_rels/document.xml.rels", (xml) =>
    replaceOnce(xml, /<Relationship [^>]*relationships\/image"[^>]*\/>/, "")
);
zip.remove("word/media");
await edit("docProps/core.xml", (xml) =>
    xml
        .replace(/<dc:creator>[^<]*<\/dc:creator>/, "<dc:creator></dc:creator>")
        .replace(/<cp:lastModifiedBy>[^<]*<\/cp:lastModifiedBy>/, "")
        .replace(/<cp:lastPrinted>[^<]*<\/cp:lastPrinted>/, "")
);
await edit("word/settings.xml", (xml) => xml.replace(/<w:rsids>[\s\S]*?<\/w:rsids>/, ""));

const document = await zip.file("word/document.xml").async("string");
const SLOTS =
    "PURPOSE PERIOD PLACE1 PLACE2 PLACE3 CONTACT1 CONTACT2 CONTACT3 COMPANY_PHONE MEMBER MEMBER_PHONE " +
    "VEHICLE_TYPE VEHICLE_PLATE YEAR MONTH DAY SIGNER SIGNATURE";
for (const slot of SLOTS.split(" ")) {
    if (document.split(`%%${slot}%%`).length !== 2) throw new Error(`%%${slot}%% 이 하나가 아닙니다.`);
}
if (/01\d-\d{3,4}-\d{4}|260-6611/.test(document)) throw new Error("전화번호가 남아 있습니다.");

fs.writeFileSync(OUTPUT, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
console.log("완료", fs.statSync(OUTPUT).size);
