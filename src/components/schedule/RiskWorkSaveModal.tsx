import { useState } from "react";
import { RISK_INFO_FIELDS, compactRiskBody, type RiskBody } from "../../lib/riskBody";
import Button from "../common/Button";
import Input from "../common/Input";
import BaseModal from "../ui/BaseModal";

type RiskWorkSaveModalProps = {
    body: RiskBody;
    saving: boolean;
    onSave: (name: string, work: RiskBody) => void;
    onClose: () => void;
};

/** 본문에서 고른 내용을 다음에 불러올 작업으로 저장한다 */
export default function RiskWorkSaveModal({ body, saving, onSave, onClose }: RiskWorkSaveModalProps) {
    const { info, steps } = compactRiskBody(body);
    const [name, setName] = useState(() => steps[0]?.title.trim() ?? "");
    const [excluded, setExcluded] = useState<string[]>([]);
    const groups = [
        {
            label: "작업 수순",
            items: steps.map(({ id, title }) => ({ id, text: title.trim() || "제목 없음" })),
        },
        ...RISK_INFO_FIELDS.map(({ key, label }) => ({ label, items: info[key] })),
    ].filter(({ items }) => items.length > 0);
    const isIncluded = ({ id }: { id: string }) => !excluded.includes(id);
    const isEmpty = !groups.some(({ items }) => items.some(isIncluded));

    const save = () => {
        const work: RiskBody = {
            info: { ...info },
            // 그림과 주의 포인트는 「양식 저장」에만 담는다
            images: [],
            caution: "",
            steps: steps.filter(isIncluded),
        };
        for (const { key } of RISK_INFO_FIELDS) work.info[key] = info[key].filter(isIncluded);
        onSave(name, work);
    };

    return (
        <BaseModal
            isOpen
            onClose={onClose}
            title="작업으로 저장"
            footer={
                <Button
                    type="button"
                    size="lg"
                    fullWidth
                    loading={saving}
                    disabled={saving || !name.trim() || isEmpty}
                    onClick={save}
                >
                    작업 저장
                </Button>
            }
        >
            <div className="flex flex-col gap-5">
                <Input
                    label="작업 이름"
                    value={name}
                    maxLength={200}
                    autoComplete="off"
                    onChange={setName}
                />
                {groups.map(({ label, items }) => (
                    <fieldset key={label} className="flex flex-col gap-1">
                        <legend className="mb-1 text-sm font-medium text-gray-700">{label}</legend>
                        {items.map((item) => (
                            <label
                                key={item.id}
                                className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-gray-900"
                            >
                                <input
                                    type="checkbox"
                                    checked={isIncluded(item)}
                                    onChange={() =>
                                        setExcluded((current) =>
                                            isIncluded(item)
                                                ? [...current, item.id]
                                                : current.filter((id) => id !== item.id)
                                        )
                                    }
                                    className="h-4 w-4 shrink-0 accent-blue-600"
                                />
                                {item.text}
                            </label>
                        ))}
                    </fieldset>
                ))}
            </div>
        </BaseModal>
    );
}
