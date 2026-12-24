import { useState } from "react";
import { useRiskBodySave } from "../../hooks/useRiskBodySave";
import {
    RISK_INFO_FIELDS,
    createRiskStep,
    isRiskBodyEmpty,
    mergeRiskImport,
    mergeRiskWork,
    type RiskBody,
} from "../../lib/riskBody";
import Button from "../common/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import SectionCard from "../ui/SectionCard";
import { GrowingTextarea, RiskAddButton, RiskItemList } from "./RiskBodyFields";
import RiskDrawingField from "./RiskDrawingField";
import RiskImportButton from "./RiskImportButton";
import RiskLoadModal from "./RiskLoadModal";
import RiskStepCard from "./RiskStepCard";
import RiskWorkSaveModal from "./RiskWorkSaveModal";
import SortableList from "./SortableList";

type RiskBodyEditorProps = {
    body: RiskBody;
    /** 저장할 양식의 이름 */
    workName: string;
    onChange: (change: (body: RiskBody) => RiskBody) => void;
};

/** 위험성평가 본문: 불러오기 · 저장 · 직접 고치기 */
export default function RiskBodyEditor({ body, workName, onChange }: RiskBodyEditorProps) {
    const [dialog, setDialog] = useState<"load" | "saveWork" | null>(null);
    const [openSteps, setOpenSteps] = useState<string[]>([]);
    const { saving, conflict, save, overwrite, cancelOverwrite } = useRiskBodySave();
    const isEmpty = isRiskBodyEmpty(body);

    return (
        <SectionCard title="본문">
            <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => setDialog("load")}>
                    불러오기
                </Button>
                <RiskImportButton
                    onImport={(imported) =>
                        onChange((current) => mergeRiskImport(current, imported))
                    }
                />
                <Button
                    type="button"
                    variant="outline"
                    loading={saving && dialog === null && !conflict}
                    disabled={saving || isEmpty || !workName.trim()}
                    onClick={() => void save({ kind: "snapshot", name: workName, body })}
                >
                    양식 저장
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    disabled={saving || isEmpty}
                    onClick={() => setDialog("saveWork")}
                >
                    작업으로 저장
                </Button>
            </div>

            <div className="flex flex-col gap-2">
                <span className="text-sm font-medium text-gray-700">작업 수순</span>
                <SortableList
                    items={body.steps}
                    label="작업 수순"
                    onReorder={(steps) => onChange((current) => ({ ...current, steps }))}
                    className="flex flex-col gap-2"
                >
                    {(step, index, handle) => (
                        <RiskStepCard
                            step={step}
                            index={index}
                            handle={handle}
                            open={openSteps.includes(step.id)}
                            onToggle={() =>
                                setOpenSteps((current) =>
                                    current.includes(step.id)
                                        ? current.filter((id) => id !== step.id)
                                        : [...current, step.id]
                                )
                            }
                            onChange={(next) =>
                                onChange((current) => ({
                                    ...current,
                                    steps: current.steps.map((other) =>
                                        other.id === next.id ? next : other
                                    ),
                                }))
                            }
                            onDelete={() =>
                                onChange((current) => ({
                                    ...current,
                                    steps: current.steps.filter((other) => other.id !== step.id),
                                }))
                            }
                        />
                    )}
                </SortableList>
                <RiskAddButton
                    onClick={() => {
                        const step = createRiskStep();
                        setOpenSteps((current) => [...current, step.id]);
                        onChange((current) => ({ ...current, steps: [...current.steps, step] }));
                    }}
                >
                    작업 수순 추가
                </RiskAddButton>
            </div>

            <div className="grid items-start gap-x-6 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
                {RISK_INFO_FIELDS.map(({ key, label }) => (
                    <div key={key} className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-sm font-medium text-gray-700">{label}</span>
                        <RiskItemList
                            label={label}
                            addLabel="추가"
                            items={body.info[key]}
                            onChange={(items) =>
                                onChange((current) => ({
                                    ...current,
                                    info: { ...current.info, [key]: items },
                                }))
                            }
                        />
                    </div>
                ))}
                <RiskDrawingField
                    images={body.images}
                    onChange={(change) =>
                        onChange((current) => ({ ...current, images: change(current.images) }))
                    }
                />
            </div>

            <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-gray-700">주의 포인트</span>
                <GrowingTextarea
                    label="주의 포인트"
                    value={body.caution}
                    onChange={(caution) => onChange((current) => ({ ...current, caution }))}
                />
            </div>

            {dialog === "load" ? (
                <RiskLoadModal
                    hasBody={!isEmpty}
                    onAddWorks={(works) =>
                        onChange((current) => works.reduce(mergeRiskWork, current))
                    }
                    onReplace={(next) => onChange(() => next)}
                    onClose={() => setDialog(null)}
                />
            ) : null}
            {dialog === "saveWork" && !conflict ? (
                <RiskWorkSaveModal
                    body={body}
                    saving={saving}
                    onClose={() => setDialog(null)}
                    onSave={(name, work) =>
                        void save({ kind: "work", name, body: work }).then((saved) => {
                            if (saved) setDialog(null);
                        })
                    }
                />
            ) : null}
            {conflict ? (
                <ConfirmDialog
                    isOpen
                    title={conflict.kind === "work" ? "작업 덮어쓰기" : "양식 덮어쓰기"}
                    message={`${conflict.name.trim()}\n\n같은 이름으로 저장된 내용이 있습니다. 지금 내용으로 바꾸시겠습니까?`}
                    confirmText="덮어쓰기"
                    isLoading={saving}
                    onClose={cancelOverwrite}
                    onConfirm={() =>
                        void overwrite().then((saved) => {
                            if (saved) setDialog(null);
                        })
                    }
                />
            ) : null}
        </SectionCard>
    );
}
