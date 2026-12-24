import { useMemo, useState } from "react";
import { insertRiskWorks, type SavedRiskWork } from "../../lib/riskAssessmentApi";
import type { ImportedRiskSheet } from "../../lib/riskAssessmentImport";
import {
    createRiskImage,
    fromStoredRiskBody,
    getRiskStepKey,
    isClosingStep,
    toStoredRiskBody,
    type RiskBody,
    type RiskStep,
} from "../../lib/riskBody";
import Button from "../common/Button";
import Input from "../common/Input";
import Select from "../common/Select";
import BaseModal from "../ui/BaseModal";
import { useToast } from "../ui/ToastProvider";

type RiskImportModalProps = {
    sheets: ImportedRiskSheet[];
    /** 저장된 작업 전체. 내용이 같은 수순은 새로 저장하지 않고 이것을 쓴다 */
    works: SavedRiskWork[];
    onImport: (body: RiskBody) => void;
    onClose: () => void;
};

type ImportStep = {
    step: RiskStep;
    /** 내용이 같은 저장된 작업의 이름 */
    savedName: string | null;
    /** 작업 목록에 새로 저장할 수 있는지 */
    isNew: boolean;
    /** 새로 저장할 때의 이름 */
    name: string;
};

/** 엑셀의 수순을 저장된 작업과 견준다 */
function matchSteps(body: RiskBody, works: SavedRiskWork[]): ImportStep[] {
    const saved = new Map<string, { name: string; step: RiskStep }>();
    for (const { name, body: work } of works) {
        for (const step of work.steps) {
            const key = getRiskStepKey(step);
            if (!saved.has(key)) saved.set(key, { name, step });
        }
    }
    const names = new Set(works.map(({ name }) => name));
    const seen = new Set<string>();
    return body.steps.map((step) => {
        const key = getRiskStepKey(step);
        const same = saved.get(key);
        const isRepeated = seen.has(key);
        seen.add(key);
        // 마무리 수순은 여러 작업에 함께 들어 있어 어느 작업의 것이라고 할 수 없다
        const isClosing = isClosingStep(step);
        const isNew = !same && !isClosing && !isRepeated;
        const title = step.title.trim().slice(0, 190) || "제목 없음";
        let name = title;
        if (isNew) {
            for (let count = 2; names.has(name); count += 1) name = `${title} (${count})`;
            names.add(name);
        }
        return {
            step: same?.step ?? step,
            savedName: same && !isClosing ? same.name : null,
            isNew,
            name,
        };
    });
}

