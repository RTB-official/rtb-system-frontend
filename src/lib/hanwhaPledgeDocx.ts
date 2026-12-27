// 일정 등록 > 양식 작성 > 한화 > 출입자 안전수칙 준수 서약서 (워드, 한 사람에 한 장)
// 받은 워드 양식의 %%NAME%% 표시만 바꾼다. 양식 파일은 scripts/build-hanwha-pledge-template.mjs 로 만든다.
import templateUrl from "../assets/forms/hanwha-safety-pledge.docx?url";
import { signatureToPng, type FormSignature, type SignaturePlacement } from "./formSignature";
import { layoutPledge, type HanwhaPledgeValues, type PurposeLayout } from "./hanwhaPledgeSheet";

const EMU_PER_PT = 12700;
/** 워드 여백의 단위 (1/20 pt) */
const TWIPS_PER_PT = 20;
const FORM_ERROR = "양식을 읽지 못했습니다.";
/** 서명 그림의 기준점: 「서약자」 칸의 왼쪽 · 문단 위 (쪽 왼쪽 위 기준 pt) */
const SIGNATURE_ORIGIN = { x: 33.3, y: 742.91 };

export type HanwhaPledge = {
    values: HanwhaPledgeValues;
    signature: { signature: FormSignature; placement: SignaturePlacement } | null;
};

const escapeXml = (text: string) =>
    text
        // XML 에 넣을 수 없는 제어 문자
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f]/g, "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

/** 표시가 든 글자 조각(run)을 찾아 바꾼다 */
function replaceSlot(xml: string, slot: string, value: string): string {
    const mark = `%%${slot}%%`;
    if (!xml.includes(mark)) throw new Error(FORM_ERROR);
    // 값에 $ 가 있어도 그대로 들어가도록 함수로 바꾼다
    return xml.replace(mark, () => escapeXml(value));
}

/** 출입목적: 미리보기와 같은 자리에서 줄을 바꾸고, 칸에 맞춰 글자 크기를 바꾼다 */
function replacePurpose(xml: string, { lines, size }: PurposeLayout): string {
    const mark = '<w:t xml:space="preserve">%%PURPOSE%%</w:t>';
    const at = xml.indexOf(mark);
    const runStart = xml.lastIndexOf("<w:r>", at);
    if (at < 0 || runStart < 0) throw new Error(FORM_ERROR);
    const format = xml
        .slice(runStart, at)
        .replace(/<w:sz w:val="\d+"\/>/, `<w:sz w:val="${size * 2}"/>`);
    const text = lines
        .map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`)
        .join("<w:br/>");
    return xml.slice(0, runStart) + format + text + xml.slice(at + mark.length);
}

function signatureRun({ x, y, width, height }: SignaturePlacement, shift: number): string {
    const emu = (pt: number) => Math.round(pt * EMU_PER_PT);
    const extent = `cx="${emu(width)}" cy="${emu(height)}"`;
    return (
        '<w:r><w:rPr><w:noProof/></w:rPr><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" ' +
        'simplePos="0" relativeHeight="251664384" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">' +
        '<wp:simplePos x="0" y="0"/>' +
        `<wp:positionH relativeFrom="column"><wp:posOffset>${emu(x - SIGNATURE_ORIGIN.x)}</wp:posOffset></wp:positionH>` +
        `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(y - SIGNATURE_ORIGIN.y - shift)}</wp:posOffset></wp:positionV>` +
        `<wp:extent ${extent}/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
        '<wp:docPr id="100" name="서명"/><wp:cNvGraphicFramePr/>' +
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        '<pic:nvPicPr><pic:cNvPr id="100" name="서명"/><pic:cNvPicPr/></pic:nvPicPr>' +
        '<pic:blipFill><a:blip r:embed="rIdSignature"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm>` +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
        "</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>"
    );
}

async function loadTemplate(): Promise<ArrayBuffer> {
    const response = await fetch(templateUrl);
    if (!response.ok) throw new Error("양식을 불러오지 못했습니다.");
    return response.arrayBuffer();
}

async function fillTemplate(template: ArrayBuffer, pledge: HanwhaPledge): Promise<Blob> {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(template);
    const read = async (path: string) => {
        const file = zip.file(path);
        if (!file) throw new Error(FORM_ERROR);
        return file.async("string");
    };
    const { texts, purpose, lift, shift } = layoutPledge(pledge.values);

    let xml = replacePurpose(await read("word/document.xml"), purpose);
    for (const [slot, value] of Object.entries(texts)) xml = replaceSlot(xml, slot, value);

    if (lift > 0) {
        xml = xml.replace(
            /(<w:pgMar [^>]*w:top=")(\d+)"/,
            (_all, before: string, top: string) =>
                `${before}${Math.round(Number(top) - lift * TWIPS_PER_PT)}"`
        );
    }

    const { signature } = pledge;
    if (!xml.includes("%%SIGNATURE%%")) throw new Error(FORM_ERROR);
    xml = xml.replace("%%SIGNATURE%%", () =>
        signature ? signatureRun(signature.placement, shift) : ""
    );
    zip.file("word/document.xml", xml);

    if (signature) {
        const { width, height } = signature.placement;
        zip.file("word/media/signature.png", await signatureToPng(signature.signature, width, height));
        const relations = await read("word/_rels/document.xml.rels");
        zip.file(
            "word/_rels/document.xml.rels",
            relations.replace(
                "</Relationships>",
                '<Relationship Id="rIdSignature" ' +
                    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" ' +
                    'Target="media/signature.png"/></Relationships>'
            )
        );
        const types = await read("[Content_Types].xml");
        if (!types.includes('Extension="png"')) {
            zip.file(
                "[Content_Types].xml",
                types.replace("<Default ", '<Default Extension="png" ContentType="image/png"/><Default ')
            );
        }
    }
    return zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
}

const FILE_TITLE = "한화엔진 출입자 안전수칙 준수 서약서";
const safeName = (text: string) => text.replace(/\s+/g, " ").replace(/[\\/:*?"<>|]/g, "_").trim();

/** 양식의 파일 이름에서 「양식」 자리에 이름을 넣는다 */
export function hanwhaPledgeFileName(memberName: string): string {
    return `${FILE_TITLE}_${safeName(memberName)}.docx`;
}

export function hanwhaPledgeZipName(shipName: string): string {
    const ship = safeName(shipName);
    return `${FILE_TITLE}${ship ? `_${ship}` : ""}.zip`;
}

export async function buildHanwhaPledge(pledge: HanwhaPledge): Promise<Blob> {
    return fillTemplate(await loadTemplate(), pledge);
}

/** 여러 사람의 서약서를 한 압축 파일로 묶는다 */
export async function buildHanwhaPledgeZip(pledges: HanwhaPledge[]): Promise<Blob> {
    const [{ default: JSZip }, template] = await Promise.all([import("jszip"), loadTemplate()]);
    const zip = new JSZip();
    const used = new Map<string, number>();
    for (const pledge of pledges) {
        const name = hanwhaPledgeFileName(pledge.values.memberName);
        const count = (used.get(name) ?? 0) + 1;
        used.set(name, count);
        // 이름이 같은 사람이 있어도 서로 덮어쓰지 않게 한다
        zip.file(
            count === 1 ? name : name.replace(/\.docx$/, ` (${count}).docx`),
            await fillTemplate(template, pledge)
        );
    }
    return zip.generateAsync({ type: "blob" });
}
