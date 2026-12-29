import { useId, useMemo, useRef, useState } from "react";
import type { FormStaff } from "../../hooks/useFormStaff";
import type { HanwhaFormData } from "../../hooks/useHanwhaPledgeData";
import { usePledgeSignatures } from "../../hooks/usePledgeSignatures";
import { buildHanwhaPledge } from "../../lib/hanwhaPledgeDocx";
import { buildHanwhaPledgePdf } from "../../lib/hanwhaPledgePdf";
import {
    HANWHA_SIGNATURE_BOX,
    hanwhaPledgeFileName,
    layoutPledge,
    PLACE_MAX_LINES,
    layoutPlace,
    parseHanwhaPlace,
    type HanwhaPledgeValues,
} from "../../lib/hanwhaPledgeSheet";
import { RISK_CEO_NAME } from "../../lib/hyundaiRiskSheet";
import { getLocalScheduleDate } from "../../lib/scheduleApi";
import {
    formatPhone,
    isValidPhone,
    matchScheduleVehicles,
    type FormContactRole,
} from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import Input from "../common/Input";
import Select from "../common/Select";
import Tabs from "../common/Tabs";
import SectionCard from "../ui/SectionCard";
import FormContactField from "./FormContactField";
import FormDateField from "./FormDateField";
import FormDownloadButton from "./FormDownloadButton";
import FormNameField from "./FormNameField";
import FormSignatureFields from "./FormSignatureFields";
import HanwhaPledgeMemberList, {
    VEHICLE_CUSTOM,
    getVehicleOptions,
} from "./HanwhaPledgeMemberList";
import HanwhaPledgePreview from "./HanwhaPledgePreview";
import { DEFAULT_END_TIME, DEFAULT_START_TIME, FORM_TIME_OPTIONS } from "./formTimeOptions";
import {
    getScheduleTeam,
    parseSchedulePeriod,
    type ScheduleFormRow,
} from "./scheduleFormHandoff";

type PledgeFields = Omit<HanwhaPledgeValues, "companyPhone"> & {
    /** 차량 id · 「직접 입력」 · 「차량 없음」. 고르지 않았으면 빈 값 */
    vehicleId: string;
};
/** 고친 값만 둔다. 나머지는 일정 · 직원 · 차량에서 온 기본값을 쓴다 */
type Member = { key: string; edits: Partial<PledgeFields> };
type Scope = "all" | "one";

/** 일정의 차량이 여러 대여도 이 사람은 이 차를 기본으로 둔다 (번호 뒤 네 자리) */
const MEMBER_DEFAULT_PLATES: Record<string, string> = { 온권태: "5423", 안재훈: "4272" };

function getMissing(fields: PledgeFields): { shared: string[]; own: string[] } {
    const placeLines = layoutPlace(fields.place).length;
    const { startDate, endDate, startTime, endTime, vehicleId } = fields;
    const shared = [
        !fields.purpose.trim() && "출입 목적",
        !(startDate && endDate && startDate <= endDate) && "출입일",
        startTime === endTime && "출입 시간",
        !(fields.managerName.trim() && isValidPhone(fields.managerPhone)) && "담당자",
        !(fields.supervisorName.trim() && isValidPhone(fields.supervisorPhone)) && "감독",
        (placeLines === 0 || placeLines > PLACE_MAX_LINES) && "출입 장소",
        !fields.date && "작성일",
    ];
    const own = [
        !fields.memberName.trim() && "이름",
        !isValidPhone(fields.memberPhone) && "연락처",
        (!vehicleId ||
            (vehicleId === VEHICLE_CUSTOM &&
                !(fields.vehicleType.trim() && fields.vehiclePlate.trim()))) &&
            "차량",
    ];
    const names = (items: (string | false)[]) => items.filter((item): item is string => !!item);
    return { shared: names(shared), own: names(own) };
}

type HanwhaSafetyPledgeFormProps = {
    row: ScheduleFormRow | null;
    staff: FormStaff;
    data: HanwhaFormData;
};

