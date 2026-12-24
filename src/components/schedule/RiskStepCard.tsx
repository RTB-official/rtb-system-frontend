import { useState, type ReactNode } from "react";
import {
    createRiskHazard,
    getHazardNumber,
    getRiskScore,
    type RiskHazard,
    type RiskStep,
} from "../../lib/riskBody";
import { IconChevronRight } from "../icons/Icons";
import {
    GrowingTextarea,
    RiskAddButton,
    RiskDeleteButton,
    RiskItemList,
    RiskNumberField,
} from "./RiskBodyFields";
import SortableList from "./SortableList";

type RiskStepCardProps = {
    step: RiskStep;
    index: number;
    handle: ReactNode;
    open: boolean;
    onToggle: () => void;
    onChange: (step: RiskStep) => void;
    onDelete: () => void;
};

/** 작업 수순 하나와 거기에 딸린 유해위험요인 · 안전/보건 작업 · 비고 */
export default function RiskStepCard({
    step,
    index,
    handle,
    open,
    onToggle,
    onChange,
    onDelete,
}: RiskStepCardProps) {
    const [focusedId, setFocusedId] = useState<string | null>(null);
    const number = index + 1;
    const changeHazard = (hazard: RiskHazard) =>
        onChange({
            ...step,
            hazards: step.hazards.map((other) => (other.id === hazard.id ? hazard : other)),
        });

    return (
        <div className="rounded-xl border border-gray-200 bg-white">
            <div className="flex items-start gap-1 p-2">
                {handle}
                <span className="min-w-6 shrink-0 pt-2 text-center text-sm font-semibold tabular-nums text-gray-700">
                    {number}.
                </span>
                <GrowingTextarea
                    label={`작업 수순 ${number}`}
                    placeholder="작업 수순"
                    value={step.title}
                    onChange={(title) => onChange({ ...step, title })}
                    className="font-medium"
                />
                <button
                    type="button"
                    aria-expanded={open}
                    aria-label={`작업 수순 ${number} ${open ? "접기" : "펼치기"}`}
                    onClick={onToggle}
                    className="flex h-9 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-xs text-gray-500 outline-none hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                    <span className="hidden sm:inline">위험요인 {step.hazards.length}</span>
                    <IconChevronRight
                        className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`}
                    />
                </button>
                <RiskDeleteButton label={`작업 수순 ${number}`} onClick={onDelete} />
            </div>

            {open ? (
                <div className="flex flex-col gap-3 border-t border-gray-100 p-2 sm:p-3">
                    <SortableList
                        items={step.hazards}
                        label="유해위험요인"
                        onReorder={(hazards) => onChange({ ...step, hazards })}
                        className="flex flex-col gap-2"
                    >
                        {(hazard, hazardIndex, hazardHandle) => {
                            const hazardNumber = getHazardNumber(index, hazardIndex, hazard.text);
                            const changeRisk = (risk: { frequency?: string; severity?: string }) => {
                                const next = { ...hazard, ...risk };
                                changeHazard({
                                    ...next,
                                    score: getRiskScore(next.frequency, next.severity) ?? next.score,
                                });
                            };
                            return (
                                <div className="grid gap-x-4 gap-y-2 rounded-lg bg-gray-50 p-2 lg:grid-cols-2">
                                    <div className="flex min-w-0 flex-col gap-2">
                                        <div className="flex items-start gap-1">
                                            {hazardHandle}
                                            <span className="min-w-7 shrink-0 pt-2 text-sm tabular-nums text-gray-500">
                                                {hazardNumber}
                                            </span>
                                            <GrowingTextarea
                                                label={`유해위험요인 ${hazardNumber || hazardIndex + 1}`}
                                                placeholder="유해위험요인"
                                                value={hazard.text}
                                                focused={hazard.id === focusedId}
                                                onFocused={() => setFocusedId(null)}
                                                onChange={(text) => changeHazard({ ...hazard, text })}
                                            />
                                            <RiskDeleteButton
                                                label={`유해위험요인 ${hazardNumber || hazardIndex + 1}`}
                                                onClick={() =>
                                                    onChange({
                                                        ...step,
                                                        hazards: step.hazards.filter(
                                                            (other) => other.id !== hazard.id
                                                        ),
                                                    })
                                                }
                                            />
                                        </div>
                                        <div className="flex flex-wrap gap-2 pl-6 sm:gap-3 sm:pl-16">
                                            <RiskNumberField
                                                label="빈도"
                                                value={hazard.frequency}
                                                onChange={(frequency) => changeRisk({ frequency })}
                                            />
                                            <RiskNumberField
                                                label="강도"
                                                value={hazard.severity}
                                                onChange={(severity) => changeRisk({ severity })}
                                            />
                                            <RiskNumberField
                                                label="평점"
                                                value={hazard.score}
                                                onChange={(score) => changeHazard({ ...hazard, score })}
                                            />
                                        </div>
                                    </div>
                                    <RiskItemList
                                        label="안전/보건 작업"
                                        addLabel="안전/보건 작업 추가"
                                        items={hazard.actions}
                                        numberOf={(_item, actionIndex) =>
                                            hazardNumber && `${hazardNumber}.${actionIndex + 1}`
                                        }
                                        onChange={(actions) => changeHazard({ ...hazard, actions })}
                                    />
                                </div>
                            );
                        }}
                    </SortableList>
                    <RiskAddButton
                        onClick={() => {
                            const hazard = createRiskHazard();
                            setFocusedId(hazard.id);
                            onChange({ ...step, hazards: [...step.hazards, hazard] });
                        }}
                    >
                        유해위험요인 추가
                    </RiskAddButton>
                    <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium text-gray-700">비고</span>
                        <GrowingTextarea
                            label={`작업 수순 ${number} 비고`}
                            value={step.note}
                            onChange={(note) => onChange({ ...step, note })}
                        />
                    </div>
                </div>
            ) : null}
        </div>
    );
}
