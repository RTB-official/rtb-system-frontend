export interface YearOption {
    value: string;
    label: string;
}

/** 시작 연도부터 올해까지. 해가 바뀌면 새 연도가 저절로 들어간다 */
function yearsFrom(startYear: number): number[] {
    const count = Math.max(1, new Date().getFullYear() - startYear + 1);
    return Array.from({ length: count }, (_, i) => startYear + i);
}

/** 값이 「2026년」인 목록 */
export function yearLabelOptions(startYear: number): YearOption[] {
    return yearsFrom(startYear).map((y) => ({ value: `${y}년`, label: `${y}년` }));
}

/** 보고서 · TBM · 인보이스 목록용. 맨 위에 「년도 전체」가 있다 */
export function yearFilterOptions(): YearOption[] {
    return [{ value: "년도 전체", label: "년도 전체" }, ...yearLabelOptions(2025)];
}

/** 값이 숫자 「2026」인 목록. 최근 연도가 위로 온다 (휴가) */
export function yearNumberOptions(startYear: number): YearOption[] {
    return yearsFrom(startYear)
        .reverse()
        .map((y) => ({ value: String(y), label: `${y}년` }));
}
