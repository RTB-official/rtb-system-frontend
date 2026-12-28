// 일정 등록 > 양식 작성 > 한화 > 내방 작업신청서 (엑셀)
// 받은 엑셀의 칸 값과 라디오 · 체크 표시만 바꾼다. 양식 파일은 scripts/build-hanwha-work-request-template.mjs 로 만든다.
import templateUrl from "../assets/forms/hanwha-work-request.xlsx?url";
import {
    getCheckedOptions,
    layoutWorkRequest,
    type HanwhaWorkRequestValues,
} from "./hanwhaWorkRequestSheet";

const FORM_ERROR = "양식을 읽지 못했습니다.";
const SHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function replaceOnce(xml: string, pattern: RegExp, replace: (...groups: string[]) => string): string {
    let found = false;
    const next = xml.replace(pattern, (...args) => {
        found = true;
        return replace(...(args as string[]));
    });
    if (!found) throw new Error(FORM_ERROR);
    return next;
}

const escapeXml = (text: string) =>
    text
        // XML 에 넣을 수 없는 제어 문자
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f]/g, "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

/** 엑셀의 날짜: 1899-12-30 부터 센 날수 */
function toSerialDate(date: string): number {
    const [year, month, day] = date.split("-").map(Number);
    return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86400000);
}

/** 엑셀의 시간: 하루를 1 로 본 크기 */
function toSerialTime(time: string): number {
    const [hour, minute] = time.split(":").map(Number);
    return (hour * 60 + minute) / 1440;
}

export function hanwhaWorkRequestFileName(workName: string): string {
    const name = workName.replace(/\s+/g, " ").replace(/[\\/:*?"<>|]/g, "_").trim();
    return `한화엔진 내방 작업신청서${name ? `_${name}` : ""}.xlsx`;
}

export async function buildHanwhaWorkRequest(values: HanwhaWorkRequestValues): Promise<Blob> {
    const [{ default: JSZip }, response] = await Promise.all([import("jszip"), fetch(templateUrl)]);
    if (!response.ok) throw new Error("양식을 불러오지 못했습니다.");
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const edit = async (path: string, change: (xml: string) => string) => {
        const file = zip.file(path);
        if (!file) throw new Error(FORM_ERROR);
        zip.file(path, change(await file.async("string")), { createFolders: false });
    };

    const numbers: Record<string, number> = {
        H5: toSerialTime(values.startTime),
        M5: toSerialTime(values.endTime),
        V5: toSerialDate(values.startDate),
        AA5: toSerialDate(values.endDate),
    };
    await edit("xl/worksheets/sheet1.xml", (xml) =>
        layoutWorkRequest(values).reduce((sheet, { cell, lines }) => {
            const text = lines.join("\n");
            if (!text) return sheet;
            return replaceOnce(sheet, new RegExp(`<c r="${cell}" s="(\\d+)"/>`), (_all, style) =>
                cell in numbers
                    ? `<c r="${cell}" s="${style}"><v>${numbers[cell]}</v></c>`
                    : `<c r="${cell}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`
            );
        }, xml)
    );

    // 라디오 · 체크는 두 곳에 적혀 있다 (새 엑셀이 읽는 것과 옛 방식)
    const checked = getCheckedOptions(values);
    for (const { control } of checked) {
        await edit(`xl/ctrlProps/ctrlProp${control}.xml`, (xml) =>
            replaceOnce(xml, / objectType="\w+"/, (type) => `${type} checked="Checked"`)
        );
    }
    await edit("xl/drawings/vmlDrawing1.vml", (xml) =>
        checked.reduce(
            (vml, { shapeId }) =>
                replaceOnce(
                    vml,
                    new RegExp(`id="_x0000_s${shapeId}"(?:(?!</v:shape>)[\\s\\S])*?(?=<x:NoThreeD/>)`),
                    (shape) => `${shape}<x:Checked>1</x:Checked>\n   `
                ),
            xml
        )
    );

    return zip.generateAsync({ type: "blob", mimeType: SHEET_TYPE, compression: "DEFLATE" });
}
