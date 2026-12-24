import { useId, useMemo, useState } from "react";
import type { LeaderSignature } from "../../hooks/useFormSignature";
import type { FormStaff } from "../../hooks/useFormStaff";
import { useRiskSigners } from "../../hooks/useRiskSigners";
import type { FormSignature } from "../../lib/formSignature";
import { buildRiskAssessmentXlsx, riskAssessmentFileName } from "../../lib/hyundaiRiskAssessmentXlsx";
import {
    RISK_CEO_SIGNATURE_CELL,
    RISK_WORKER_CELLS,
    RISK_WORKER_COUNT,
    RISK_WRITER_SIGNATURE_CELL,
    getPrintedFontSize,
    getRiskHeadTexts,
    layoutRiskBody,
} from "../../lib/hyundaiRiskSheet";
import { createEmptyRiskBody } from "../../lib/riskBody";
import Input from "../common/Input";
import SectionCard from "../ui/SectionCard";
import FormDateField from "./FormDateField";
import FormDownloadButton from "./FormDownloadButton";
import FormNameField from "./FormNameField";
import FormPeriodFields, { isValidPeriod } from "./FormPeriodFields";
import RiskAssessmentPreview, { type RiskPreviewTarget } from "./RiskAssessmentPreview";
import RiskBodyEditor from "./RiskBodyEditor";
import RiskSignerModal from "./RiskSignerModal";
import {
    countScheduleTeam,
    getScheduleTeamNames,
    getScheduleWorkName,
    parseEmdFactory,
    parseSchedulePeriod,
    type ScheduleFormRow,
} from "./scheduleFormHandoff";

const UNKNOWN_FACTORY = "Work location 입력 필요";
/** 인쇄했을 때 이보다 작은 글자는 읽기 어렵다 (pt) */
const MIN_PRINTED_FONT_SIZE = 5;

type HyundaiRiskAssessmentFormProps = {
    row: ScheduleFormRow | null;
    staff: FormStaff;
    leaderSignature: LeaderSignature;
    /** 작성일 YYYY-MM-DD */
    date: string;
    onDateChange: (date: string) => void;
};

/** 누른 칸: 작업자 번호 또는 결재 칸 */
type EditingTarget = number | "writer" | "ceo";

