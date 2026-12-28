import { useId, useState } from "react";
import type { FormStaff } from "../../hooks/useFormStaff";
import type { HanwhaFormData } from "../../hooks/useHanwhaPledgeData";
import {
    DEFAULT_WORK_HAZARDS,
    DEFAULT_WORK_KIND,
    DEFAULT_WORK_PROCESS,
    PLAN_MAX_LINES,
    WORK_HAZARDS,
    WORK_KINDS,
    WORK_PLACES,
    WORK_PLACE_OTHER,
    WORK_PROCESSES,
    layoutPlan,
    parseWorkRequestPlace,
    type HanwhaWorkRequestValues,
    type WorkRequestOption,
} from "../../lib/hanwhaWorkRequestSheet";
import {
    buildHanwhaWorkRequest,
    hanwhaWorkRequestFileName,
} from "../../lib/hanwhaWorkRequestXlsx";
import { formatPhone, isValidPhone } from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import Input from "../common/Input";
import Select from "../common/Select";
import SectionCard from "../ui/SectionCard";
import FormDownloadButton from "./FormDownloadButton";
import FormNameField from "./FormNameField";
import FormPeriodFields, { isValidPeriod } from "./FormPeriodFields";
import HanwhaWorkRequestPreview from "./HanwhaWorkRequestPreview";
import { DEFAULT_END_TIME, DEFAULT_START_TIME, FORM_TIME_OPTIONS } from "./formTimeOptions";
import {
    getScheduleTeamMembers,
    getScheduleWorkName,
    parseSchedulePeriod,
    type ScheduleFormRow,
} from "./scheduleFormHandoff";

/** 양식의 시간 목록은 0:00 ~ 23:30 이다 */
const TIME_OPTIONS = FORM_TIME_OPTIONS.filter(({ value }) => value !== "24:00");
const toSelectOptions = (options: WorkRequestOption[]) =>
    options.map(({ shapeId, label }) => ({ value: shapeId, label }));

type HanwhaWorkRequestFormProps = {
    row: ScheduleFormRow | null;
    staff: FormStaff;
    data: HanwhaFormData;
};

