// 이미 작성한 비일상작업 위험성평가 엑셀(.xlsx) → 본문
// 파일마다 표 머리의 행이 조금씩 달라 「작업수순」 「유해위험요인」 같은 머리글의 위치로 칸을 찾는다.
import type JSZip from "jszip";
import { RISK_INFO_FIELDS, type RiskInfoKey, type StoredRiskBody } from "./riskBody";

const MAX_FILE_SIZE = 30 * 1024 * 1024;
const OPEN_ERROR = "엑셀 파일을 열 수 없습니다. xlsx 파일인지 확인하세요.";
const FORM_ERROR = "비일상작업 위험성평가 양식이 아닙니다.";

export type ImportedRiskSheet = {
    /** 시트에 적힌 작업명. 없으면 시트 이름 */
    name: string;
    /** 그림은 pictures 로 따로 준다. 줄이는 일은 화면에서 한다 */
    body: StoredRiskBody;
    pictures: Blob[];
};

// ---- 엑셀 읽기 ----

type Cell = { column: number; row: number; text: string };

const parseXml = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");
const findAll = (node: Document | Element, tag: string): Element[] =>
    Array.from(node.getElementsByTagNameNS("*", tag));
const findText = (node: Element, tag: string) => findAll(node, tag)[0]?.textContent ?? "";

/** 셀 글자. 한자 읽는 법(rPh)은 뺀다 */
const readRichText = (node: Element) =>
    findAll(node, "t")
        .filter((item) => (item.parentNode as Element | null)?.localName !== "rPh")
        .map((item) => item.textContent ?? "")
        .join("");

async function readXml(zip: JSZip, path: string): Promise<Document | null> {
    const file = zip.file(path);
    return file ? parseXml(await file.async("string")) : null;
}

/** 관계 id → 파일 경로 */
async function readRelations(zip: JSZip, path: string): Promise<Map<string, string>> {
    const slash = path.lastIndexOf("/");
    const folder = path.slice(0, slash);
    const xml = await readXml(zip, `${folder}/_rels/${path.slice(slash + 1)}.rels`);
    return new Map(
        (xml ? findAll(xml, "Relationship") : []).map((relation) => {
            const target = relation.getAttribute("Target") ?? "";
            const parts = target.startsWith("/") ? [] : folder.split("/");
            for (const part of target.split("/")) {
                if (part === "..") parts.pop();
                else if (part && part !== ".") parts.push(part);
            }
            return [relation.getAttribute("Id") ?? "", parts.join("/")];
        })
    );
}

/** r:id · r:embed 처럼 관계를 가리키는 속성 */
const getRelationId = (node: Element | undefined, name: string) =>
    (node && Array.from(node.attributes).find((item) => item.localName === name && item.prefix))
        ?.value ?? "";

function readCells(sheet: Document, shared: string[]): Cell[] {
    return findAll(sheet, "c").flatMap((node) => {
        const [, letters, digits] = node.getAttribute("r")?.match(/^([A-Z]+)(\d+)$/) ?? [];
        if (!letters) return [];
        const type = node.getAttribute("t");
        const value = findText(node, "v");
        const text =
            type === "inlineStr" ? readRichText(node) : type === "s" ? shared[Number(value)] : value;
        const column = [...letters].reduce(
            (total, char) => total * 26 + char.charCodeAt(0) - 64,
            0
        );
        return text?.trim()
            ? [{ column, row: Number(digits), text: text.replace(/_x000D_|\r/g, "") }]
            : [];
    });
}

// ---- 표 읽기 ----

