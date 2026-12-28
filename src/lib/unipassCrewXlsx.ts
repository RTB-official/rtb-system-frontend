// 일정 등록 > 양식 작성 > 유니패스 > 승선신고서 승선자명단 (엑셀)
// 받은 양식의 5행부터 한 사람에 한 줄씩 적는다. 양식 파일은 scripts/build-unipass-crew-template.mjs 로 만든다.
import templateUrl from "../assets/forms/unipass-crew.xlsx?url";
import type { CrewInfo } from "./unipassCrew";

const FORM_ERROR = "양식을 읽지 못했습니다.";
const SHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** 이 줄부터 한 사람에 한 줄씩 적는다 */
const FIRST_ROW = 5;

/** 모든 승선자에게 똑같이 적는 값 */
const VISIT_TARGET = "기관장";
const POSITION = "기관장";
const RELATION = "업무";
const COMPANY_CODE = "030G1380";

/** 받은 양식의 칸. 너비는 엑셀에서 보이는 픽셀이다 */
export const CREW_COLUMNS = [
    { key: "A", title: "방문대상자", required: true, width: 104, centered: false },
    { key: "B", title: "직책", required: true, width: 72, centered: true },
    { key: "C", title: "관계", required: true, width: 72, centered: false },
    { key: "D", title: "승선자성명", required: true, width: 194, centered: false },
    { key: "E", title: "승선구분", required: true, width: 141, centered: true },
    { key: "F", title: "생년월일/여권번호", required: true, width: 138, centered: true },
    { key: "G", title: "우편번호", required: false, width: 118, centered: true },
    { key: "H", title: "기본주소", required: true, width: 410, centered: false },
    { key: "I", title: "상세주소", required: false, width: 215, centered: false },
    { key: "J", title: "승선자 업체부호", required: false, width: 215, centered: false },
    { key: "K", title: "비고", required: false, width: 352, centered: false },
];

/** 한 사람의 줄에 적는 글자. 내려받는 엑셀과 미리보기가 함께 쓴다 */
export const getCrewCells = (person: CrewInfo): Record<string, string> => ({
    A: VISIT_TARGET,
    B: POSITION,
    C: RELATION,
    D: person.name.trim(),
    E: person.isForeigner ? "2" : "1",
    F: person.idNumber,
    H: person.address.trim(),
    I: person.addressDetail.trim(),
    J: COMPANY_CODE,
});

const escapeXml = (text: string) =>
    text
        // XML 에 넣을 수 없는 제어 문자
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f]/g, " ")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

export function unipassCrewFileName(shipName: string): string {
    const name = shipName.replace(/\s+/g, " ").replace(/[\\/:*?"<>|]/g, "_").trim();
    return `유니패스 승선신고서${name ? `_${name}` : ""}.xlsx`;
}

export async function buildUnipassCrew(crew: CrewInfo[]): Promise<Blob> {
    const [{ default: JSZip }, response] = await Promise.all([import("jszip"), fetch(templateUrl)]);
    if (!response.ok) throw new Error("양식을 불러오지 못했습니다.");
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const read = async (path: string) => {
        const file = zip.file(path);
        if (!file) throw new Error(FORM_ERROR);
        return file.async("string");
    };
    const sheetPath = "xl/worksheets/sheet1.xml";
    const stringsPath = "xl/sharedStrings.xml";
    const [sheet, strings] = await Promise.all([read(sheetPath), read(stringsPath)]);
    if (!sheet.includes("</sheetData>") || !strings.includes("</sst>")) throw new Error(FORM_ERROR);

    // 유니패스가 읽는 파일이므로 엑셀이 저장할 때와 같이 글자를 공용 글자표에 넣는다
    const firstIndex = strings.match(/<si>/g)?.length ?? 0;
    const added: string[] = [];
    const indexOf = (text: string) => {
        const known = added.indexOf(text);
        return firstIndex + (known >= 0 ? known : added.push(text) - 1);
    };
    const rows = crew.map((person, index) => {
        const r = FIRST_ROW + index;
        const cells = getCrewCells(person);
        const xml = CREW_COLUMNS.filter(({ key }) => cells[key])
            .map(
                ({ key, centered }) =>
                    `<c r="${key}${r}" s="${centered ? 5 : 4}" t="s"><v>${indexOf(cells[key])}</v></c>`
            )
            .join("");
        return `<row r="${r}" spans="1:11">${xml}</row>`;
    });

    zip.file(
        sheetPath,
        sheet
            .replace("</sheetData>", () => `${rows.join("")}</sheetData>`)
            .replace(/<dimension ref="[^"]*"/, `<dimension ref="A1:K${FIRST_ROW + crew.length - 1}"`),
        { createFolders: false }
    );
    const items = added.map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`);
    zip.file(
        stringsPath,
        strings
            // 글자 수는 없어도 되는 값이라, 틀린 수를 남기지 않고 뺀다
            .replace(/ (?:count|uniqueCount)="\d+"/g, "")
            .replace("</sst>", () => `${items.join("")}</sst>`),
        { createFolders: false }
    );
    return zip.generateAsync({ type: "blob", mimeType: SHEET_TYPE, compression: "DEFLATE" });
}
