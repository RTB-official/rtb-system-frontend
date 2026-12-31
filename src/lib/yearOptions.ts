export interface YearOption {
    value: string;
    label: string;
}

/** 시작 연도부터 올해(+ yearsAhead)까지. 해가 바뀌면 새 연도가 저절로 들어가고 지난 연도는 남는다 */
function yearsFrom(startYear: number, yearsAhead = 0): number[] {
    const count = Math.max(1, new Date().getFullYear() + yearsAhead - startYear + 1);
    return Array.from({ length: count }, (_, i) => startYear + i);
}

/** 값이 「2026년」인 목록 */
export function yearLabelOptions(startYear: number, yearsAhead = 0): YearOption[] {
    return yearsFrom(startYear, yearsAhead).map((y) => ({ value: `${y}년`, label: `${y}년` }));
}

/** 개인 지출 · 법인카드용. 다음 두 해까지 미리 보인다 */
export function expenseYearOptions(): YearOption[] {
    return yearLabelOptions(2024, 2);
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
