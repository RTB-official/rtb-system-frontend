// 현대 양식 파일(보안서약서 · 안전작업이행각서)을 만든다. 양식이 바뀌거나 글자를 늘릴 때만 다시 실행한다.
//   node scripts/build-hyundai-form-templates.mjs "<받은 양식 폴더>" [C:/Windows/Fonts/gulim.ttc]
//
// 하는 일
//  1. 원본에서 바뀌는 글자를 빼고 그 자리에 표시(%%NAME%% 등)를 남긴다
//  2. 원본과 같은 굴림 글자를 문서에 넣는다 (굴림은 문서 편집용 포함이 허용된 글꼴)
//  3. 자주 쓰는 글자의 모양을 미리보기용으로 따로 적는다 (굴림이 없는 기기에서도 PDF 와 똑같이 보인다)
//  4. 작성자 정보와 이전 서명 그림을 버린다
//  5. 만든 양식을 미리보기 바탕(*.svg)으로도 저장한다. 채워 넣는 글자와 선명도가 같도록 그림이 아닌 선으로 만든다
//
// mupdf 는 이 스크립트에서만 쓰므로 package.json 에 없다. 실행 전에 따로 설치한다: npm i --no-save mupdf
import fs from "node:fs";
import path from "node:path";
import fontkitModule from "@pdf-lib/fontkit";
import * as mupdf from "mupdf";
import { PDFDocument, PDFName, decodePDFRawStream } from "pdf-lib";

const fontkit = fontkitModule.default ?? fontkitModule;
const [sourceDir, fontPath = "C:/Windows/Fonts/gulim.ttc"] = process.argv.slice(2);
if (!sourceDir) throw new Error("받은 양식 폴더를 넣어 주세요.");

const ASSETS = new URL("../src/assets/forms/", import.meta.url);
const OUT_GLYPHS = new URL("../src/lib/formGlyphs.ts", import.meta.url);

/** 숫자와 사람 이름에 쓰이는 글자 */
const NAME_SYLLABLES =
    "가각간갈감갑강개객거건걸검겁게겨격견결겸경계고곡곤골공과곽관광괴교구국군굴궁권궐귀규균극근글금급긍기길김까꽃끝" +
    "나낙난날남납낭내너넉널네녀녁년념녕노녹논농누눈뉴느늘능니늬닐다단달담답당대댁덕데도독돈돌동두둔둘드득든들등디딘라락란람랑래량러레려력련렬렴령례로록론롱뢰료룡루류륙륜률륭르른름릉리린림립" +
    "마막만말맑망매맥맹머먼메면멸명모목몽묘무묵문물미민밀바박반발밝방배백버번벌범법벼벽변별병보복본볼봄봉부북분불붕비빈빙빛" +
    "사삭산살삼상새색샘생서석선설섬섭성세센셀소속손솔솜송쇠수숙순술숭쉬스슬습승시식신실심십싱쌍씨아악안알암압앙애액야약양어억언얼엄업에엔엘여역연열염엽영예오옥온올옹와완왕외요욕용우욱운울웅원월위유육윤율융으은을음읍응의이익인일임입잉잎" +
    "자작잔잘잠장재쟁저적전절점접정제조족존졸종좌주죽준줄중즈즉즐증지직진질집징차착찬찰참창채책처척천철첨첩청체초촉촌총최추축춘출충취측치칙친칠침칭카칸커케코콩쾌크키" +
    "타탁탄탈탐탑탕태택터테토통퇴투트특티틴파판팔패팽퍼페편평폐포폭표푸품풍프피픽필핍하학한할함합항해핵행향허헌험헤혁현혈협형혜호혹혼홀홍화확환활황회획횡효후훈훌훤휘휴휼흉흑흔흘흠흡흥희흰히힘";
/** 안전작업이행각서 본문 · 날짜 · 인원에 쓰이는 글자 */
const BODY_SYLLABLES = "위본인은현대중공업에서까지작업함에있어아래사항을철저히준수할것이며만약를행하않는경우떠한제재조치도감과자게가해고유발시그대구상권및민형의반책임겠습니다년월일명㈜";
/** 배 이름 · 작업 이름에 쓰이는 글자 (영문 · 기호) */
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));

/** 모든 양식에 넣고 미리보기 모양도 만드는 글자. 숫자 → 이름 → 나머지 순서 */
const COMMON = [...new Set([..."0123456789", ...NAME_SYLLABLES, ...ASCII, ...BODY_SYLLABLES])];
/** 직접 적는 글을 위해 양식에만 더 넣는 글자: 완성형 한글 2350자 중 나머지 (미리보기 모양은 만들지 않는다) */
const EXTRA = [];
const eucKr = new TextDecoder("euc-kr");
for (let lead = 0xb0; lead <= 0xc8; lead += 1) {
    for (let trail = 0xa1; trail <= 0xfe; trail += 1) {
        const char = eucKr.decode(Uint8Array.of(lead, trail));
        if (!COMMON.includes(char)) EXTRA.push(char);
    }
}