/** 엑셀에서 읽은 수순을 보여 주고, 새 작업만 저장한 뒤 본문에 넣는다 */
export default function RiskImportModal({ sheets, works, onImport, onClose }: RiskImportModalProps) {
    const { showError, showSuccess } = useToast();
    const [sheetIndex, setSheetIndex] = useState(0);
    const [skipped, setSkipped] = useState<string[]>([]);
    const [names, setNames] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);
    const sheet = sheets[sheetIndex];
    const body = useMemo(() => fromStoredRiskBody(sheet.body), [sheet]);
    const steps = useMemo(() => matchSteps(body, works), [body, works]);

    const getName = ({ step, name }: ImportStep) => names[step.id] ?? name;
    const toSave = steps.filter(({ step, isNew }) => isNew && !skipped.includes(step.id));
    const usedNames = [
        ...works.map(({ name }) => name),
        ...toSave.map((item) => getName(item).trim()),
    ];
    const getNameError = (item: ImportStep) => {
        const name = getName(item).trim();
        if (!name) return "작업 이름을 입력하세요.";
        return usedNames.filter((other) => other === name).length > 1
            ? "같은 이름의 작업이 있습니다."
            : undefined;
    };

    const submit = async () => {
        setSaving(true);
        try {
            const results = await Promise.allSettled(sheet.pictures.map(createRiskImage));
            const images = results.flatMap((result) =>
                result.status === "fulfilled" ? [result.value] : []
            );
            if (toSave.length > 0) {
                const closing = steps.map(({ step }) => step).filter(isClosingStep);
                await insertRiskWorks(
                    toSave.map((item) => ({
                        name: getName(item),
                        content: toStoredRiskBody({
                            info: body.info,
                            // 그림과 주의 포인트는 「양식 저장」에만 담는다
                            images: [],
                            caution: "",
                            steps: [item.step, ...closing],
                        }),
                    }))
                );
            }
            onImport({ ...body, images, steps: steps.map(({ step }) => step) });
            showSuccess(
                toSave.length > 0
                    ? `작업 ${toSave.length}개를 저장하고 본문에 넣었습니다.`
                    : "본문에 넣었습니다."
            );
            if (images.length < sheet.pictures.length) {
                showError("개략도 이미지 일부를 읽지 못했습니다.");
            }
            onClose();
        } catch (err) {
            showError(err instanceof Error ? err.message : "본문에 넣지 못했습니다.");
            setSaving(false);
        }
    };

    return (
        <BaseModal
            isOpen
            onClose={onClose}
            title="엑셀 내용"
            maxWidth="max-w-[560px]"
            footer={
                <Button
                    type="button"
                    size="lg"
                    fullWidth
                    loading={saving}
                    disabled={saving || toSave.some((item) => getNameError(item))}
                    onClick={() => void submit()}
                >
                    {toSave.length > 0
                        ? `새 작업 ${toSave.length}개 저장하고 본문에 넣기`
                        : "본문에 넣기"}
                </Button>
            }
        >
            <div className="flex flex-col gap-3">
                {sheets.length > 1 ? (
                    <Select
                        label="시트"
                        fullWidth
                        value={String(sheetIndex)}
                        options={sheets.map(({ name }, index) => ({
                            value: String(index),
                            label: name,
                        }))}
                        onChange={(value) => setSheetIndex(Number(value))}
                    />
                ) : (
                    <p className="break-words text-sm font-medium text-gray-900">{sheet.name}</p>
                )}
                <ul className="flex flex-col gap-2">
                    {steps.map((item, index) => {
                        const { step, savedName, isNew } = item;
                        const isSaved = isNew && !skipped.includes(step.id);
                        return (
                            <li
                                key={step.id}
                                className="flex flex-col gap-2 rounded-lg border border-gray-200 px-3 py-2.5 text-sm"
                            >
                                <div className="flex items-start gap-3">
                                    <span className="min-w-0 flex-1 break-words text-gray-900">
                                        {index + 1}. {step.title || "제목 없음"}
                                    </span>
                                    {savedName !== null ? (
                                        <span className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                                            저장된 작업
                                        </span>
                                    ) : isNew ? (
                                        <span className="shrink-0 rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                                            새 작업
                                        </span>
                                    ) : null}
                                </div>
                                {savedName !== null ? (
                                    <p className="break-words text-xs text-gray-500">
                                        {savedName} 사용
                                    </p>
                                ) : null}
                                {isNew ? (
                                    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-gray-700">
                                        <input
                                            type="checkbox"
                                            checked={isSaved}
                                            disabled={saving}
                                            onChange={() =>
                                                setSkipped((current) =>
                                                    current.includes(step.id)
                                                        ? current.filter((id) => id !== step.id)
                                                        : [...current, step.id]
                                                )
                                            }
                                            className="h-4 w-4 shrink-0 accent-blue-600"
                                        />
                                        작업 목록에 저장
                                    </label>
                                ) : null}
                                {isSaved ? (
                                    <Input
                                        value={getName(item)}
                                        maxLength={200}
                                        autoComplete="off"
                                        aria-label={`${index + 1}번 작업 이름`}
                                        error={getNameError(item)}
                                        onChange={(name) =>
                                            setNames((current) => ({ ...current, [step.id]: name }))
                                        }
                                    />
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            </div>
        </BaseModal>
    );
}