export default function HyundaiRiskAssessmentForm({
    row,
    staff,
    leaderSignature,
    date,
    onDateChange,
}: HyundaiRiskAssessmentFormProps) {
    const placeId = useId();
    const defaultWork = getScheduleWorkName(row);
    const [place, setPlace] = useState(() =>
        [parseEmdFactory(row?.workLocation ?? "") ?? UNKNOWN_FACTORY, row?.shipName.trim()]
            .filter(Boolean)
            .join("\n")
    );
    const [workName, setWorkName] = useState(defaultWork);
    const [people, setPeople] = useState(() => String(countScheduleTeam(row?.teamMember ?? "") || ""));
    const [period, setPeriod] = useState(
        () => parseSchedulePeriod(row?.period ?? "") ?? { start: "", end: "" }
    );
    const { workers, writer, ceo, loading } = useRiskSigners(row, staff, leaderSignature);
    const [editing, setEditing] = useState<EditingTarget | null>(null);
    const [body, setBody] = useState(createEmptyRiskBody);

    const writerName = writer.name.trim();
    const workerNames = workers.map((worker) => worker.name);
    const workerKey = workerNames.join("\n");
    const headTexts = useMemo(
        () =>
            getRiskHeadTexts({
                place,
                workName,
                date,
                writer: writerName,
                workerNames: workerKey.split("\n"),
            }),
        [place, workName, date, writerName, workerKey]
    );
    const layout = useMemo(
        () => layoutRiskBody({ body, startDate: period.start, endDate: period.end, people }),
        [body, period, people]
    );
    const printedFontSize = getPrintedFontSize(layout.bodyRows);
    const signatures = [
        ...workers.map((worker, index) => ({
            range: RISK_WORKER_CELLS[index].signature,
            signature: worker.signature,
        })),
        { range: RISK_WRITER_SIGNATURE_CELL, signature: writer.signature },
        { range: RISK_CEO_SIGNATURE_CELL, signature: ceo.signature },
    ].filter((item): item is { range: string; signature: FormSignature } => item.signature !== null);

    const targets: RiskPreviewTarget[] = [
        ...workers.flatMap((worker, index): RiskPreviewTarget[] => {
            const name = worker.name.trim();
            const onClick = () => setEditing(index);
            return [
                {
                    key: `name-${index}`,
                    range: RISK_WORKER_CELLS[index].name,
                    label: name ? `작업자 ${index + 1} ${name}` : `작업자 ${index + 1} 선택`,
                    empty: !name,
                    onClick,
                },
                {
                    key: `signature-${index}`,
                    range: RISK_WORKER_CELLS[index].signature,
                    label: name ? `${name} 서명` : `작업자 ${index + 1} 서명`,
                    empty: name !== "" && !worker.signature,
                    onClick,
                },
            ];
        }),
        {
            key: "writer",
            range: RISK_WRITER_SIGNATURE_CELL,
            label: "작성자 서명",
            empty: !writer.signature,
            onClick: () => setEditing("writer"),
        },
        {
            key: "ceo",
            range: RISK_CEO_SIGNATURE_CELL,
            label: "대표이사 서명",
            empty: !ceo.signature,
            onClick: () => setEditing("ceo"),
        },
    ];

    const signatureFailed = [...workers, writer, ceo].filter(
        (signer) => signer.registered.status === "error" && !signer.signature
    );
    const overflow = getScheduleTeamNames(row?.teamMember ?? "").slice(RISK_WORKER_COUNT);
    const incomplete =
        !place.trim() ||
        !workName.trim() ||
        !Number(people) ||
        !isValidPeriod(period) ||
        !date ||
        !writerName;

    return (
        <div className="flex flex-col gap-4">
            {/* 이름 목록이 카드 밖으로 펼쳐진다 */}
            <SectionCard title="비일상작업 위험성평가" className="!overflow-visible">
                <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="flex flex-col gap-2">
                        <label htmlFor={placeId} className="text-sm font-medium text-gray-700">
                            작업 장소
                        </label>
                        <textarea
                            id={placeId}
                            rows={2}
                            value={place}
                            spellCheck={false}
                            onChange={(event) => setPlace(event.target.value)}
                            className={`w-full resize-y rounded-xl border bg-white px-4 py-3 text-base text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                                place.trim() && !place.includes(UNKNOWN_FACTORY)
                                    ? "border-gray-200"
                                    : "border-red-300"
                            }`}
                        />
                        {!place.trim() ? (
                            <p className="text-sm text-red-500">작업 장소를 입력하세요.</p>
                        ) : null}
                    </div>
                    <Input
                        label="작업명"
                        value={workName}
                        onChange={setWorkName}
                        className="xl:col-span-2"
                        error={workName.trim() ? undefined : "작업명을 입력하세요."}
                    />
                    <Input
                        label="작업 인원"
                        inputMode="numeric"
                        value={people}
                        onChange={(value) => setPeople(value.replace(/\D/g, "").slice(0, 3))}
                        icon={<span className="text-gray-500">명</span>}
                        error={Number(people) ? undefined : "작업 인원을 입력하세요."}
                    />
                    <FormPeriodFields label="작업" period={period} onChange={setPeriod} />
                    <FormNameField
                        label="작성자"
                        value={writer.name}
                        onChange={writer.setName}
                        department="공무팀"
                        staff={staff}
                    />
                    <FormDateField label="작성일" value={date} onChange={onDateChange} />
                </div>
                {overflow.length > 0 ? (
                    <p className="text-sm text-red-500">
                        서명 칸이 {RISK_WORKER_COUNT}명까지라 {overflow.join(", ")}은(는) 빠졌습니다.
                    </p>
                ) : null}
                {signatureFailed.length > 0 ? (
                    <p className="text-sm text-red-500">
                        서명을 불러오지 못했습니다: {signatureFailed.map(({ name }) => name).join(", ")}
                    </p>
                ) : null}
            </SectionCard>
            <RiskBodyEditor body={body} workName={workName} onChange={setBody} />
            <FormDownloadButton
                title="위험성평가"
                label={loading ? "서명 불러오는 중" : "엑셀 내려받기"}
                fileName={riskAssessmentFileName(defaultWork || workName)}
                build={() => buildRiskAssessmentXlsx({ headTexts, layout, signatures })}
                disabled={incomplete || loading}
            />
            {printedFontSize < MIN_PRINTED_FONT_SIZE ? (
                <p className="text-sm text-red-500">
                    본문이 길어 A4 한 장에 인쇄하면 글자 크기가 {printedFontSize.toFixed(1)}pt로 작아집니다.
                </p>
            ) : null}
            <RiskAssessmentPreview
                headTexts={headTexts}
                layout={layout}
                signatures={signatures}
                targets={targets}
            />
            {editing === "ceo" ? (
                <RiskSignerModal title="대표이사 서명" signer={ceo} onClose={() => setEditing(null)} />
            ) : editing === "writer" ? (
                <RiskSignerModal
                    title="작성자 서명"
                    signer={writer}
                    names={staff.namesOf("공무팀")}
                    onClose={() => setEditing(null)}
                />
            ) : editing !== null ? (
                <RiskSignerModal
                    title="작업자 확인 서명"
                    signer={workers[editing]}
                    names={staff.namesOf("공사팀")}
                    usedNames={workerNames}
                    onClose={() => setEditing(null)}
                />
            ) : null}
        </div>
    );
}