/** 글꼴 묶음(.ttc)에서 첫 번째 글꼴(굴림)만 꺼낸다 */
function readFirstFace(path) {
    const file = fs.readFileSync(path);
    if (file.toString("latin1", 0, 4) !== "ttcf") return file;
    const start = file.readUInt32BE(12);
    const count = file.readUInt16BE(start + 4);
    const header = Buffer.from(file.subarray(start, start + 12 + count * 16));
    const parts = [header];
    let offset = header.length;
    for (let i = 0; i < count; i += 1) {
        const entry = 12 + i * 16;
        const from = header.readUInt32BE(entry + 8);
        const length = header.readUInt32BE(entry + 12);
        const table = Buffer.alloc(Math.ceil(length / 4) * 4);
        file.copy(table, 0, from, from + length);
        header.writeUInt32BE(offset, entry + 8);
        parts.push(table);
        offset += table.length;
    }
    return Buffer.concat(parts);
}

const face = readFirstFace(fontPath);

/** 본문에서 from 부터 to 앞까지를 text 로 바꾼다 */
function replaceBetween(content, from, to, text) {
    const start = content.indexOf(from);
    const end = content.indexOf(to, start + from.length);
    if (start < 0 || end < 0) throw new Error(`자리를 찾지 못했습니다: ${from}`);
    return content.slice(0, start) + text + content.slice(end);
}

/** PDF 첫 쪽 → SVG (글자도 선으로) */
function renderSvg(pdf) {
    const page = mupdf.Document.openDocument(pdf, "application/pdf").loadPage(0);
    const buffer = new mupdf.Buffer();
    const writer = new mupdf.DocumentWriter(buffer, "svg", "text=path");
    page.run(writer.beginPage(page.getBounds()), mupdf.Matrix.identity);
    writer.endPage();
    writer.close();
    return buffer.asString();
}

const slotBlock = (name) => `q\nBT\n0 g\n%%${name}%%\nET\nQ\n`;

/** 보안서약서: 바뀌는 글자는 모두 전용 글꼴(wspe_F3)로 적혀 있다 */
function preparePledge(source) {
    const slots = [
        { name: "YEAR", x: "372.006", y: "365.641" },
        { name: "MONTH", x: "414.107", y: "365.641" },
        { name: "DAY", x: "453.172", y: "365.641" },
        { name: "NAME", x: "418.95", y: "276.399" },
    ];
    let content = source.replace(
        /\/wspe_F3 10\.44 Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm\s*\((?:\\.|[^\\)])*\)Tj\s*/gs,
        (_all, x, y) => {
            const slot = slots.find((item) => item.x === x && item.y === y);
            return slot ? `%%${slot.name}%%\n` : "";
        }
    );
    // 원본은 「년」 뒤에 yyyy 가 적혀 있다. 글자를 복사했을 때 순서가 맞도록 앞으로 옮긴다
    content = content.replace("%%YEAR%%\n", "");
    content = content.replace(
        "/C2_0 10.44 Tf 1 0 0 1 396.363 365.641 Tm",
        "%%YEAR%%\n/C2_0 10.44 Tf 1 0 0 1 396.363 365.641 Tm"
    );
    if (content.includes("wspe_F3")) throw new Error("지우지 못한 글자가 있습니다.");
    return content;
}

/** 안전작업이행각서: 바뀌는 글자가 든 덩어리(BDC ~ EMC)를 통째로 바꾼다 */
function prepareSafety(source) {
    // 하단 날짜 → 「대표자」 앞까지가 모두 날짜다
    let content = replaceBetween(source, "/P <</MCID 586>> BDC", "/WS <</A 3/B 15/L 1>> BDC", slotBlock("DATE"));
    let bodyDone = false;
    content = content.replace(/\/(?:WS|P) <<([^>]*)>> BDC\s+q\s.*?EMC(?:\s|$)/gs, (block, tag) => {
        // 하단 대표자 이름: 책(379.197) 임(403.191) 자(427.185)와 그 사이 공백
        if (/ 379\.197 134\.867 Tm/.test(block)) return slotBlock("SIGNER");
        if (/ (?:403\.191|403\.823|417\.823|427\.185|441\.817) 134\.867 Tm/.test(block)) return "";
        if (tag === "/B 20") return slotBlock("PEOPLE");
        if (tag === "/B 24") return slotBlock("PERIOD");
        if (tag === "/B 32") return block.includes("/wspe_F2") ? slotBlock("REASON") : "";
        if (tag === "/B 0") return slotBlock("NAME");
        // 기간이 들어가는 문단은 날짜 길이에 따라 줄이 바뀌므로 문단 전체를 다시 적는다
        if (/^\/B 0\/L \d\/P 0$/.test(tag)) {
            if (bodyDone) return "";
            bodyDone = true;
            return slotBlock("BODY");
        }
        return block;
    });
    // 이전 서명
    content = content.replace(/q\s+[\d.\s-]+ cm\s+\/Im0 Do\s+Q\s/, "");
    if (/wspe_F|\/Im0/.test(content)) throw new Error("지우지 못한 글자나 서명이 있습니다: " + content.match(/.{80}(?:wspe_F|\/Im0).{40}/s)?.[0]);
    return content;
}

