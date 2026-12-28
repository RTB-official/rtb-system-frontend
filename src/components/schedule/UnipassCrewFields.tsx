import type { ReactNode } from "react";
import {
    DEFAULT_CREW_ADDRESS,
    formatIdNumber,
    isValidIdNumber,
    type CrewInfo,
} from "../../lib/unipassCrew";
import Button from "../common/Button";
import Input from "../common/Input";
import Select from "../common/Select";

const KIND_OPTIONS = [
    { value: "1", label: "내국인" },
    { value: "2", label: "외국인" },
];

type UnipassCrewFieldsProps = {
    value: CrewInfo;
    /** 이름 칸. 양식에서는 목록에서 고르고, 관리 창에서는 적기만 한다 */
    nameField: ReactNode;
    onChange: (change: Partial<Omit<CrewInfo, "name">>) => void;
    showErrors: boolean;
    /** 좁은 칸에서는 한 줄에 하나씩 둔다 */
    stacked?: boolean;
};

/** 승선자 한 사람의 신고 정보 */
export default function UnipassCrewFields({
    value,
    nameField,
    onChange,
    showErrors,
    stacked = false,
}: UnipassCrewFieldsProps) {
    const { isForeigner, idNumber, address, addressDetail } = value;
    const idLabel = isForeigner ? "여권번호" : "생년월일";
    return (
        <div
            className={`grid grid-cols-1 items-start ${
                stacked ? "gap-4" : "gap-3 sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)]"
            }`}
        >
            {nameField}
            <Select
                label="승선구분"
                fullWidth
                value={isForeigner ? "2" : "1"}
                options={KIND_OPTIONS}
                onChange={(kind) => onChange({ isForeigner: kind === "2" })}
            />
            <Input
                label={idLabel}
                aria-label={idLabel}
                inputMode={isForeigner ? "text" : "numeric"}
                placeholder={isForeigner ? "M12345678" : "19900131"}
                autoComplete="off"
                spellCheck={false}
                value={idNumber}
                onChange={(next) => onChange({ idNumber: formatIdNumber(next, isForeigner) })}
                error={
                    showErrors && !isValidIdNumber(idNumber, isForeigner)
                        ? `${isForeigner ? "여권번호를" : "생년월일을"} ${idNumber ? "확인" : "입력"}하세요.`
                        : undefined
                }
            />
            <div
                className={`grid grid-cols-1 items-start ${
                    stacked ? "gap-4" : "gap-3 sm:col-span-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
                }`}
            >
                <div className="flex flex-col gap-2">
                    <Input
                        label="주소"
                        aria-label="주소"
                        autoComplete="off"
                        maxLength={200}
                        value={address}
                        onChange={(next) => onChange({ address: next })}
                        error={showErrors && !address.trim() ? "주소를 입력하세요." : undefined}
                    />
                    {address.trim() !== DEFAULT_CREW_ADDRESS ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="self-start"
                            onClick={() =>
                                onChange({ address: DEFAULT_CREW_ADDRESS, addressDetail: "" })
                            }
                        >
                            {DEFAULT_CREW_ADDRESS} 넣기
                        </Button>
                    ) : null}
                </div>
                <Input
                    label="상세주소"
                    aria-label="상세주소"
                    autoComplete="off"
                    maxLength={200}
                    value={addressDetail}
                    onChange={(next) => onChange({ addressDetail: next })}
                />
            </div>
        </div>
    );
}
