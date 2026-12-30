// 비일상작업 위험성평가의 본문 (정보수집항목 · 개략도 · 작업 수순 · 안전/보건 · 비고)
// 번호(1. / 1.1 / 1.1.1)는 저장하지 않는다. 순서를 바꾸면 다시 붙여야 하므로 보여 줄 때 매긴다.

/** 왼쪽 「정보수집항목」 중 줄 단위로 채우는 항목 */
export const RISK_INFO_FIELDS = [
    { key: "tools", label: "작업도구" },
    { key: "equipment", label: "작업장비 및 설비" },
    { key: "transport", label: "인력운반시 거리/높이(중량)" },
    { key: "utility", label: "이용 서비스(Utility)" },
    { key: "chemicals", label: "사용 화학물질" },
    { key: "exposure", label: "작업중 노출물질" },
    { key: "process", label: "선/후 공정" },
    { key: "materials", label: "자재정보" },
] as const;
export type RiskInfoKey = (typeof RISK_INFO_FIELDS)[number]["key"];

export type RiskItem = { id: string; text: string };
export type RiskHazard = {
    id: string;
    /** 유해위험요인 */
    text: string;
    frequency: string;
    severity: string;
    score: string;
    /** 안전/보건 작업 */
    actions: RiskItem[];
};
export type RiskStep = {
    id: string;
    /** 작업 수순 */
    title: string;
    hazards: RiskHazard[];
    /** 비고 */
    note: string;
};
/** src 는 그림 자체(data URL). 양식과 함께 DB 에 저장한다 */
export type RiskImage = { id: string; src: string; width: number; height: number };
export type RiskBody = {
    info: Record<RiskInfoKey, RiskItem[]>;
    images: RiskImage[];
    steps: RiskStep[];
    /** 주의 포인트 */
    caution: string;
};

/** 개략도 칸이 좁아 이보다 많으면 알아볼 수 없다 */
export const MAX_RISK_IMAGES = 6;
export const DEFAULT_RISK_CAUTION = "작업전 TBM실시,  개인 보호구 착용 철저";
/** 유해위험요인 대신 앞의 내용을 가리키는 말. 번호를 붙이지 않는다 */
const REFERENCE_TEXT = /^(상동|동일|\d+번 항목 동일)$/;

let lastId = 0;
export function createRiskId(): string {
    lastId += 1;
    return `risk-${lastId}`;
}

export const createRiskItem = (text = ""): RiskItem => ({ id: createRiskId(), text });
export const createRiskHazard = (): RiskHazard => ({
    id: createRiskId(),
    text: "",
    frequency: "",
    severity: "",
    score: "",
    actions: [createRiskItem()],
});
export const createRiskStep = (): RiskStep => ({
    id: createRiskId(),
    title: "",
    hazards: [createRiskHazard()],
    note: "",
});

export function createEmptyRiskBody(): RiskBody {
    return {
        info: mapInfo(() => []),
        images: [],
        steps: [],
        caution: DEFAULT_RISK_CAUTION,
    };
}

function mapInfo(getItems: (key: RiskInfoKey) => RiskItem[]): Record<RiskInfoKey, RiskItem[]> {
    return Object.fromEntries(
        RISK_INFO_FIELDS.map(({ key }) => [key, getItems(key)])
    ) as Record<RiskInfoKey, RiskItem[]>;
}

const hasText = ({ text }: { text: string }) => text.trim() !== "";

/** 아무것도 적지 않은 줄을 뺀 본문. 양식에 넣고 저장하는 값이다 */
export function compactRiskBody(body: RiskBody): RiskBody {
    return {
        ...body,
        info: mapInfo((key) => body.info[key].filter(hasText)),
        steps: body.steps
            .map((step) => ({
                ...step,
                hazards: step.hazards
                    .map((hazard) => ({ ...hazard, actions: hazard.actions.filter(hasText) }))
                    .filter((hazard) => hasText(hazard) || hazard.actions.length > 0),
            }))
            .filter((step) => step.title.trim() || step.note.trim() || step.hazards.length > 0),
    };
}

export function isRiskBodyEmpty(body: RiskBody): boolean {
    const { info, images, steps } = compactRiskBody(body);
    return (
        images.length === 0 &&
        steps.length === 0 &&
        RISK_INFO_FIELDS.every(({ key }) => info[key].length === 0)
    );
}

/** 유해위험요인의 번호. 「상동」처럼 앞을 가리키는 말에는 붙이지 않는다 */
export function getHazardNumber(step: number, hazard: number, text: string): string {
    return REFERENCE_TEXT.test(text.trim()) ? "" : `${step + 1}.${hazard + 1}`;
}

/** 빈도 × 강도. 둘 다 숫자일 때만 */
export function getRiskScore(frequency: string, severity: string): string | null {
    if (!/^\d+$/.test(frequency) || !/^\d+$/.test(severity)) return null;
    return String(Number(frequency) * Number(severity));
}

