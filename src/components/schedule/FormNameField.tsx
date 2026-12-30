import type { FormStaff } from "../../hooks/useFormStaff";
import Button from "../common/Button";
import FormCombobox from "./FormCombobox";

type FormNameFieldProps = {
    /** 「책임자」 「작성자」 */
    label: string;
    value: string;
    onChange: (name: string) => void;
    /** 고를 수 있는 이름의 부서 */
    department: "공사팀" | "공무팀";
    staff: FormStaff;
};

/** 양식에 적는 사람. 직접 적거나 직원 목록에서 고른다. */
export default function FormNameField({
    label,
    value,
    onChange,
    department,
    staff,
}: FormNameFieldProps) {
    return (
        <div className="flex flex-col gap-2">
            <FormCombobox
                label={label}
                value={value}
                onChange={onChange}
                options={staff.namesOf(department).map((name) => ({ key: name, name }))}
                error={value.trim() ? undefined : `${label}를 입력하세요.`}
            />
            {staff.failed ? (
                <div className="flex items-center gap-2 text-sm text-red-500">
                    직원 명단을 불러오지 못했습니다.
                    <Button type="button" variant="outline" size="sm" onClick={() => void staff.reload()}>
                        다시 시도
                    </Button>
                </div>
            ) : null}
        </div>
    );
}
