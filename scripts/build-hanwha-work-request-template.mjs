// 한화엔진 내방 작업신청서 양식(엑셀)과 미리보기 바탕을 만든다. 양식이 바뀔 때만 다시 실행한다.
//   1) node scripts/build-hanwha-work-request-template.mjs "<받은 양식.xlsx>"
//   2) 만들어진 src/assets/forms/hanwha-work-request.xlsx 를 엑셀에서 PDF 로 저장
//   3) node scripts/build-hanwha-work-request-template.mjs "<받은 양식.xlsx>" "<그 PDF>"
//
// 하는 일
//  1. 받은 엑셀에서 예시 내용(이름 · 전화번호 · 공사명) · 선택 표시 · 작성자 정보 · 저장 경로 · 프린터 정보를 버린다
//  2. PDF 를 미리보기 바탕(*.svg)으로 바꾼다. 글자는 선이 아닌 글자로 둔다
//
// mupdf 는 이 스크립트에서만 쓰므로 package.json 에 없다. 실행 전에 따로 설치한다: npm i --no-save mupdf
import fs from "node:fs";
import JSZip from "jszip";

const [sourceXlsx, sourcePdf] = process.argv.slice(2);
if (!sourceXlsx) throw new Error("받은 양식(.xlsx)을 넣어 주세요.");
const ASSETS = new URL("../src/assets/forms/", import.meta.url);
const NAME = "hanwha-work-request";

/** 화면에서 채우는 칸 */
const SLOTS = ["H5", "M5", "V5", "AA5", "AC6", "O8", "Y8", "O10", "H11", "H13"];
/** 길면 엑셀이 글자를 줄여 칸에 맞추는 칸 */
const SHRINK = ["AC6", "O8", "O10", "H11"];

const zip = await JSZip.loadAsync(fs.readFileSync(sourceXlsx));
async function edit(path, change) {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} 이 없습니다.`);
    const before = await file.async("string");
    const after = change(before);
    if (after === before) throw new Error(`${path} 에서 바꿀 곳을 찾지 못했습니다.`);
    zip.file(path, after, { createFolders: false });
}

// ---- 칸 ----
const usedStrings = new Set();
const markUsed = (xml) => {
    for (const [, index] of xml.matchAll(/<c [^>]*t="s"[^>]*><v>(\d+)<\/v>/g)) {
        usedStrings.add(Number(index));
    }
};
const shrinkStyles = [];
await edit("xl/worksheets/sheet1.xml", (xml) => {
    let next = xml.replace(/(<pageSetup [^>]*?) r:id="[^"]*"/, "$1");
    for (const cell of SLOTS) {
        const pattern = new RegExp(`<c r="${cell}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
        const style = next.match(pattern)?.[1].match(/s="(\d+)"/)?.[1];
        if (!style) throw new Error(`${cell} 칸이 없습니다.`);
        const shrink = SHRINK.includes(cell);
        next = next.replace(pattern, `<c r="${cell}" s="${shrink ? `{{${cell}}}` : style}"/>`);
        if (shrink) shrinkStyles.push([cell, Number(style)]);
    }
    markUsed(next);
    return next;
});
markUsed(await zip.file("xl/worksheets/sheet2.xml").async("string"));
// 쓰지 않게 된 예시 글자는 목록에 남으므로 비운다 (순서는 바꾸지 않는다)
await edit("xl/sharedStrings.xml", (xml) => {
    let index = -1;
    return xml.replace(/<si>[\s\S]*?<\/si>/g, (item) => {
        index += 1;
        return usedStrings.has(index) ? item : "<si><t></t></si>";
    });
});
const styleIds = {};
await edit("xl/styles.xml", (xml) =>
    xml.replace(/<cellXfs count="\d+">([\s\S]*?)<\/cellXfs>/, (_all, inner) => {
        const formats = inner.match(/<xf [^>]*\/>|<xf [^>]*[^/]>[\s\S]*?<\/xf>/g);
        for (const [cell, style] of shrinkStyles) {
            const format = formats[style].replace("<alignment ", '<alignment shrinkToFit="1" ');
            const found = formats.indexOf(format);
            styleIds[cell] = found >= 0 ? found : formats.push(format) - 1;
        }
        return `<cellXfs count="${formats.length}">${formats.join("")}</cellXfs>`;
    })
);
await edit("xl/worksheets/sheet1.xml", (xml) =>
    xml.replace(/\{\{(\w+)\}\}/g, (_all, cell) => styleIds[cell])
);