// ---- 작업 불러와 합치기 ----

/** 띄어쓰기 · 문장부호 · 대소문자만 다른 것은 같은 내용으로 본다 */
export const normalize = (text: string) => text.toLowerCase().replace(/[\s.,·'"’‘`]/g, "");

/** 같은 내용이 이미 있으면 onSame 으로 합치고, 없으면 뒤에 더한다. 비어 있는 글은 같은 것으로 보지 않는다 */
function mergeList<T>(
    current: T[],
    incoming: T[],
    keyOf: (item: T) => string,
    onSame: (current: T, incoming: T) => T = (item) => item
): T[] {
    const merged = [...current];
    for (const item of incoming) {
        const key = keyOf(item);
        const index = key ? merged.findIndex((other) => keyOf(other) === key) : -1;
        if (index < 0) merged.push(item);
        else merged[index] = onSame(merged[index], item);
    }
    return merged;
}

const mergeItems = (current: RiskItem[], incoming: RiskItem[]) =>
    mergeList(current, incoming, (item) => normalize(item.text));

/**
 * 같은 글의 위험요인은 하나로 합친다.
 * 한 수순에 같은 글이 여러 번 있으면(원본의 「Cyl' cover 취급 시 위험」 3개) 안전작업이 겹치는 것끼리만 합친다.
 */
function mergeHazards(current: RiskHazard[], incoming: RiskHazard[]): RiskHazard[] {
    const merged = [...current];
    const keyOf = (hazard: RiskHazard) => normalize(hazard.text);
    for (const hazard of incoming) {
        const key = keyOf(hazard);
        const isSame = (other: RiskHazard) => key !== "" && keyOf(other) === key;
        const repeated =
            current.filter(isSame).length > 1 || incoming.filter(isSame).length > 1;
        const actions = new Set(hazard.actions.map((action) => normalize(action.text)));
        const index = merged.findIndex(
            (other) =>
                isSame(other) &&
                (!repeated || other.actions.some((action) => actions.has(normalize(action.text))))
        );
        if (index < 0) merged.push(hazard);
        else
            merged[index] = {
                ...merged[index],
                actions: mergeItems(merged[index].actions, hazard.actions),
            };
    }
    return merged;
}

function mergeStep(current: RiskStep, incoming: RiskStep): RiskStep {
    return {
        ...current,
        note: current.note.trim() ? current.note : incoming.note,
        hazards: mergeHazards(current.hazards, incoming.hazards),
    };
}

/** 「작업완료 후 주위 마무리」 「주변정리」처럼 맨 뒤에 오는 수순 */
export const isClosingStep = (step: Pick<RiskStep, "title">) => /마무리|(주변|주위)\s*정리/.test(step.title);

/**
 * 불러온 작업을 본문에 더한다. 같은 도구 · 수순 · 위험요인 · 안전작업은 한 번만 남긴다.
 * 이미 적은 점수와 글은 그대로 두고, 새 수순은 마무리 수순 앞에 넣는다.
 * 마무리 수순은 제목이 조금 달라도 하나로 합친다.
 */
export function mergeRiskWork(body: RiskBody, work: RiskBody): RiskBody {
    const current = compactRiskBody(body);
    const incoming = compactRiskBody(work);
    const steps = mergeList(
        current.steps,
        incoming.steps,
        (step) => (isClosingStep(step) ? "마무리" : normalize(step.title)),
        mergeStep
    );
    const added = steps.slice(current.steps.length);
    const kept = steps.slice(0, current.steps.length);
    let closingAt = kept.length;
    while (closingAt > 0 && isClosingStep(kept[closingAt - 1])) closingAt -= 1;
    return {
        ...current,
        info: mapInfo((key) => mergeItems(current.info[key], incoming.info[key])),
        steps: [
            ...kept.slice(0, closingAt),
            ...added.filter((step) => !isClosingStep(step)),
            ...kept.slice(closingAt),
            ...added.filter(isClosingStep),
        ],
    };
}

/** 내용이 같은 수순인지 견주는 값. 제목 · 위험요인 · 점수 · 안전작업 · 비고가 모두 같아야 같다 */
export const getRiskStepKey = (step: RiskStep): string =>
    JSON.stringify([
        normalize(step.title),
        normalize(step.note),
        step.hazards.map(({ text, frequency, severity, score, actions }) => [
            normalize(text),
            frequency.trim(),
            severity.trim(),
            score.trim(),
            actions.filter(hasText).map((action) => normalize(action.text)),
        ]),
    ]);

/** 엑셀에서 읽은 내용을 본문에 더한다. 비어 있던 본문이면 주의 포인트도 엑셀의 것을 쓴다 */
export function mergeRiskImport(body: RiskBody, imported: RiskBody): RiskBody {
    const caution = isRiskBodyEmpty(body) ? imported.caution.trim() : "";
    const sources = new Set(body.images.map(({ src }) => src));
    return {
        ...mergeRiskWork(body, imported),
        images: [
            ...body.images,
            ...imported.images.filter(({ src }) => !sources.has(src)),
        ].slice(0, MAX_RISK_IMAGES),
        caution: caution || body.caution,
    };
}

// ---- 저장하는 형식 ----

/** 저장할 때는 화면에서만 쓰는 id 를 뺀다 */
export type StoredRiskBody = {
    version: 1;
    info: Partial<Record<RiskInfoKey, string[]>>;
    images: Omit<RiskImage, "id">[];
    steps: {
        title: string;
        note: string;
        hazards: (Omit<RiskHazard, "id" | "actions"> & { actions: string[] })[];
    }[];
    caution: string;
};

export function toStoredRiskBody(body: RiskBody): StoredRiskBody {
    const { info, images, steps, caution } = compactRiskBody(body);
    const toTexts = (items: RiskItem[]) => items.map((item) => item.text.trim());
    return {
        version: 1,
        info: Object.fromEntries(RISK_INFO_FIELDS.map(({ key }) => [key, toTexts(info[key])])),
        images: images.map(({ src, width, height }) => ({ src, width, height })),
        steps: steps.map(({ title, note, hazards }) => ({
            title: title.trim(),
            note: note.trim(),
            hazards: hazards.map(({ text, frequency, severity, score, actions }) => ({
                text: text.trim(),
                frequency,
                severity,
                score,
                actions: toTexts(actions),
            })),
        })),
        caution: caution.trim(),
    };
}

const toText = (value: unknown) =>
    typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
const toArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const toRecord = (value: unknown) =>
    (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;

/** DB 에서 읽은 값 → 본문. 모르는 칸은 무시하고 없는 칸은 비운다 */
export function fromStoredRiskBody(value: unknown): RiskBody {
    const stored = toRecord(value);
    const info = toRecord(stored.info);
    const toItems = (texts: unknown) => toArray(texts).map((text) => createRiskItem(toText(text)));
    return {
        info: mapInfo((key) => toItems(info[key])),
        images: toArray(stored.images).flatMap((item) => {
            const { src, width, height } = toRecord(item);
            const isImage = typeof src === "string" && /^data:image\/(png|jpeg);base64,/.test(src);
            return isImage && Number(width) > 0 && Number(height) > 0
                ? [{ id: createRiskId(), src, width: Number(width), height: Number(height) }]
                : [];
        }),
        steps: toArray(stored.steps).map((item) => {
            const step = toRecord(item);
            return {
                id: createRiskId(),
                title: toText(step.title),
                note: toText(step.note),
                hazards: toArray(step.hazards).map((hazardItem) => {
                    const hazard = toRecord(hazardItem);
                    return {
                        id: createRiskId(),
                        text: toText(hazard.text),
                        frequency: toText(hazard.frequency),
                        severity: toText(hazard.severity),
                        score: toText(hazard.score),
                        actions: toItems(hazard.actions),
                    };
                }),
            };
        }),
        caution: toText(stored.caution),
    };
}

// ---- 개략도 그림 ----

/** 개략도 칸의 너비가 7cm 남짓이라 이 정도면 인쇄해도 또렷하다 */
const MAX_DRAWING_SIDE = 1000;

const MAX_KEPT_JPEG_SIZE = 300 * 1024;

/**
 * 이미 작은 JPG 는 다시 압축하지 않는다. 화질이 떨어지고, 내려받은 엑셀을 다시 첨부할 때 같은 그림인지 알 수 없다.
 * 회전 정보(Exif)가 있으면 엑셀에서 누워 보이므로 다시 그린다.
 */
async function readSmallJpeg(file: Blob): Promise<string | null> {
    if (file.type !== "image/jpeg" || file.size > MAX_KEPT_JPEG_SIZE) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let start = 0; start < bytes.length; start += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
    }
    return binary.includes("Exif\0") ? null : `data:image/jpeg;base64,${btoa(binary)}`;
}

export async function createRiskImage(file: Blob): Promise<RiskImage> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DRAWING_SIDE / Math.max(bitmap.width, bitmap.height));
    const original = scale === 1 ? await readSmallJpeg(file) : null;
    if (original) {
        const { width, height } = bitmap;
        bitmap.close();
        return { id: createRiskId(), src: original, width, height };
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("이미지를 처리하지 못했습니다.");
    // JPG 에는 투명이 없다. 투명한 바탕은 종이 색으로 채운다
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return {
        id: createRiskId(),
        src: canvas.toDataURL("image/jpeg", 0.85),
        width: canvas.width,
        height: canvas.height,
    };
}
