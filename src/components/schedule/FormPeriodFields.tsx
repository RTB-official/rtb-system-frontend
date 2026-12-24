import FormDateField from "./FormDateField";

/** YYYY-MM-DD. 하루면 두 값이 같다 */
export type FormPeriod = { start: string; end: string };

// eslint-disable-next-line react-refresh/only-export-components
export function isValidPeriod({ start, end }: FormPeriod): boolean {
    return start !== "" && end !== "" && start <= end;
}

type FormPeriodFieldsProps = {
    /** 「출입」 「작업」 */
    label: string;
    period: FormPeriod;
    onChange: (period: FormPeriod) => void;
};

/** 시작일과 종료일 */
export default function FormPeriodFields({ label, period, onChange }: FormPeriodFieldsProps) {
    const { start, end } = period;
    return (
        <>
            <FormDateField
                label={`${label} 시작일`}
                value={start}
                onChange={(next) =>
                    // 하루 일정은 시작일을 바꾸면 종료일도 함께 옮긴다
                    onChange({ start: next, end: !end || end === start ? next : end })
                }
                error={start ? undefined : `${label} 시작일을 선택하세요.`}
            />
            <FormDateField
                label={`${label} 종료일`}
                value={end}
                onChange={(next) => onChange({ start, end: next })}
                error={
                    !end
                        ? `${label} 종료일을 선택하세요.`
                        : end < start
                          ? "종료일이 시작일보다 빠릅니다."
                          : undefined
                }
            />
        </>
    );
}