// ---- 선택 표시 ----
for (const path of Object.keys(zip.files).filter((name) => /ctrlProp\d+\.xml$/.test(name))) {
    const xml = await zip.file(path).async("string");
    zip.file(path, xml.replace(/ checked="Checked"/, ""), { createFolders: false });
}
await edit("xl/drawings/vmlDrawing1.vml", (xml) =>
    xml.replace(/\s*<x:Checked>1<\/x:Checked>/g, "")
);

// ---- 개인정보 ----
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
zip.remove("xl/printerSettings");
// 받은 파일에 딸려 온 엑셀 추가 기능
await edit("_rels/.rels", (xml) => xml.replace(/<Relationship [^>]*webextension[^>]*\/>/g, ""));
await edit("[Content_Types].xml", (xml) => xml.replace(/<Override [^>]*webextension[^>]*\/>/g, ""));
zip.remove("xl/webextensions");

const output = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
fs.writeFileSync(new URL(`${NAME}.xlsx`, ASSETS), output);
console.log(`${NAME}.xlsx ${output.length}`);

// ---- 미리보기 바탕 ----
if (sourcePdf) {
    const mupdf = await import("mupdf");
    const pdf = mupdf.Document.openDocument(fs.readFileSync(sourcePdf), "application/pdf");
    const page = pdf.loadPage(0);
    const buffer = new mupdf.Buffer();
    const writer = new mupdf.DocumentWriter(buffer, "svg", "text=text");
    page.run(writer.beginPage(page.getBounds()), mupdf.Matrix.identity);
    writer.endPage();
    writer.close();
    const svg = await toPreview(buffer.asString());
    fs.writeFileSync(new URL(`${NAME}.svg`, ASSETS), svg);
    console.log(`${NAME}.svg ${svg.length}`);
}

