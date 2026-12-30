// 위험성평가 불러오기 목록의 검색. 이름과 저장된 글 전체에서 찾는다
import { normalize, RISK_INFO_FIELDS, type RiskBody } from "./riskBody";

/** 저장된 글 한 줄. key 는 띄어쓰기 · 문장부호를 뺀 비교용 값 */
export type RiskSearchText = { label: string; text: string; key: string };
export type RiskSearchHit<T> = {
    entry: T;
    /** 이름에 없는 낱말이 들어 있는 글 전부. 낱말마다 하나씩을 앞에 둔다. 이름만으로 찾았으면 비어 있다 */
    matches: RiskSearchText[];
};

/** 본문의 글을 화면에 보이는 순서대로 모은다. 같은 칸의 같은 글은 한 번만 */
export function getRiskSearchTexts({ info, steps, caution }: RiskBody): RiskSearchText[] {
    const texts = new Map<string, RiskSearchText>();
    const add = (label: string, text: string) => {
        const key = normalize(text);
        const id = `${label}\n${key}`;
        if (key && !texts.has(id)) texts.set(id, { label, text: text.trim(), key });
    };
    for (const { key, label } of RISK_INFO_FIELDS) {
        for (const { text } of info[key]) add(label, text);
    }
    for (const step of steps) {
        add("작업 수순", step.title);
        for (const hazard of step.hazards) {
            add("유해위험요인", hazard.text);
            for (const { text } of hazard.actions) add("안전/보건 작업", text);
        }
        add("비고", step.note);
    }
    add("주의 포인트", caution);
    return [...texts.values()];
}

/**
 * 띄어 쓴 낱말이 모두 들어 있는 항목만. 낱말마다 다른 칸에 있어도 된다.
 * 이름에서 찾은 항목을 앞에 두고, 그 안에서는 원래 순서를 지킨다.
 */
export function searchRiskLibrary<T extends { name: string; texts: RiskSearchText[] }>(
    entries: T[],
    search: string
): RiskSearchHit<T>[] {
    const words = [...new Set(search.split(/\s+/).map(normalize).filter(Boolean))];
    const hits = entries.flatMap((entry) => {
        const name = normalize(entry.name);
        const found = words
            .filter((word) => !name.includes(word))
            .map((word) => entry.texts.filter(({ key }) => key.includes(word)));
        if (found.some((texts) => texts.length === 0)) return [];
        const matches = new Set([...found.map(([first]) => first), ...found.flat()]);
        return [{ entry, matches: [...matches] }];
    });
    return [
        ...hits.filter(({ matches }) => matches.length === 0),
        ...hits.filter(({ matches }) => matches.length > 0),
    ];
}