/** 한화 내방 작업신청서. 일정 하나에 한 장 만든다. */
export default function HanwhaWorkRequestForm({ row, staff, data }: HanwhaWorkRequestFormProps) {
    const planId = useId();
    const [team] = useState(() => getScheduleTeamMembers(row?.teamMember ?? ""));
    const [workName] = useState(() => getScheduleWorkName(row).replace(/\s*\n\s*/g, ", "));
    const [period, setPeriod] = useState(
        () => parseSchedulePeriod(row?.period ?? "") ?? { start: "", end: "" }
    );
    const [fields, setFields] = useState(() => ({
        startTime: DEFAULT_START_TIME,
        endTime: DEFAULT_END_TIME,
        ...parseWorkRequestPlace(row?.workLocation ?? ""),
        kind: DEFAULT_WORK_KIND,
        process: DEFAULT_WORK_PROCESS,
        hazards: DEFAULT_WORK_HAZARDS,
        // 「외주2명」처럼 이름 없이 적은 것은 대표가 될 수 없다
        managerName: team.find(({ named }) => named)?.text ?? "",
        title: workName,
        plan: row?.workItem.trim() ?? "",
    }));
    /** 고치지 않았으면 직원 번호와 나머지 팀원을 쓴다 */
    const [managerPhone, setManagerPhone] = useState<string | null>(null);
    const [workers, setWorkers] = useState<string | null>(null);
    const edit = (change: Partial<typeof fields>) => setFields((prev) => ({ ...prev, ...change }));

    const managerId = staff.idOf(fields.managerName);
    const values: HanwhaWorkRequestValues = {
        ...fields,
        startDate: period.start,
        endDate: period.end,
        managerPhone: managerPhone ?? (managerId ? (data.phones[managerId] ?? "") : ""),
        workers:
            workers ??
            team
                .filter(({ text }) => text !== fields.managerName.trim())
                .map(({ text }) => text)
                .join(", "),
    };

    const loading = data.loading || !staff.loaded;
    const isOtherPlace = values.place === WORK_PLACE_OTHER;
    const sameTime = values.startTime === values.endTime;
    const planFits = layoutPlan(values.plan).length <= PLAN_MAX_LINES;
    const phoneError = !loading && !isValidPhone(values.managerPhone);
    const incomplete =
        loading ||
        phoneError ||
        sameTime ||
        !planFits ||
        !isValidPeriod(period) ||
        (isOtherPlace && !values.placeText.trim()) ||
        !values.managerName.trim() ||
        !values.title.trim() ||
        !values.plan.trim();

    return (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
            <SectionCard title="내방 작업신청서">
                <FormPeriodFields label="작업" period={period} onChange={setPeriod} />
                <div className="grid grid-cols-2 gap-2">
                    <Select
                        label="시작 시간"
                        fullWidth
                        value={values.startTime}
                        options={TIME_OPTIONS}
                        onChange={(startTime) => edit({ startTime })}
                    />
                    <Select
                        label="종료 시간"
                        fullWidth
                        value={values.endTime}
                        options={TIME_OPTIONS}
                        onChange={(endTime) => edit({ endTime })}
                    />
                    {sameTime ? (
                        <p className="col-span-2 text-sm text-red-500">시작과 종료 시간이 같습니다.</p>
                    ) : null}
                </div>
                <Select
                    label="작업 장소"
                    fullWidth
                    value={values.place}
                    options={toSelectOptions(WORK_PLACES)}
                    onChange={(place) => edit({ place })}
                />
                {isOtherPlace ? (
                    <Input
                        aria-label="기타 작업 장소"
                        placeholder="3-2공장"
                        value={values.placeText}
                        onChange={(placeText) => edit({ placeText })}
                        error={values.placeText.trim() ? undefined : "작업 장소를 입력하세요."}
                    />
                ) : null}
                <Select
                    label="작업 구분"
                    fullWidth
                    value={values.kind}
                    options={toSelectOptions(WORK_KINDS)}
                    onChange={(kind) => edit({ kind })}
                />
                <FormNameField
                    label="안전 관리자"
                    value={values.managerName}
                    onChange={(managerName) => {
                        edit({ managerName });
                        // 이름을 바꾸면 그 사람의 번호를 다시 불러온다
                        setManagerPhone(null);
                    }}
                    department="공사팀"
                    staff={staff}
                />
                <Input
                    label="안전 관리자 연락처"
                    type="tel"
                    inputMode="tel"
                    value={values.managerPhone}
                    onChange={(next) => setManagerPhone(formatPhone(next))}
                    error={phoneError ? "연락처를 입력하세요." : undefined}
                />
                {data.phoneError ? (
                    <div className="flex items-center gap-2 text-sm text-red-500">
                        {data.phoneError}
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void data.reload()}
                        >
                            다시 시도
                        </Button>
                    </div>
                ) : null}
                <Input label="작업자 (동행인)" value={values.workers} onChange={setWorkers} />
                <Input
                    label="공사명"
                    value={values.title}
                    onChange={(title) => edit({ title })}
                    error={values.title.trim() ? undefined : "공사명을 입력하세요."}
                />
                <Select
                    label="공정 구분"
                    fullWidth
                    value={values.process}
                    options={toSelectOptions(WORK_PROCESSES)}
                    onChange={(process) => edit({ process })}
                />
                <div className="flex flex-col gap-2">
                    <label htmlFor={planId} className="text-sm font-medium text-gray-700">
                        작업 계획
                    </label>
                    <textarea
                        id={planId}
                        rows={4}
                        value={values.plan}
                        spellCheck={false}
                        onChange={(event) => edit({ plan: event.target.value })}
                        className={`w-full resize-y rounded-xl border px-4 py-3 text-base text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                            values.plan.trim() && planFits ? "border-gray-200" : "border-red-300"
                        }`}
                    />
                    {!values.plan.trim() ? (
                        <p className="text-sm text-red-500">작업 계획을 입력하세요.</p>
                    ) : !planFits ? (
                        <p className="text-sm text-red-500">
                            작업 계획은 {PLAN_MAX_LINES}줄까지 적을 수 있습니다.
                        </p>
                    ) : null}
                </div>
                <fieldset className="flex flex-col gap-1">
                    <legend className="mb-1 text-sm font-medium text-gray-700">위험성 평가</legend>
                    {WORK_HAZARDS.map(({ shapeId, label }) => (
                        <label
                            key={shapeId}
                            className="flex min-h-9 cursor-pointer items-center gap-2 text-base text-gray-900"
                        >
                            <input
                                type="checkbox"
                                className="h-4 w-4 accent-blue-600"
                                checked={values.hazards.includes(shapeId)}
                                onChange={(event) =>
                                    edit({
                                        hazards: event.target.checked
                                            ? [...values.hazards, shapeId]
                                            : values.hazards.filter((id) => id !== shapeId),
                                    })
                                }
                            />
                            {label}
                        </label>
                    ))}
                </fieldset>
                <FormDownloadButton
                    title="내방 작업신청서"
                    label="엑셀 내려받기"
                    fileName={hanwhaWorkRequestFileName(workName || values.title)}
                    build={() => buildHanwhaWorkRequest(values)}
                    disabled={incomplete}
                />
            </SectionCard>
            <div className="min-w-0">
                <HanwhaWorkRequestPreview values={values} />
            </div>
        </div>
    );
}
