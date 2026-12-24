// 일정 등록 > 양식 작성 > 현대 > 비일상작업 위험성평가 (엑셀)
// 1~10행은 받은 엑셀의 칸 값과 그림만 바꾼다. 11행부터는 본문 줄 수가 바뀌므로 줄 · 테두리 · 병합을 새로 만든다.
// 열 너비 · 인쇄 설정은 원본 그대로 남는다. 양식 파일은 scripts/build-hyundai-risk-template.mjs 로 만든다.
import templateUrl from "../assets/forms/hyundai-risk-assessment.xlsx?url";
import { fitSignature, signatureToPng, type FormSignature } from "./formSignature";
import {
    BODY_COLUMNS,
    BODY_FIRST_ROW,
    BODY_ROW_HEIGHT,
    FOOTER_ROW_HEIGHTS,
    TEMPLATE_BODY_ROWS,
    getColumnLeft,
    getRowTop,
    getSheetBox,
    parseColumn,
    toColumnName,
    type RiskBodyLayout,
    type RiskText,
    type SheetBox,
} from "./hyundaiRiskSheet";

const EMU_PER_PT = 12700;
const FORM_ERROR = "양식을 읽지 못했습니다.";

/** 서명을 칸 안에 비율을 지켜 가운데로 맞춘 자리 */
export function fitRiskSignature(range: string, signature: FormSignature): SheetBox {
    const box = getSheetBox(range);
    const padding = box.height > 40 ? 6 : 2;
    return fitSignature(signature.aspect, {
        x: box.x + padding,
        y: box.y + padding,
        width: box.width - padding * 2,
        height: box.height - padding * 2,
    });
}

const escapeXml = (text: string) =>
    text
        // XML 에 넣을 수 없는 제어 문자
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f]/g, "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

function replaceOnce(xml: string, pattern: RegExp, replace: (...groups: string[]) => string): string {
    let found = false;
    const next = xml.replace(pattern, (...args) => {
        found = true;
        return replace(...(args as string[]));
    });
    if (!found) throw new Error(FORM_ERROR);
    return next;
}

// ---- 서식 ----

type Side = "left" | "right" | "top" | "bottom";
type Borders = Partial<Record<Side, "medium" | "thin" | "hair">>;

/** styles.xml 의 글꼴 · 테두리 · 칸 서식 목록에 필요한 것만 더한다 */
class StyleBook {
    private readonly fonts: string[];
    private readonly borders: string[];
    private readonly formats: string[];
    private readonly created = new Map<string, number>();
    private xml: string;

    constructor(xml: string) {
        this.xml = xml;
        const read = (tag: string, pattern: RegExp) =>
            xml.match(new RegExp(`<${tag} [^>]*>([\\s\\S]*?)</${tag}>`))?.[1].match(pattern) ?? [];
        this.fonts = [...read("fonts", /<font\/>|<font>[\s\S]*?<\/font>/g)];
        this.borders = [...read("borders", /<border\/>|<border[ >][\s\S]*?<\/border>/g)];
        this.formats = [...read("cellXfs", /<xf [^>]*\/>|<xf [^>]*[^/]>[\s\S]*?<\/xf>/g)];
    }

    private add(list: string[], item: string): number {
        const index = list.indexOf(item);
        return index >= 0 ? index : list.push(item) - 1;
    }

    private addFont(baseId: number, size: number, bold?: boolean): number {
        let font = this.fonts[baseId]?.replace(/<sz val="[^"]*"\/>/, `<sz val="${size}"/>`);
        if (!font) throw new Error(FORM_ERROR);
        if (bold !== undefined) {
            font = font.replace("<b/>", "").replace("<font>", bold ? "<font><b/>" : "<font>");
        }
        return this.add(this.fonts, font);
    }

    private getFormat(styleId: number): string {
        const format = this.formats[styleId];
        if (!format) throw new Error(FORM_ERROR);
        return format;
    }

    /** 글자 크기만 다른 서식 */
    withSize(styleId: number, size: number): number {
        const format = this.getFormat(styleId);
        const fontId = this.addFont(Number(format.match(/fontId="(\d+)"/)?.[1]), size);
        return this.add(this.formats, format.replace(/fontId="\d+"/, `fontId="${fontId}"`));
    }