const FORMS = [
    {
        source: "보안서약서(책임자).pdf",
        output: "hyundai-security-pledge.pdf",
        slots: ["YEAR", "MONTH", "DAY", "NAME"],
        prepare: preparePledge,
    },
    {
        source: "안전작업이행각서-책임자.pdf",
        output: "hyundai-safety-pledge.pdf",
        slots: ["DATE", "SIGNER", "PEOPLE", "PERIOD", "REASON", "NAME", "BODY"],
        prepare: prepareSafety,
    },
];

for (const form of FORMS) {
    const src = await PDFDocument.load(fs.readFileSync(path.join(sourceDir, form.source)), {
        updateMetadata: false,
    });
    const srcPage = src.getPage(0);
    const content = form.prepare(
        Buffer.from(decodePDFRawStream(srcPage.node.Contents()).decode()).toString("latin1")
    );
    for (const name of form.slots) {
        if (content.split(`%%${name}%%`).length !== 2) {
            throw new Error(`${form.source}: ${name} 자리를 찾지 못했습니다.`);
        }
    }

    // 쓰지 않는 글꼴 · 그림을 버린다
    const resources = srcPage.node.Resources();
    const fonts = resources.lookup(PDFName.of("Font"));
    for (const key of [...fonts.keys()]) {
        if (!content.includes(`${key} `)) fonts.delete(key);
    }
    const images = resources.lookup(PDFName.of("XObject"));
    for (const key of [...images.keys()]) {
        if (!content.includes(`${key} Do`)) images.delete(key);
    }
    srcPage.node.delete(PDFName.of("StructParents"));
    srcPage.node.delete(PDFName.of("Tabs"));
    srcPage.node.set(
        PDFName.of("Contents"),
        src.context.register(src.context.flateStream(Buffer.from(content, "latin1")))
    );

    // 새 문서로 쪽만 옮긴다 (작성자 정보는 따라오지 않는다)
    const out = await PDFDocument.create({ updateMetadata: false });
    const [page] = await out.copyPages(src, [0]);
    out.addPage(page);

    out.registerFontkit(fontkit);
    const font = await out.embedFont(face, { subset: true });
    [...COMMON, ...EXTRA].forEach((char, index) => {
        if (parseInt(font.encodeText(char).asString(), 16) !== index + 1) {
            throw new Error(`글자 번호가 순서대로가 아닙니다: ${char}`);
        }
    });
    page.node.Resources().lookup(PDFName.of("Font")).set(PDFName.of("FormGulim"), font.ref);
    const pdf = await out.save();
    fs.writeFileSync(new URL(form.output, ASSETS), pdf);
    fs.writeFileSync(new URL(form.output.replace(/\.pdf$/, ".svg"), ASSETS), renderSvg(pdf));
    console.log(form.output, fs.statSync(new URL(form.output, ASSETS)).size);
}

// 글자 폭과 모양. 크기 1000 기준, y 는 아래로 커진다
const gulim = fontkit.create(face);
const unit = 1000 / gulim.unitsPerEm;
const n = (value) => Math.round(value * unit);
const LETTERS = { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" };
const outlines = COMMON.map((char) =>
    gulim
        .glyphForCodePoint(char.codePointAt(0))
        .path.commands.map(
            ({ command, args }) =>
                LETTERS[command] + args.map((value, i) => (i % 2 ? -n(value) : n(value)) || 0).join(" ")
        )
        .join("")
);
outlines.forEach((outline, i) => {
    if ((!outline && COMMON[i] !== " ") || outline.includes("undefined")) {
        throw new Error(`글자 모양을 읽지 못했습니다: ${COMMON[i]}`);
    }
});
fs.writeFileSync(new URL("form-glyphs.json", ASSETS), JSON.stringify(outlines));

const widths = {};
for (const char of [...COMMON, ...EXTRA]) {
    const width = n(gulim.glyphForCodePoint(char.codePointAt(0)).advanceWidth);
    if (width !== 1000) widths[char] = width / 1000;
}
fs.writeFileSync(
    OUT_GLYPHS,
    `// scripts/build-hyundai-form-templates.mjs 가 만든 파일. 직접 고치지 않는다.
/** 양식 PDF 에 넣어 둔 굴림 글자. PDF 안의 글자 번호 = 이 순서 + 1. 미리보기용 모양(form-glyphs.json)도 같은 순서다 */
export const FORM_GLYPHS =
    ${JSON.stringify(COMMON.join(""))};
/** 양식 PDF 에만 더 들어 있는 글자 (미리보기 모양은 없다). 번호는 FORM_GLYPHS 뒤로 이어진다 */
export const FORM_EXTRA_GLYPHS =
    ${JSON.stringify(EXTRA.join(""))};
/** 글자 크기 1 일 때의 폭. 여기 없는 글자는 1 */
export const FORM_GLYPH_WIDTHS: Record<string, number> = ${JSON.stringify(widths)};
`
);
console.log("공통", COMMON.length, "· 추가", EXTRA.length, "· 폭이 1이 아닌 글자", Object.keys(widths).length);