/** 한화 출입자 안전수칙 준수 서약서. Team member 마다 한 장씩 만든다. */
export default function HanwhaSafetyPledgeForm({ row, staff, data }: HanwhaSafetyPledgeFormProps) {
    const purposeId = useId();
    const placeId = useId();
    const { phones, vehicles, contacts } = data;

    const nextKeyRef = useRef(0);
    const createMember = (memberName: string): Member => ({
        key: `member-${(nextKeyRef.current += 1)}`,
        edits: { memberName },
    });
    const [members, setMembers] = useState<Member[]>(() => {
        const { names, unnamed } = getScheduleTeam(row?.teamMember ?? "");
        // 「외주2명」처럼 이름 없이 적은 사람도 한 장씩 필요하다
        const all = [...names, ...Array.from({ length: unnamed }, () => "")];
        return (all.length > 0 ? all : [""]).map((name, index) => ({
            key: `schedule-${index}`,
            edits: { memberName: name },
        }));
    });
    const [selectedKey, setSelectedKey] = useState("schedule-0");
    const [scope, setScope] = useState<Scope>("all");

    const scheduledVehicles = useMemo(
        () => matchScheduleVehicles(row?.car ?? "", vehicles),
        [row, vehicles]
    );
    const vehicleOptions = useMemo(
        () => getVehicleOptions(vehicles, scheduledVehicles),
        [vehicles, scheduledVehicles]
    );
    const [scheduleDefaults] = useState(() => {
        const period = parseSchedulePeriod(row?.period ?? "") ?? { start: "", end: "" };
        return {
            purpose: row?.workItem.trim() ?? "",
            startDate: period.start,
            endDate: period.end,
            startTime: DEFAULT_START_TIME,
            endTime: DEFAULT_END_TIME,
            place: parseHanwhaPlace(row?.workLocation ?? ""),
            managerName: "",
            // 「김현준 부장」처럼 직함이 붙어 있으면 이름만 쓴다
            supervisorName: row?.customerContact.trim().split(/\s+/)[0] ?? "",
            date: getLocalScheduleDate(),
        };
    });

    const phoneOf = (role: FormContactRole, name: string) =>
        contacts.find((contact) => contact.role === role && contact.name === name.trim())?.phone ?? "";

    const resolve = ({ edits }: Member): PledgeFields => {
        const base = { ...scheduleDefaults, ...edits };
        const memberName = base.memberName ?? "";
        const staffId = staff.idOf(memberName);
        const ownPlate = MEMBER_DEFAULT_PLATES[memberName.trim()];
        const ownVehicle = scheduledVehicles.find(({ plate }) => ownPlate && plate.endsWith(ownPlate));
        // 차가 여러 대면 누가 어느 차인지 알 수 없으므로 고르게 한다
        const defaultVehicle =
            ownVehicle ?? (scheduledVehicles.length === 1 ? scheduledVehicles[0] : undefined);
        const vehicleId = edits.vehicleId ?? defaultVehicle?.id ?? "";
        const vehicle = vehicles.find(({ id }) => id === vehicleId);
        const custom = vehicleId === VEHICLE_CUSTOM;
        return {
            ...base,
            memberName,
            memberPhone: edits.memberPhone ?? (staffId ? (phones[staffId] ?? "") : ""),
            managerPhone: edits.managerPhone ?? phoneOf("hanwha_manager", base.managerName),
            supervisorPhone: edits.supervisorPhone ?? phoneOf("supervisor", base.supervisorName),
            vehicleId,
            vehicleType: custom ? (edits.vehicleType ?? "") : (vehicle?.type ?? ""),
            vehiclePlate: custom ? (edits.vehiclePlate ?? "") : (vehicle?.plate ?? ""),
        };
    };

    const ceoId = staff.idOf(RISK_CEO_NAME);
    const companyPhone = ceoId ? (phones[ceoId] ?? "") : "";
    const entries = members.map((member) => {
        const fields = resolve(member);
        const values: HanwhaPledgeValues = { ...fields, companyPhone };
        const layout = layoutPledge(values);
        return { key: member.key, fields, values, layout, missing: getMissing(fields) };
    });
    const selected = entries.find((entry) => entry.key === selectedKey) ?? entries[0];

    const signatures = usePledgeSignatures(
        entries.map(({ key, fields, layout }) => ({
            key,
            name: fields.memberName,
            staffId: staff.idOf(fields.memberName),
            shift: layout.shift,
        })),
        staff.loaded,
        staff.failed,
        HANWHA_SIGNATURE_BOX
    );
    const signatureOf = (entry: (typeof entries)[number]) =>
        signatures.stateOf({
            key: entry.key,
            name: entry.fields.memberName,
            staffId: staff.idOf(entry.fields.memberName),
            shift: entry.layout.shift,
        });
    const selectedSignature = signatureOf(selected);

    // ---- 고치기 ----

    const targets = scope === "all" ? entries : [selected];
    /** 고치는 대상의 값이 모두 같으면 그 값, 다르면 null */
    const shared = <K extends keyof PledgeFields>(name: K): PledgeFields[K] | null =>
        targets.every(({ fields }) => fields[name] === targets[0].fields[name])
            ? targets[0].fields[name]
            : null;
    const editMembers = (
        keys: string[],
        change: Partial<PledgeFields> | ((fields: PledgeFields) => Partial<PledgeFields>)
    ) =>
        setMembers((prev) =>
            prev.map((member) => {
                if (!keys.includes(member.key)) return member;
                const next = typeof change === "function" ? change(resolve(member)) : change;
                return { ...member, edits: { ...member.edits, ...next } };
            })
        );
    const edit = (change: Parameters<typeof editMembers>[1]) =>
        editMembers(targets.map(({ key }) => key), change);

    const purpose = shared("purpose");
    const startDate = shared("startDate");
    const endDate = shared("endDate");
    const startTime = shared("startTime");
    const endTime = shared("endTime");
    const place = shared("place");
    const vehicleId = shared("vehicleId");
    const date = shared("date");
    const purposeFits = targets.every(({ layout }) => layout.purpose.fits);
    const placeLines = targets.map(({ fields }) => layoutPlace(fields.place).length);
    const placeError = placeLines.some((count) => count > PLACE_MAX_LINES)
        ? `출입 장소는 ${PLACE_MAX_LINES}줄까지 적을 수 있습니다.`
        : placeLines.includes(0)
          ? "출입 장소를 입력하세요."
          : "";
    const mixedText = "여러 값";

    const contactField = (label: string, role: FormContactRole, prefix: "manager" | "supervisor") => {
        const name = shared(`${prefix}Name`);
        const phone = shared(`${prefix}Phone`);
        return (
            <FormContactField
                label={label}
                role={role}
                name={name ?? ""}
                phone={phone ?? ""}
                mixed={name === null || phone === null}
                contacts={contacts}
                onNameChange={(next) =>
                    // 이름을 바꾸면 앞사람의 번호는 버리고, 저장된 번호가 있으면 그것을 쓴다
                    edit({ [`${prefix}Name`]: next, [`${prefix}Phone`]: undefined })
                }
                onPhoneChange={(next) => edit({ [`${prefix}Phone`]: next })}
                onContactsChange={data.reloadContacts}
                onContactEdited={(before, after) =>
                    // 그 연락처를 쓰던 사람만. 지운 연락처의 번호는 작성 중인 서류에 남긴다
                    editMembers(
                        entries.map(({ key }) => key),
                        (fields) => {
                            const used =
                                fields[`${prefix}Name`].trim() === before.name &&
                                [before.phone, ""].includes(fields[`${prefix}Phone`]);
                            if (!used) return {};
                            return after
                                ? { [`${prefix}Name`]: after.name, [`${prefix}Phone`]: after.phone }
                                : { [`${prefix}Phone`]: before.phone };
                        }
                    )
                }
            />
        );
    };

    const selectMember = (key: string) => {
        if (key === selected.key) return;
        // 그리던 서명은 다른 사람에게 옮겨 가지 않는다
        selectedSignature.cancelDrawing();
        setSelectedKey(key);
    };

    // ---- 내려받기 ----

    const nameOf = (entry: (typeof entries)[number]) => entry.fields.memberName.trim() || "이름 없음";
    const problemsOf = (list: typeof entries) => {
        const common = new Set(list.flatMap(({ missing }) => missing.shared));
        const problems = [
            ...common,
            ...list.flatMap((entry) =>
                entry.missing.own.length > 0
                    ? [`${nameOf(entry)} ${entry.missing.own.join(" · ")}`]
                    : []
            ),
        ];
        if (!data.loading && staff.loaded && !isValidPhone(companyPhone)) problems.push("회사 연락처");
        return problems;
    };
    const isReady = (list: typeof entries) =>
        !data.loading &&
        staff.loaded &&
        problemsOf(list).length === 0 &&
        list.every(({ layout }) => layout.purpose.fits) &&
        list.every((entry) => !signatureOf(entry).loading) &&
        !signatures.drawing;
    const toPledge = (entry: (typeof entries)[number]) => ({
        values: entry.values,
        signature: signatureOf(entry).placed,
    });
    const problems = data.loading || !staff.loaded ? [] : problemsOf(entries);

    return (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start xl:grid-cols-[300px_320px_minmax(0,1fr)]">
            <div className="flex flex-col gap-4 lg:col-start-1 lg:row-start-1">
                <SectionCard title={`출입자 ${entries.length}명`}>
                    <HanwhaPledgeMemberList
                        members={entries.map(({ key, fields, missing }) => ({
                            key,
                            name: fields.memberName,
                            phone: fields.memberPhone,
                            vehicleId: fields.vehicleId,
                            missing: data.loading || !staff.loaded ? [] : missing.own,
                        }))}
                        selectedKey={selected.key}
                        vehicleOptions={vehicleOptions}
                        onSelect={selectMember}
                        onVehicleChange={(key, next) => {
                            editMembers([key], { vehicleId: next });
                            if (next === VEHICLE_CUSTOM) {
                                selectMember(key);
                                setScope("one");
                            }
                        }}
                        onAdd={() => {
                            const member = createMember("");
                            // 새로 더한 사람도 다른 사람과 같은 내용으로 시작한다
                            const { memberName: _name, memberPhone: _phone, vehicleId: _id, vehicleType: _type, vehiclePlate: _plate, ...common } =
                                members[0].edits;
                            setMembers((prev) => [
                                ...prev,
                                { ...member, edits: { ...common, ...member.edits } },
                            ]);
                            selectMember(member.key);
                            setScope("one");
                        }}
                        onRemove={(key) => {
                            setMembers((prev) => prev.filter((member) => member.key !== key));
                            if (key === selected.key) {
                                selectMember(entries.find((entry) => entry.key !== key)?.key ?? "");
                            }
                        }}
                    />
                    {data.errors.length > 0 || staff.failed ? (
                        <div className="flex flex-col items-start gap-2 text-sm text-red-500">
                            {data.errors.map((message) => (
                                <p key={message}>{message}</p>
                            ))}
                            {staff.failed ? <p>직원 명단을 불러오지 못했습니다.</p> : null}
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    void data.reload();
                                    if (staff.failed) void staff.reload();
                                }}
                            >
                                다시 시도
                            </Button>
                        </div>
                    ) : null}
                    <FormDownloadButton
                        title={`서약서 ${entries.length}장`}
                        label={`전체 PDF 내려받기 (${entries.length}명)`}
                        fileName={hanwhaPledgeFileName(row?.shipName ?? "", "pdf")}
                        build={() => buildHanwhaPledgePdf(entries.map(toPledge))}
                        disabled={!isReady(entries)}
                    />
                    <FormDownloadButton
                        title={`${nameOf(selected)} 서약서`}
                        label={`${nameOf(selected)} PDF 내려받기`}
                        fileName={hanwhaPledgeFileName(selected.fields.memberName, "pdf")}
                        build={() => buildHanwhaPledgePdf([toPledge(selected)])}
                        disabled={!isReady([selected])}
                        variant="outline"
                    />
                    <FormDownloadButton
                        title={`${nameOf(selected)} 서약서`}
                        label={`${nameOf(selected)} 워드 내려받기`}
                        fileName={hanwhaPledgeFileName(selected.fields.memberName, "docx")}
                        build={() => buildHanwhaPledge(toPledge(selected))}
                        disabled={!isReady([selected])}
                        variant="outline"
                    />
                    {problems.length > 0 ? (
                        <p className="text-sm text-red-500">입력 필요: {problems.join(", ")}</p>
                    ) : null}
                </SectionCard>
            </div>

            <SectionCard title="내용" className="lg:col-start-1 lg:row-start-2 xl:col-start-2 xl:row-start-1">
                <Tabs
                    items={[
                        { value: "all", label: "전체 수정" },
                        { value: "one", label: `${nameOf(selected)}만` },
                    ]}
                    value={scope}
                    onChange={(next) => setScope(next as Scope)}
                />
                {scope === "one" ? (
                    <>
                        <FormNameField
                            label="출입자"
                            value={selected.fields.memberName}
                            // 이름을 바꾸면 그 사람의 번호를 다시 불러온다
                            onChange={(next) => edit({ memberName: next, memberPhone: undefined })}
                            department="공사팀"
                            staff={staff}
                        />
                        <Input
                            label="연락처"
                            type="tel"
                            inputMode="tel"
                            value={selected.fields.memberPhone}
                            onChange={(next) => edit({ memberPhone: formatPhone(next) })}
                            error={
                                data.loading || isValidPhone(selected.fields.memberPhone)
                                    ? undefined
                                    : "연락처를 입력하세요."
                            }
                        />
                    </>
                ) : null}
                <Select
                    label="차량"
                    fullWidth
                    value={vehicleId ?? ""}
                    placeholder={vehicleId === null ? mixedText : "차량 선택"}
                    options={vehicleOptions}
                    onChange={(next) => edit({ vehicleId: next })}
                />
                {vehicleId === VEHICLE_CUSTOM ? (
                    <div className="grid grid-cols-2 gap-2">
                        <Input
                            aria-label="차종"
                            placeholder="차종"
                            value={shared("vehicleType") ?? ""}
                            onChange={(next) => edit({ vehicleType: next })}
                        />
                        <Input
                            aria-label="차량 번호"
                            placeholder="차량 번호"
                            value={shared("vehiclePlate") ?? ""}
                            onChange={(next) => edit({ vehiclePlate: next })}
                        />
                    </div>
                ) : null}
                <div className="flex flex-col gap-2">
                    <label htmlFor={purposeId} className="text-sm font-medium text-gray-700">
                        출입 목적
                    </label>
                    <textarea
                        id={purposeId}
                        rows={3}
                        value={purpose ?? ""}
                        placeholder={purpose === null ? mixedText : undefined}
                        spellCheck={false}
                        onChange={(event) => edit({ purpose: event.target.value })}
                        className={`w-full resize-y rounded-xl border px-4 py-3 text-base text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                            purposeFits && (purpose === null || purpose.trim())
                                ? "border-gray-200"
                                : "border-red-300"
                        }`}
                    />
                    {purpose !== null && !purpose.trim() ? (
                        <p className="text-sm text-red-500">출입 목적을 입력하세요.</p>
                    ) : !purposeFits ? (
                        <p className="text-sm text-red-500">한 쪽을 넘습니다. 줄 수를 줄이세요.</p>
                    ) : null}
                </div>
                <div className="grid grid-cols-1 gap-4">
                    <FormDateField
                        label={startDate === null ? `출입 시작일 (${mixedText})` : "출입 시작일"}
                        value={startDate ?? ""}
                        onChange={(next) =>
                            edit((fields) => ({
                                startDate: next,
                                // 하루 일정은 시작일을 바꾸면 종료일도 함께 옮긴다
                                endDate:
                                    !fields.endDate || fields.endDate === fields.startDate
                                        ? next
                                        : fields.endDate,
                            }))
                        }
                        error={startDate === "" ? "출입 시작일을 선택하세요." : undefined}
                    />
                    <FormDateField
                        label={endDate === null ? `출입 종료일 (${mixedText})` : "출입 종료일"}
                        value={endDate ?? ""}
                        onChange={(next) => edit({ endDate: next })}
                        error={
                            endDate === ""
                                ? "출입 종료일을 선택하세요."
                                : startDate && endDate && endDate < startDate
                                  ? "종료일이 시작일보다 빠릅니다."
                                  : undefined
                        }
                    />
                </div>
                <div className="grid grid-cols-2 gap-2">
                    <Select
                        label="시작 시간"
                        fullWidth
                        value={startTime ?? ""}
                        placeholder={mixedText}
                        options={FORM_TIME_OPTIONS}
                        onChange={(next) => edit({ startTime: next })}
                    />
                    <Select
                        label="종료 시간"
                        fullWidth
                        value={endTime ?? ""}
                        placeholder={mixedText}
                        options={FORM_TIME_OPTIONS}
                        onChange={(next) => edit({ endTime: next })}
                    />
                    {startTime !== null && startTime === endTime ? (
                        <p className="col-span-2 text-sm text-red-500">시작과 종료 시간이 같습니다.</p>
                    ) : null}
                </div>
                <div className="flex flex-col gap-2">
                    <label htmlFor={placeId} className="text-sm font-medium text-gray-700">
                        출입 장소
                    </label>
                    <textarea
                        id={placeId}
                        rows={1}
                        value={place ?? ""}
                        placeholder={place === null ? mixedText : "3-2 공장"}
                        spellCheck={false}
                        onChange={(event) => edit({ place: event.target.value })}
                        className={`min-h-12 w-full resize-y rounded-xl border px-4 py-[11px] text-base text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                            placeError ? "border-red-300" : "border-gray-200"
                        }`}
                    />
                    {placeError ? <p className="text-sm text-red-500">{placeError}</p> : null}
                </div>
                {contactField("담당자", "hanwha_manager", "manager")}
                {contactField("감독", "supervisor", "supervisor")}
                <FormDateField
                    label={date === null ? `작성일 (${mixedText})` : "작성일"}
                    value={date ?? ""}
                    onChange={(next) => edit({ date: next })}
                    error={date === "" ? "작성일을 선택하세요." : undefined}
                />
                {scope === "one" ? (
                    <FormSignatureFields state={selectedSignature} homeLabel="(서명) 자리로" />
                ) : null}
            </SectionCard>

            <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:col-start-3 xl:row-span-1">
                <HanwhaPledgePreview values={selected.values} signature={selectedSignature} />
            </div>
        </div>
    );
}
