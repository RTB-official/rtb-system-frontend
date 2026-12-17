/** 한글 초성 (유니코드 음절 분해용) */
const CHOSUNG = [
    "ㄱ",
    "ㄲ",
    "ㄴ",
    "ㄷ",
    "ㄸ",
    "ㄹ",
    "ㅁ",
    "ㅂ",
    "ㅃ",
    "ㅅ",
    "ㅆ",
    "ㅇ",
    "ㅈ",
    "ㅉ",
    "ㅊ",
    "ㅋ",
    "ㅌ",
    "ㅍ",
    "ㅎ",
] as const;

const CHOSUNG_SET = new Set<string>(CHOSUNG);

/** 문자열에서 초성만 추출. 예: "함마렌치" → "ㅎㅁㄹㅊ" */
export function extractChosung(value: string): string {
    let result = "";
    for (const char of value) {
        const code = char.charCodeAt(0);
        if (code >= 0xac00 && code <= 0xd7a3) {
            const cho = Math.floor((code - 0xac00) / (21 * 28));
            result += CHOSUNG[cho] ?? "";
            continue;
        }
        if (CHOSUNG_SET.has(char)) {
            result += char;
            continue;
        }
        // 영숫자 등은 초성열에 그대로 두어 혼합 검색에 사용
        if (/[0-9a-zA-Z]/.test(char)) {
            result += char.toLowerCase();
        }
    }
    return result;
}

/** 입력이 초성(자모)만으로 이루어졌는지 */
export function isChosungOnlyQuery(query: string): boolean {
    const trimmed = query.trim().replace(/\s+/g, "");
    if (!trimmed) return false;
    return [...trimmed].every((char) => CHOSUNG_SET.has(char));
}

/**
 * 초성 매칭: 검색어 초성이 대상 초성 안에 포함될 때만.
 * - "ㅎㅁ" → "해머"(ㅎㅁ), "함마렌치"(ㅎㅁㄹㅊ) 매칭
 * - "ㅎㅁㄹ" → "함마렌치" 매칭, "해머"(ㅎㅁ)는 검색어가 더 길어서 불일치
 */
export function matchesChosung(text: string, query: string): boolean {
    const q = query.trim().replace(/\s+/g, "");
    if (!q) return false;
    const queryCho = isChosungOnlyQuery(q) ? q : extractChosung(q);
    if (!queryCho) return false;
    const textCho = extractChosung(text);
    if (!textCho) return false;
    // 검색어가 대상보다 길면 절대 매칭하지 않음 (역포함 방지)
    if (queryCho.length > textCho.length) return false;
    return textCho.includes(queryCho);
}

/**
 * 검색 비교용 정규화: 대소문자·공백·하이픈·특수문자 차이를 무시.
 * 예: "hex_socket" / "hex-socket" / "Hex Socket" → "hexsocket"
 */
export function normalizeSearchText(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/^#+/, "")
        .replace(/[\s\-_./·,#+()[\]{}'"`~!@$%^&*+=|\\:;<>?]+/g, "");
}

/**
 * 일반 부분일치 + 초성 검색.
 * 초성 매칭은 초성만 입력했을 때만 적용 (예: "ㅎㅁ").
 * 일반 한글("라쳇")을 초성(ㄹㅊ)으로 풀어 "렌치"에 오탐하지 않음.
 * 공백·하이픈·특수문자·대소문자는 무시하고 비교한다.
 */
export function matchesKoreanSearch(text: string, query: string): boolean {
    const q = query.trim();
    if (!q) return true;
    const hay = text.trim();
    if (!hay) return false;

    if (hay.toLowerCase().includes(q.toLowerCase())) return true;

    const hayNorm = normalizeSearchText(hay);
    const qNorm = normalizeSearchText(q);
    if (qNorm && hayNorm.includes(qNorm)) return true;

    if (isChosungOnlyQuery(q)) {
        return matchesChosung(hay, q);
    }
    // 초성 쿼리에 공백이 섞인 경우도 허용 (예: "ㅎ ㅁ")
    const qCompact = q.replace(/\s+/g, "");
    if (isChosungOnlyQuery(qCompact)) {
        return matchesChosung(hay, qCompact);
    }
    return false;
}