    /** 본문 칸의 서식. 글꼴은 baseStyleId 의 것을 쓴다 */
    create(
        baseStyleId: number,
        borders: Borders,
        { size, bold, align }: { size: number; bold: boolean; align: "left" | "center" }
    ): number {
        const key = JSON.stringify([baseStyleId, borders, size, bold, align]);
        const cached = this.created.get(key);
        if (cached !== undefined) return cached;
        const base = this.getFormat(baseStyleId);
        const fontId = this.addFont(Number(base.match(/fontId="(\d+)"/)?.[1]), size, bold);
        const side = (name: Side) =>
            borders[name]
                ? `<${name} style="${borders[name]}"><color indexed="64"/></${name}>`
                : `<${name}/>`;
        const borderId = this.add(
            this.borders,
            `<border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border>`
        );
        const parentId = base.match(/xfId="(\d+)"/)?.[1] ?? "0";
        const id = this.add(
            this.formats,
            `<xf numFmtId="0" fontId="${fontId}" fillId="0" borderId="${borderId}" xfId="${parentId}" ` +
                `applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
                `<alignment horizontal="${align}" vertical="center" wrapText="1"/></xf>`
        );
        this.created.set(key, id);
        return id;
    }

    toXml(): string {
        const write = (tag: string, items: string[]) => {
            this.xml = replaceOnce(
                this.xml,
                new RegExp(`<${tag} ([^>]*?)count="\\d+"([^>]*)>[\\s\\S]*?</${tag}>`),
                (_all, before, after) =>
                    `<${tag} ${before}count="${items.length}"${after}>${items.join("")}</${tag}>`
            );
        };
        write("fonts", this.fonts);
        write("borders", this.borders);
        write("cellXfs", this.formats);
        return this.xml;
    }
}

function toCellXml(cell: string, style: number, text: string): string {
    if (!text) return `<c r="${cell}" s="${style}"/>`;
    // 점수처럼 숫자만 있는 칸은 숫자로 넣는다 (글자로 넣으면 엑셀이 경고를 띄운다)
    if (/^(0|[1-9]\d{0,8})$/.test(text)) return `<c r="${cell}" s="${style}"><v>${text}</v></c>`;
    return (
        `<c r="${cell}" s="${style}" t="inlineStr">` +
        `<is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`
    );
}

// ---- 시트 ----

function getStyleId(sheet: string, cell: string): number {
    const id = sheet.match(new RegExp(`<c r="${cell}"[^>]*? s="(\\d+)"`))?.[1];
    if (!id) throw new Error(FORM_ERROR);
    return Number(id);
}

/** 본문과 「주의 포인트」 줄의 XML */
function buildBodyRows(layout: RiskBodyLayout, styles: StyleBook, baseStyle: number): string {
    const { bodyRows, texts, infoRows, stepRows } = layout;
    const lastRow = bodyRows + FOOTER_ROW_HEIGHTS.length;
    /** 칸 → 그 칸을 덮는 글자. 합친 칸은 모든 칸이 같은 글꼴 · 맞춤을 쓴다 */
    const textAt = new Map<string, RiskText>();
    for (const text of texts) {
        const [from, to] = text.range.split(":");
        const column = from.replace(/\d/g, "");
        const lastLine = Number(to.replace(/\D/g, ""));
        for (let row = Number(from.replace(/\D/g, "")); row <= lastLine; row += 1) {
            textAt.set(`${column}${row}`, text);
        }
    }

    const rows: string[] = [];
    for (let offset = 0; offset < lastRow; offset += 1) {
        const row = BODY_FIRST_ROW + offset;
        const isFooter = offset >= bodyRows;
        const cells = BODY_COLUMNS.filter(({ key }) => !isFooter || key === "info" || key === "drawing")
            .map((column) =>
                isFooter && column.key === "drawing" ? { ...column, to: "DA" as const } : column
            )
            .flatMap(({ key, from, to, left, right }) => {
                const isInfo = key === "info";
                const isTitle = infoRows.includes(offset);
                const startsStep =
                    offset === 0 ||
                    offset === bodyRows ||
                    (key !== "drawing" && stepRows.includes(offset));
                const endsStep =
                    offset === bodyRows - 1 ||
                    offset === lastRow - 1 ||
                    (key !== "drawing" && stepRows.includes(offset + 1));
                const vertical: Borders = isInfo
                    ? {
                          ...((isTitle || infoRows.includes(offset - 1)) && { top: "hair" }),
                          ...(offset === 0 && { top: "medium" }),
                          ...((isTitle || infoRows.includes(offset + 1)) && { bottom: "hair" }),
                          ...(offset === lastRow - 1 && { bottom: "medium" }),
                      }
                    : {
                          ...(startsStep && { top: "medium" }),
                          ...(endsStep && { bottom: "medium" }),
                      };
                const text = textAt.get(`${from}${row}`);
                const look = {
                    size: text?.size ?? 12,
                    bold: text?.bold ?? false,
                    align: text?.align ?? "left",
                };
                const first = parseColumn(from);
                const last = parseColumn(to);
                return Array.from({ length: last - first + 1 }, (_, index) => {
                    const column = first + index;
                    const name = `${toColumnName(column)}${row}`;
                    const style = styles.create(
                        baseStyle,
                        {
                            ...(column === first && { left }),
                            ...(column === last && { right }),
                            ...vertical,
                        },
                        look
                    );
                    const starts = text?.range.startsWith(`${name}:`);
                    return toCellXml(name, style, starts && text ? text.text : "");
                });
            });
        const height = isFooter ? FOOTER_ROW_HEIGHTS[offset - bodyRows] : BODY_ROW_HEIGHT;
        rows.push(`<row r="${row}" ht="${height}" customHeight="1">${cells.join("")}</row>`);
    }
    return rows.join("");
}

function replaceBody(sheet: string, layout: RiskBodyLayout, styles: StyleBook): string {
    const lastRow = BODY_FIRST_ROW + layout.bodyRows + FOOTER_ROW_HEIGHTS.length - 1;
    const body = buildBodyRows(layout, styles, getStyleId(sheet, "AC12"));
    const getRow = (cell: string) => Number(cell.match(/\d+/)?.[0]);
    // 양식 아래의 빈 줄(인쇄 범위 밖)은 버린다. 본문이 길어지면 겹친다
    let next = replaceOnce(
        sheet,
        new RegExp(`<row r="${BODY_FIRST_ROW}"[\\s\\S]*</sheetData>`),
        () => `${body}</sheetData>`
    );
    const merges = [
        ...[...next.matchAll(/<mergeCell ref="([^"]+)"\/>/g)]
            .map(([, range]) => range)
            .filter((range) => getRow(range) < BODY_FIRST_ROW),
        ...layout.texts.map(({ range }) => range),
    ];
    next = replaceOnce(
        next,
        /<mergeCells [^>]*>[\s\S]*?<\/mergeCells>/,
        () =>
            `<mergeCells count="${merges.length}">` +
            `${merges.map((range) => `<mergeCell ref="${range}"/>`).join("")}</mergeCells>`
    );
    next = replaceOnce(next, /<dimension ref="[^"]*"\/>/, () => `<dimension ref="A1:DA${lastRow}"/>`);
    return replaceOnce(next, /<selection [^>]*\/>/, () => '<selection activeCell="A1" sqref="A1"/>');
}

// ---- 그림 ----

/** pt 위치 → 그 위치가 든 칸과 칸 안에서의 거리 */
function toAnchor(position: number, startOf: (index: number) => number): { index: number; offset: number } {
    let index = 0;
    while (startOf(index + 1) <= position) index += 1;
    return { index, offset: Math.round((position - startOf(index)) * EMU_PER_PT) };
}

type SheetPicture = { name: string; box: SheetBox; extension: "png" | "jpeg"; data: Blob };

function buildPictureXml(picture: SheetPicture, index: number, relationId: string, bodyRows: number) {
    const { box, name } = picture;
    const column = toAnchor(box.x, getColumnLeft);
    const row = toAnchor(box.y, (rowIndex) => getRowTop(rowIndex, bodyRows));
    const toEmu = (value: number) => Math.round(value * EMU_PER_PT);
    const extent = `cx="${toEmu(box.width)}" cy="${toEmu(box.height)}"`;
    return (
        `<xdr:oneCellAnchor><xdr:from><xdr:col>${column.index}</xdr:col><xdr:colOff>${column.offset}</xdr:colOff>` +
        `<xdr:row>${row.index}</xdr:row><xdr:rowOff>${row.offset}</xdr:rowOff></xdr:from><xdr:ext ${extent}/>` +
        `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${1001 + index}" name="${name}"/>` +
        `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
        `<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relationId}"/>` +
        `<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
        `<xdr:spPr><a:xfrm><a:off x="${toEmu(box.x)}" y="${toEmu(box.y)}"/><a:ext ${extent}/></a:xfrm>` +
        `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`
    );
}

/** 양식 아래(인쇄 범위 밖)에 있던 도형이 길어진 본문과 겹치지 않게 같이 내린다 */
function shiftShapesBelow(drawing: string, addedRows: number): string {
    const lastTemplateRow = BODY_FIRST_ROW + TEMPLATE_BODY_ROWS + FOOTER_ROW_HEIGHTS.length - 1;
    return drawing.replace(/<xdr:(oneCell|twoCell)Anchor[\s\S]*?<\/xdr:\1Anchor>/g, (anchor) => {
        const firstRow = Number(anchor.match(/<xdr:row>(\d+)<\/xdr:row>/)?.[1]);
        if (!(firstRow >= lastTemplateRow)) return anchor;
        return anchor.replace(
            /<xdr:row>(\d+)<\/xdr:row>/g,
            (_all, row) => `<xdr:row>${Number(row) + addedRows}</xdr:row>`
        );
    });
}

// ---- 파일 ----

export type RiskAssessmentContent = {
    headTexts: RiskText[];
    layout: RiskBodyLayout;
    signatures: { range: string; signature: FormSignature }[];
};

export async function buildRiskAssessmentXlsx({
    headTexts,
    layout,
    signatures,
}: RiskAssessmentContent): Promise<Blob> {
    const [{ default: JSZip }, response] = await Promise.all([import("jszip"), fetch(templateUrl)]);
    if (!response.ok) throw new Error("양식을 불러오지 못했습니다.");
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const edit = async (path: string, change: (xml: string) => string) => {
        const file = zip.file(path);
        if (!file) throw new Error(FORM_ERROR);
        zip.file(path, change(await file.async("string")), { createFolders: false });
    };

    const stylesFile = zip.file("xl/styles.xml");
    if (!stylesFile) throw new Error(FORM_ERROR);
    const styles = new StyleBook(await stylesFile.async("string"));
    await edit("xl/worksheets/sheet1.xml", (xml) => {
        let sheet = replaceBody(xml, layout, styles);
        for (const { range, text, size, shrunk } of headTexts) {
            const cell = range.split(":")[0];
            const style = getStyleId(sheet, cell);
            sheet = replaceOnce(
                sheet,
                new RegExp(`<c r="${cell}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`),
                () => toCellXml(cell, shrunk ? styles.withSize(style, size) : style, text)
            );
        }
        return sheet;
    });
    await edit("xl/styles.xml", () => styles.toXml());

    const addedRows = layout.bodyRows - TEMPLATE_BODY_ROWS;
    const lastRow = BODY_FIRST_ROW + layout.bodyRows + FOOTER_ROW_HEIGHTS.length - 1;
    await edit("xl/workbook.xml", (xml) =>
        replaceOnce(xml, /(\$A\$1:\$DA\$)\d+/, (_all, range) => `${range}${lastRow}`)
    );

    const pictures: SheetPicture[] = await Promise.all([
        ...signatures.map(async ({ range, signature }, index): Promise<SheetPicture> => {
            const box = fitRiskSignature(range, signature);
            const data = await signatureToPng(signature, box.width, box.height);
            return { name: `서명 ${index + 1}`, box, extension: "png", data };
        }),
        ...layout.images.map(
            async ({ src, box }, index): Promise<SheetPicture> => ({
                name: `개략도 ${index + 1}`,
                box,
                extension: src.startsWith("data:image/png") ? "png" : "jpeg",
                data: await (await fetch(src)).blob(),
            })
        ),
    ]);
    const files = pictures.map(({ extension }, index) => `picture${index + 1}.${extension}`);
    const relationIds = pictures.map((_, index) => `rIdPicture${index + 1}`);
    pictures.forEach(({ data }, index) =>
        zip.file(`xl/media/${files[index]}`, data, { createFolders: false })
    );
    await edit("xl/drawings/drawing1.xml", (xml) =>
        replaceOnce(
            shiftShapesBelow(xml, addedRows),
            /<\/xdr:wsDr>/,
            (end) =>
                pictures
                    .map((picture, index) =>
                        buildPictureXml(picture, index, relationIds[index], layout.bodyRows)
                    )
                    .join("") + end
        )
    );
    await edit("xl/drawings/_rels/drawing1.xml.rels", (xml) =>
        replaceOnce(
            xml,
            /<\/Relationships>/,
            (end) =>
                files
                    .map(
                        (file, index) =>
                            `<Relationship Id="${relationIds[index]}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${file}"/>`
                    )
                    .join("") + end
        )
    );
    await edit("[Content_Types].xml", (xml) =>
        (["png", "jpeg"] as const).reduce(
            (types, extension) =>
                new RegExp(`Extension="${extension}"`, "i").test(types)
                    ? types
                    : replaceOnce(
                          types,
                          /<Types [^>]*>/,
                          (start) =>
                              `${start}<Default Extension="${extension}" ContentType="image/${extension}"/>`
                      ),
            xml
        )
    );

    return zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
}

export function riskAssessmentFileName(work: string): string {
    return `비일상작업_위험성평가_${work.replace(/\s+/g, " ").trim()}.xlsx`;
}
