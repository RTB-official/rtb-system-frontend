import { useId, useMemo, useState } from "react";
import { useFormSignature, type LeaderSignature } from "../../hooks/useFormSignature";
import type { ScheduleFormLeader } from "../../hooks/useScheduleFormLeader";
import { buildFormPdf } from "../../lib/formPdf";
import {
    HYUNDAI_SAFETY_PLEDGE,
    SAFETY_REASON_SIZES,
    getSafetyPledgeTexts,
    layoutSafetyReason,
    safetyPledgeFileName,
} from "../../lib/hyundaiSafetyPledgePdf";
import Input from "../common/Input";
import Select from "../common/Select";
import SectionCard from "../ui/SectionCard";
import FormDateField from "./FormDateField";
import FormDownloadButton from "./FormDownloadButton";
import FormNameField from "./FormNameField";
import FormPreview from "./FormPreview";
import FormSignatureFields from "./FormSignatureFields";
import FormPeriodFields, { isValidPeriod } from "./FormPeriodFields";
import {
    countScheduleTeam,
    getScheduleWorkName,
    parseSchedulePeriod,
    type ScheduleFormRow,
} from "./scheduleFormHandoff";

type HyundaiSafetyPledgeFormProps = {
    row: ScheduleFormRow | null;
    leader: ScheduleFormLeader;
    leaderSignature: LeaderSignature;
    /** 작성일 YYYY-MM-DD */
    date: string;
    onDateChange: (date: string) => void;
};

export default function HyundaiSafetyPledgeForm({
    row,
    leader,
    leaderSignature,
    date,
    onDateChange,
}: HyundaiSafetyPledgeFormProps) {
    const reasonId = useId();
    const leaderName = leader.name.trim();
    const signature = useFormSignature(leaderSignature, HYUNDAI_SAFETY_PLEDGE.signatureBox);

    const [people, setPeople] = useState(() => String(countScheduleTeam(row?.teamMember ?? "") || ""));
    const [period, setPeriod] = useState(
        () => parseSchedulePeriod(row?.period ?? "") ?? { start: "", end: "" }
    );
    /** 일정의 「Ship name_Work Item」. 출입 사유의 기본값이자 파일 이름 */
    const work = getScheduleWorkName(row);
    const [reason, setReason] = useState(work);
    /** 빈 값이면 칸에 맞춰 자동 */
    const [reasonSize, setReasonSize] = useState("");

    const fixedSize = reasonSize ? Number(reasonSize) : null;
    const reasonFits = layoutSafetyReason(reason, fixedSize).fits;

    const texts = useMemo(
        () =>
            getSafetyPledgeTexts({
                leaderName,
                people,
                startDate: period.start,
                endDate: period.end,
                reason,
                reasonSize: fixedSize,
                date,
            }),
        [leaderName, people, period, reason, fixedSize, date]
    );

    const incomplete =
        !leaderName ||
        !date ||
        !Number(people) ||
        !isValidPeriod(period) ||
        !reason.trim();

    return (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
            <SectionCard title="안전작업이행각서">
                <FormNameField
                    label="책임자"
                    value={leader.name}
                    onChange={leader.setName}
                    department="공사팀"
                    staff={leader.staff}
                />
                <Input
                    label="출입 인원"
                    inputMode="numeric"
                    value={people}
                    onChange={(value) => setPeople(value.replace(/\D/g, "").slice(0, 3))}
                    icon={<span className="text-gray-500">명</span>}
                    error={Number(people) ? undefined : "출입 인원을 입력하세요."}
                />
                <FormPeriodFields label="출입" period={period} onChange={setPeriod} />
                <div className="flex flex-col gap-2">
                    <label htmlFor={reasonId} className="text-sm font-medium text-gray-700">
                        출입 사유
                    </label>
                    <textarea
                        id={reasonId}
                        rows={4}
                        value={reason}
                        spellCheck={false}
                        onChange={(event) => setReason(event.target.value)}
                        className={`w-full resize-y rounded-xl border px-4 py-3 text-base text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                            reason.trim() && reasonFits ? "border-gray-200" : "border-red-300"
                        }`}
                    />
                    {!reason.trim() ? (
                        <p className="text-sm text-red-500">출입 사유를 입력하세요.</p>
                    ) : !reasonFits ? (
                        <p className="text-sm text-red-500">
                            글자가 칸을 벗어납니다. 글자 크기나 줄 수를 줄이세요.
                        </p>
                    ) : null}
                </div>
                <Select
                    label="출입 사유 글자 크기"
                    fullWidth
                    value={reasonSize || "auto"}
                    onChange={(value) => setReasonSize(value === "auto" ? "" : value)}
                    options={[
                        { value: "auto", label: "자동" },
                        ...SAFETY_REASON_SIZES.map((size) => ({
                            value: String(size),
                            label: String(size),
                        })),
                    ]}
                />
                <FormDateField label="작성일" value={date} onChange={onDateChange} />
                <FormSignatureFields state={signature} />
                <FormDownloadButton
                    title="안전작업이행각서"
                    fileName={safetyPledgeFileName(work || reason)}
                    label="PDF 내려받기"
                    build={() => buildFormPdf(HYUNDAI_SAFETY_PLEDGE, texts, signature.placed)}
                    disabled={incomplete || !reasonFits || signature.drawing || signature.loading}
                />
            </SectionCard>
            <FormPreview
                title="안전작업이행각서"
                template={HYUNDAI_SAFETY_PLEDGE}
                texts={texts}
                signature={signature}
            />
        </div>
    );
}