/** 테두리 · 바탕색 · 글자만 남긴다. 선택 칸(라디오 · 체크)은 화면에서 그린다 */
async function toPreview(raw) {
    const mupdf = await import("mupdf");
    const PAGE_HEIGHT = 841.68;
    /** 양식이 있는 높이. 그 아래는 빈 종이다 */
    const VIEW = "0 42 595.2 376";
    const body = raw.replace(/<defs>[\s\S]*?<\/defs>/g, "");
    const round = (value) => String(Number(value.toFixed(2)));
    const boxes = [
        ...body.matchAll(
            /<path transform="[^"]*" d="M([\d.]+) ([\d.]+)H([\d.]+)V([\d.]+)H[\d.]+Z"([^>]*)>/g
        ),
    ].map(([, x0, y0, x1, y1, rest]) => ({
        x: Number(x0),
        y: PAGE_HEIGHT - Math.max(y0, y1),
        width: x1 - x0,
        height: Math.abs(y1 - y0),
        fill: rest.match(/fill="([^"]*)"/)?.[1],
    }));
    const toRect = ({ x, y, width, height }, attributes = "") =>
        `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}"${attributes}/>`;

    // 점선은 점마다 네모 하나라서, 간격이 같은 점들을 선 하나로 합친다
    const isDot = ({ fill, width, height }) => !fill && width < 2 && height < 2;
    const lines = [];
    let dots = boxes.filter(isDot);
    for (const [along, across] of [["x", "y"], ["y", "x"]]) {
        const groups = Map.groupBy(dots, (dot) => dot[across].toFixed(1));
        dots = [];
        for (const group of groups.values()) {
            group.sort((a, b) => a[along] - b[along]);
            for (let start = 0; start < group.length; ) {
                let end = start;
                while (group[end + 1] && group[end + 1][along] - group[end][along] < 2.2) end += 1;
                const count = end - start;
                if (count < 3) {
                    dots.push(...group.slice(start, end + 1));
                } else {
                    const from = group[start][along];
                    const length = group[end][along] - from;
                    const middle = round(group[start][across] + 0.42);
                    const path =
                        along === "x"
                            ? `M${round(from)} ${middle}h${round(length + 0.84)}`
                            : `M${middle} ${round(from)}v${round(length + 0.84)}`;
                    const pitch = Number((length / count).toFixed(4));
                    const gap = Number((pitch - 0.84).toFixed(4));
                    lines.push(`<path d="${path}" stroke="#000" stroke-width=".84" stroke-dasharray=".84 ${gap}"/>`);
                }
                start = end + 1;
            }
        }
    }

    // 선택 칸을 둘러싼 네모 (엑셀의 그룹 상자)
    const groupBoxes = [
        { x: 136.5, y: 150, width: 437.6, height: 18.6 },
        { x: 135.9, y: 170.5, width: 438.2, height: 21.2 },
        { x: 136.5, y: 279.8, width: 435.7, height: 18.6 },
        { x: 136.5, y: 364.1, width: 433.9, height: 37.9 },
    ].map((box) => toRect(box, ' fill="none" stroke="#000" stroke-width=".72"'));

    const logo = new mupdf.Image(await zip.file("xl/media/image1.png").async("nodebuffer"));
    const LOGO = { x: 26.3, y: 60.9, width: 93.9, height: 32 };
    const scale = 4;
    const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, LOGO.width * scale, LOGO.height * scale], false);
    pixmap.clear(255);
    const device = new mupdf.DrawDevice(mupdf.Matrix.identity, pixmap);
    device.fillImage(logo, [LOGO.width * scale, 0, 0, LOGO.height * scale, 0, 0], 1);
    device.close();
    const logoData = Buffer.from(pixmap.asPNG()).toString("base64");

    const decode = (text) =>
        text.replace(/&#x([0-9a-f]+);/gi, (_all, hex) => String.fromCodePoint(parseInt(hex, 16)));
    const elements = [...body.matchAll(/<text[^>]*>[\s\S]*?<\/text>/g)].map(([element]) => decode(element));
    // PDF 는 한 낱말도 글꼴마다 조각내므로, 이어진 조각을 한 줄로 합쳐 화면의 글꼴로 그린다
    const pieces = [...new Set(elements)]
        .map((element) => {
            const xs = element.match(/ x="([^"]*)"/)[1].split(" ").map(Number);
            return {
                text: element.replace(/<[^>]*>/g, ""),
                y: PAGE_HEIGHT + Number(element.match(/ y="([^"]*)"/)[1]),
                x: xs[0],
                lastX: xs[xs.length - 1],
                size: Number(element.match(/font-size="([^"]*)"/)[1]),
                // 굵은 글꼴이 없으면 PDF 는 같은 글자를 두 번 겹쳐 굵게 보이게 한다
                bold:
                    /font-weight="bold"/.test(element) ||
                    elements.indexOf(element) !== elements.lastIndexOf(element),
            };
        })
        .sort((a, b) => (Math.abs(a.y - b.y) > 1 ? a.y - b.y : a.x - b.x));
    const texts = [];
    for (const piece of pieces) {
        const last = texts[texts.length - 1];
        const follows =
            last &&
            Math.abs(last.y - piece.y) <= 1 &&
            last.size === piece.size &&
            piece.x - last.lastX <= piece.size * 1.3;
        if (follows) {
            last.text += piece.text;
            last.lastX = piece.lastX;
            last.bold ||= piece.bold;
        } else {
            texts.push({ ...piece });
        }
    }
    const textElements = texts
        .filter(({ text }) => text.trim())
        .map(
            ({ text, x, y, size, bold }) =>
                `<text x="${round(x)}" y="${round(y)}" font-size="${size}"${bold ? ' font-weight="bold"' : ""}>${text.trim()}</text>`
        );

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEW}">`,
        ...boxes
            .filter(({ fill }) => fill && fill !== "#ffffff")
            .map((box) => toRect(box, ` fill="${box.fill}"`)),
        `<image x="${LOGO.x}" y="${LOGO.y}" width="${LOGO.width}" height="${LOGO.height}" href="data:image/png;base64,${logoData}"/>`,
        ...lines,
        ...groupBoxes,
        ...[...dots, ...boxes.filter((box) => !box.fill && !isDot(box))].map((box) => toRect(box)),
        ...textElements,
        "</svg>",
    ].join("\n");
}