const squeeze = (text: string) => text.replace(/\s+/g, "");
/** 끝에 잘못 눌린 ` 도 뺀다 */
const tidy = (text: string) => text.replace(/\s+/g, " ").replace(/[\s`]+$/, "").trim();
/** 비었다는 뜻으로 그은 줄 */
const isDash = (text: string) => /^[\s\-–—ㅡ_]*$/.test(text);

/** 칸 묶음 안의 한 줄. number 는 앞에 붙은 번호(1. / 1.1 / 1.1.1)가 있었는지 */
type Line = { row: number; text: string; numbered: boolean };

/** 한 행에 나뉘어 있는 칸은 잇고, 칸 안에서 줄을 바꾼 것은 나눈다 */
function readLines(cells: Cell[], from: number, to: number, number: RegExp): Line[] {
    const rows = new Map<number, Cell[]>();
    for (const cell of cells) {
        if (cell.column < from || cell.column >= to) continue;
        rows.set(cell.row, [...(rows.get(cell.row) ?? []), cell]);
    }
    return [...rows].flatMap(([row, parts]) => {
        parts.sort((a, b) => a.column - b.column);
        // 번호만 따로 적은 칸. 2.2 가 2.2000000000000002 로 저장되기도 한다
        const hasNumberCell = parts.length > 1 && /^[\d.]+$/.test(parts[0].text.trim());
        const text = (hasNumberCell ? parts.slice(1) : parts).map((part) => part.text).join(" ");
        return text
            .split("\n")
            .map((line, index) => {
                const trimmed = tidy(line);
                const rest = trimmed.replace(number, "");
                return {
                    row,
                    text: rest.trim(),
                    numbered: rest !== trimmed || (hasNumberCell && index === 0),
                };
            })
            .filter((line) => !isDash(line.text));
    });
}

const STEP_NUMBER = /^\d+\s*[.)]\s*/;
const HAZARD_NUMBER = /^\d+\s*\.\s*\d+\s*\.?\s*/;
/** 「2.7.1」을 「2.71」로 잘못 적은 것도 번호로 본다 */
const ACTION_NUMBER = /^(\d+\s*\.\s*\d+\s*\.\s*\d+\s*\.?|\d\.\d{2}(?=\s)|[-•·])\s*/;

type Step = StoredRiskBody["steps"][number];
type Hazard = Step["hazards"][number];

/** 표 머리의 위치 */
function findHeader(cells: Cell[]) {
    const find = (label: string, row?: number) =>
        cells.find(
            (cell) =>
                squeeze(cell.text) === label &&
                (row === undefined || Math.abs(cell.row - row) <= 2)
        );
    const step = find("작업수순");
    if (!step) return null;
    const columns = {
        info: find("정보수집항목", step.row),
        drawing: find("개략도", step.row),
        hazard: find("유해위험요인", step.row),
        frequency: find("빈도", step.row),
        severity: find("강도", step.row),
        score: find("평점", step.row),
        action: find("안전/보건작업", step.row),
        note: find("비고", step.row),
    };
    if (Object.values(columns).some((cell) => !cell)) return null;
    const { info, drawing, hazard, frequency, severity, score, action, note } = columns as Record<
        keyof typeof columns,
        Cell
    >;
    return {
        row: hazard.row,
        info: info.column,
        drawing: drawing.column,
        step: step.column,
        hazard: hazard.column,
        frequency: frequency.column,
        severity: severity.column,
        score: score.column,
        action: action.column,
        note: note.column,
    };
}
type Header = NonNullable<ReturnType<typeof findHeader>>;

function readSteps(cells: Cell[], header: Header): Step[] {
    const titles = readLines(cells, header.step, header.hazard, STEP_NUMBER);
    const hazards = readLines(cells, header.hazard, header.frequency, HAZARD_NUMBER);
    const actions = readLines(cells, header.action, header.note, ACTION_NUMBER);
    const notes = cells.filter(({ column }) => column >= header.note);
    const getValue = (row: number, from: number, to: number) =>
        cells
            .find((cell) => cell.row === row && cell.column >= from && cell.column < to)
            ?.text.trim() ?? "";
    const getScores = (row: number) => ({
        frequency: getValue(row, header.frequency, header.severity),
        severity: getValue(row, header.severity, header.score),
        score: getValue(row, header.score, header.action),
    });

    const steps: Step[] = [];
    let hazard: Hazard | null = null;
    let lastActionNumbered = false;
    const addStep = (title: string) => {
        steps.push({ title, note: "", hazards: [] });
        hazard = null;
    };
    const addHazard = (row: number, text: string): Hazard => {
        if (steps.length === 0) addStep("");
        const next: Hazard = { text, ...getScores(row), actions: [] };
        steps[steps.length - 1].hazards.push(next);
        hazard = next;
        return next;
    };

    const rows = [...new Set([...titles, ...hazards, ...actions, ...notes].map(({ row }) => row))];
    for (const row of rows.sort((a, b) => a - b)) {
        const rowHazards = hazards.filter((line) => line.row === row);
        const startsHazard = (line: Line) =>
            line.numbered || hazard === null || Object.values(getScores(row)).some(Boolean);
        titles
            .filter((line) => line.row === row)
            .forEach((line, index) => {
                // 번호가 없는 수순도 있다. 위험요인이 같은 행에서 시작하면 새 수순이다
                const isNew =
                    line.numbered ||
                    steps.length === 0 ||
                    (index === 0 && rowHazards.some((item) => item.numbered));
                if (isNew) addStep(line.text);
                else steps[steps.length - 1].title = tidy(`${steps[steps.length - 1].title} ${line.text}`);
            });
        rowHazards.forEach((line, index) => {
            if (hazard === null || (index === 0 ? startsHazard(line) : line.numbered)) {
                addHazard(row, line.text);
            } else {
                hazard.text = tidy(`${hazard.text} ${line.text}`);
            }
        });
        for (const line of actions.filter((item) => item.row === row)) {
            const target: Hazard = hazard ?? addHazard(row, "");
            const last = target.actions.length - 1;
            if (!line.numbered && last >= 0 && lastActionNumbered) {
                target.actions[last] = tidy(`${target.actions[last]} ${line.text}`);
            } else {
                target.actions.push(line.text);
                lastActionNumbered = line.numbered;
            }
        }
        for (const { text } of notes.filter((cell) => cell.row === row)) {
            if (steps.length === 0 || isDash(text)) continue;
            const step = steps[steps.length - 1];
            step.note = [step.note, text.trim()].filter(Boolean).join("\n");
        }
    }
    return resolveReferences(steps.filter(({ title, hazards: items }) => title || items.length > 0));
}

/** 「상동」 「2번 항목 동일」은 가리키는 수순의 내용으로 바꾼다. 다른 작업과 합치면 번호가 달라진다 */
function resolveReferences(steps: Step[]): Step[] {
    steps.forEach((step, index) => {
        if (step.hazards.length !== 1) return;
        const text = step.hazards[0].text.trim();
        const number = text.match(/^(\d+)번 항목 동일$/)?.[1];
        const source = number
            ? steps[Number(number) - 1]
            : /^(상동|동일)$/.test(text)
              ? steps[index - 1]
              : undefined;
        if (source && source !== step) {
            step.hazards = source.hazards.map((hazard) => ({ ...hazard, actions: [...hazard.actions] }));
        }
    });
    return steps;
}

const INFO_LABELS = new Map<string, RiskInfoKey>(
    RISK_INFO_FIELDS.map(({ key, label }) => [squeeze(label), key])
);

function readInfo(cells: Cell[], header: Header): StoredRiskBody["info"] {
    const info: StoredRiskBody["info"] = {};
    let key: RiskInfoKey | undefined;
    const infoCells = cells
        .filter(({ column }) => column >= header.info && column < header.drawing)
        .sort((a, b) => a.row - b.row || a.column - b.column);
    for (const { text } of infoCells) {
        const label = squeeze(text);
        if (INFO_LABELS.has(label)) {
            key = INFO_LABELS.get(label);
            continue;
        }
        // 작업 기간 · 인원은 양식 위쪽에서 따로 적는다
        if (/^(작업진행기간|작업인원)/.test(label)) key = undefined;
        if (!key) continue;
        const separator = key === "tools" || key === "equipment" ? /[\n,]/ : /\n/;
        const items = text
            .split(separator)
            .map((item) => tidy(item).replace(/^[-•·]\s*/, ""))
            .filter((item) => !isDash(item));
        if (items.length > 0) info[key] = [...(info[key] ?? []), ...items];
    }
    return info;
}

const CAUTION_LABEL = /^주의\s*포인트\s*:?\s*/;

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

/** 개략도 칸에 놓인 그림. 도형 묶음과 결재 칸의 서명은 뺀다 */
async function readPictures(
    zip: JSZip,
    sheetPath: string,
    sheet: Document,
    header: Header,
    lastRow: number
): Promise<Blob[]> {
    const id = getRelationId(findAll(sheet, "drawing")[0], "id");
    const path = (await readRelations(zip, sheetPath)).get(id);
    const drawing = path ? await readXml(zip, path) : null;
    if (!path || !drawing) return [];
    const relations = await readRelations(zip, path);
    const pictures = ["twoCellAnchor", "oneCellAnchor"]
        .flatMap((tag) => findAll(drawing, tag))
        .flatMap((anchor) => {
            const from = findAll(anchor, "from")[0];
            const picture = findAll(anchor, "pic").find((item) => item.parentNode === anchor);
            const target = relations.get(getRelationId(picture && findAll(picture, "blip")[0], "embed"));
            if (!from || !target) return [];
            // 그림의 위치는 0부터 센다
            const column = Number(findText(from, "col")) + 1;
            const row = Number(findText(from, "row")) + 1;
            const isInside =
                column >= header.drawing && column < header.step && row >= header.row && row < lastRow;
            return isInside ? [{ column, row, target }] : [];
        })
        .sort((a, b) => a.row - b.row || a.column - b.column);
    const blobs = await Promise.all(
        pictures.map(async ({ target }) => {
            const type = IMAGE_TYPES[target.split(".").pop()?.toLowerCase() ?? ""];
            const data = type ? await zip.file(target)?.async("arraybuffer") : undefined;
            return data ? [new Blob([data], { type })] : [];
        })
    );
    return blobs.flat();
}

async function readSheet(
    zip: JSZip,
    path: string,
    sheetName: string,
    shared: string[]
): Promise<ImportedRiskSheet | null> {
    const sheet = await readXml(zip, path);
    if (!sheet) return null;
    const cells = readCells(sheet, shared);
    const header = findHeader(cells);
    if (!header) return null;
    const caution = cells.find(
        ({ row, column, text }) =>
            row > header.row &&
            column >= header.drawing &&
            column < header.step &&
            CAUTION_LABEL.test(text.trim())
    );
    const lastRow = caution?.row ?? Infinity;
    const table = cells.filter(({ row }) => row > header.row && row < lastRow);
    const steps = readSteps(table, header);
    if (steps.length === 0) return null;
    // 자재정보는 「주의 포인트」 옆까지 이어진다
    const infoCells = cells.filter(({ row }) => row > header.row && row < lastRow + 3);
    const title = cells.find(({ row, text }) => row < header.row && squeeze(text) === "작업명");
    const name =
        title &&
        cells
            .filter(({ row, column }) => row === title.row && column > title.column)
            .sort((a, b) => a.column - b.column)[0]?.text;
    return {
        name: tidy(name ?? "") || sheetName,
        body: {
            version: 1,
            info: readInfo(infoCells, header),
            images: [],
            steps,
            caution: tidy(caution?.text ?? "").replace(CAUTION_LABEL, ""),
        },
        pictures: await readPictures(zip, path, sheet, header, lastRow),
    };
}

/** 위험성평가가 든 시트만, 엑셀에서 보이는 순서대로 */
export async function readRiskAssessmentXlsx(file: Blob): Promise<ImportedRiskSheet[]> {
    if (file.size > MAX_FILE_SIZE) throw new Error("30MB가 넘는 파일은 열 수 없습니다.");
    const { default: Zip } = await import("jszip");
    const zip = await Zip.loadAsync(await file.arrayBuffer()).catch(() => {
        throw new Error(OPEN_ERROR);
    });
    const workbook = await readXml(zip, "xl/workbook.xml");
    if (!workbook) throw new Error(OPEN_ERROR);
    const strings = await readXml(zip, "xl/sharedStrings.xml");
    const shared = strings ? findAll(strings, "si").map(readRichText) : [];
    const relations = await readRelations(zip, "xl/workbook.xml");
    const sheets: ImportedRiskSheet[] = [];
    for (const node of findAll(workbook, "sheet")) {
        if (/hidden/i.test(node.getAttribute("state") ?? "")) continue;
        const path = relations.get(getRelationId(node, "id"));
        const sheet = path
            ? await readSheet(zip, path, node.getAttribute("name") ?? "", shared)
            : null;
        if (sheet) sheets.push(sheet);
    }
    if (sheets.length === 0) throw new Error(FORM_ERROR);
    return sheets;
}
