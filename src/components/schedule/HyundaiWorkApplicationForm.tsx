import { useState } from "react";
import type { ScheduleFormLeader } from "../../hooks/useScheduleFormLeader";
import { useStaffAndVehicles } from "../../hooks/useStaffAndVehicles";
import { formatPhone } from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import SectionCard from "../ui/SectionCard";
import FormCopyField from "./FormCopyField";
import HyundaiEntryMembers, { getEntryMembers } from "./HyundaiEntryMembers";
import { getScheduleWorkName, type ScheduleFormRow } from "./scheduleFormHandoff";

/** 작성자 목록의 맨 위에 두는 순서. 첫 사람이 기본값이다 */
const FIRST_WRITERS = ["고두형", "박민욱"];

/** 유해위험요인 · 유해위험요소의 기본값 */
const DEFAULT_HAZARD = "손가락 협착의 위험";
const DEFAULT_COUNTERMEASURE = "개인 안전 보호구 착용 철저\n작업전 TBM실시";

/** 일정 칸에는 줄바꿈이 있을 수 있다. 붙여넣을 값은 한 줄로 만든다 */
const toOneLine = (text: string) => text.replace(/\s+/g, " ").trim();

type EditedPhone = { name: string; phone: string };

type HyundaiWorkApplicationFormProps = {
    row: ScheduleFormRow | null;
    leader: ScheduleFormLeader;
};

/** 현대 > 공사 신청. 파일을 만들지 않고, 신청 화면에 붙여넣을 값을 칸마다 복사한다 */
export default function HyundaiWorkApplicationForm({
    row,
    leader,
}: HyundaiWorkApplicationFormProps) {
    const { staff } = leader;
    const data = useStaffAndVehicles();
    const [workName, setWorkName] = useState(() => toOneLine(getScheduleWorkName(row)));
    const [place, setPlace] = useState(() => toOneLine(row?.shipName ?? ""));
    const [content, setContent] = useState(workName);
    const [hazard, setHazard] = useState(DEFAULT_HAZARD);
    const [members, setMembers] = useState(() => getEntryMembers(row));
    const [permitWork, setPermitWork] = useState(workName);
    /** 직접 고친 인원 수. 고치지 않았으면 공사출입인원을 따라간다 */
    const [permitCount, setPermitCount] = useState<string | null>(null);
    const [permitHazard, setPermitHazard] = useState(DEFAULT_HAZARD);
    const [countermeasure, setCountermeasure] = useState(DEFAULT_COUNTERMEASURE);
    const [writer, setWriter] = useState(FIRST_WRITERS[0]);
    /** 직접 고친 번호. 그 이름일 때만 쓴다 */
    const [leaderPhone, setLeaderPhone] = useState<EditedPhone | null>(null);
    const [writerPhone, setWriterPhone] = useState<EditedPhone | null>(null);

    const phoneOf = (name: string, edited: EditedPhone | null) =>
        edited?.name === name.trim()
            ? edited.phone
            : (data.phones[staff.idOf(name)] ?? "");

    // 공사책임자와 작업 지휘자는 같은 사람이라 한쪽을 고치면 함께 바뀐다
    const leaderFields = (nameLabel: string, phoneLabel: string) => (
        <>
            <FormCopyField
                label={nameLabel}
                value={leader.name}
                onChange={leader.setName}
                names={staff.namesOf("공사팀")}
            />
            <FormCopyField
                label={phoneLabel}
                inputMode="tel"
                value={phoneOf(leader.name, leaderPhone)}
                onChange={(phone) =>
                    setLeaderPhone({ name: leader.name.trim(), phone: formatPhone(phone) })
                }
            />
        </>
    );

    const officeNames = staff.namesOf("공무팀");
    const writerNames = [
        ...FIRST_WRITERS.filter((name) => officeNames.includes(name)),
        ...officeNames.filter((name) => !FIRST_WRITERS.includes(name)),
    ];

    return (
        <>
            {staff.failed || data.failed ? (
                <div className="flex items-center gap-2 text-sm text-red-500">
                    직원이나 차량 정보를 불러오지 못했습니다.
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            if (staff.failed) void staff.reload();
                            if (data.failed) void data.reload();
                        }}
                    >
                        다시 시도
                    </Button>
                </div>
            ) : null}
            <SectionCard title="기본 정보">
                <FormCopyField label="공사명" value={workName} onChange={setWorkName} />
            </SectionCard>
            {/* 이름 목록이 카드 밖으로 펼쳐진다 */}
            <SectionCard title="공사책임자/작성자 정보" className="!overflow-visible">
                <div className="grid gap-4 md:grid-cols-2 md:gap-x-6">
                    {leaderFields("공사책임자성명", "책임자휴대폰")}
                    <FormCopyField
                        label="작성자성명"
                        value={writer}
                        onChange={setWriter}
                        names={writerNames}
                    />
                    <FormCopyField
                        label="연락처"
                        inputMode="tel"
                        value={phoneOf(writer, writerPhone)}
                        onChange={(phone) =>
                            setWriterPhone({ name: writer.trim(), phone: formatPhone(phone) })
                        }
                    />
                </div>
            </SectionCard>
            <SectionCard title="공사 정보">
                <FormCopyField label="공사장소 상세" value={place} onChange={setPlace} />
                <FormCopyField label="공사내용" value={content} onChange={setContent} />
                <FormCopyField label="유해위험요인" value={hazard} onChange={setHazard} />
            </SectionCard>
            <HyundaiEntryMembers
                row={row}
                members={members}
                onMembersChange={setMembers}
                vehicles={data.vehicles}
                loading={data.loading}
                names={staff.namesOf("공사팀")}
            />
            <SectionCard title="위험작업 허가서">
                <FormCopyField label="작업상세" value={permitWork} onChange={setPermitWork} />
                <FormCopyField
                    label="작업인원"
                    inputMode="numeric"
                    value={permitCount ?? String(members.length)}
                    onChange={setPermitCount}
                />
                <FormCopyField
                    label="유해위험요소"
                    value={permitHazard}
                    onChange={setPermitHazard}
                />
            </SectionCard>
            {/* 이름 목록이 카드 밖으로 펼쳐진다 */}
            <SectionCard title="작업 계획서" className="!overflow-visible">
                <FormCopyField
                    label="주요 위험사항 대책"
                    multiline
                    value={countermeasure}
                    onChange={setCountermeasure}
                />
                <div className="grid gap-4 md:grid-cols-2 md:gap-x-6">
                    {leaderFields("작업 지휘자", "작업 지휘자 휴대폰")}
                </div>
            </SectionCard>
        </>
    );
}
