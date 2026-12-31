import { useMemo, type Dispatch, type SetStateAction } from "react";
import {
    getDefaultVehicle,
    matchScheduleVehicles,
    type FormVehicle,
} from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import Select from "../common/Select";
import { IconClose, IconPlus } from "../icons/Icons";
import SectionCard from "../ui/SectionCard";
import FormCopyField from "./FormCopyField";
import { VEHICLE_CUSTOM, getVehicleOptions } from "./HanwhaPledgeMemberList";
import { getScheduleTeam, type ScheduleFormRow } from "./scheduleFormHandoff";

export type EntryMember = {
    key: number;
    name: string;
    /** 고른 차량. 고르지 않았으면 일정에서 온 기본값을 쓴다 */
    vehicleId?: string;
    /** 「직접 입력」일 때의 차종 · 차번호 */
    type: string;
    plate: string;
};

const createMember = (key: number, name: string): EntryMember => ({
    key,
    name,
    type: "",
    plate: "",
});

/** 일정의 Team member. 「외주2명」처럼 이름 없이 적은 사람도 한 칸씩 둔다 */
// eslint-disable-next-line react-refresh/only-export-components
export function getEntryMembers(row: ScheduleFormRow | null): EntryMember[] {
    const team = getScheduleTeam(row?.teamMember ?? "");
    const all = [...team.names, ...Array.from({ length: team.unnamed }, () => "")];
    return (all.length > 0 ? all : [""]).map((name, index) => createMember(index, name));
}

type HyundaiEntryMembersProps = {
    row: ScheduleFormRow | null;
    members: EntryMember[];
    onMembersChange: Dispatch<SetStateAction<EntryMember[]>>;
    vehicles: FormVehicle[];
    /** 차량을 아직 불러오는 중 */
    loading: boolean;
    /** 고를 수 있는 이름 */
    names: string[];
};

/** 공사출입인원. 사람마다 차량을 배정하고 성명 · 차종 · 차번호를 복사한다 */
export default function HyundaiEntryMembers({
    row,
    members,
    onMembersChange,
    vehicles,
    loading,
    names,
}: HyundaiEntryMembersProps) {
    const scheduled = useMemo(
        () => matchScheduleVehicles(row?.car ?? "", vehicles),
        [row, vehicles]
    );
    const options = useMemo(() => getVehicleOptions(vehicles, scheduled), [vehicles, scheduled]);

    const edit = (key: number, change: Partial<EntryMember>) =>
        onMembersChange((prev) =>
            prev.map((member) => (member.key === key ? { ...member, ...change } : member))
        );

    return (
        // 이름 목록이 카드 밖으로 펼쳐진다
        <SectionCard title={`공사출입인원 ${members.length}명`} className="!overflow-visible">
            <ul className="flex flex-col gap-3">
                {members.map((member, index) => {
                    const { key, name } = member;
                    const group = `출입자 ${index + 1}`;
                    const vehicleId =
                        member.vehicleId ?? getDefaultVehicle(name, scheduled)?.id ?? "";
                    const { type, plate } =
                        vehicleId === VEHICLE_CUSTOM
                            ? member
                            : (vehicles.find(({ id }) => id === vehicleId) ?? { type: "", plate: "" });
                    // 차종이나 차번호를 고치면 그 값으로 「직접 입력」이 된다
                    const editVehicle = (change: { type?: string; plate?: string }) =>
                        edit(key, { vehicleId: VEHICLE_CUSTOM, type, plate, ...change });
                    return (
                        <li key={key} className="rounded-xl border border-gray-200 p-4">
                            <div className="mb-2 flex min-h-8 items-center justify-between">
                                <span className="text-sm font-semibold text-gray-900">{group}</span>
                                {members.length > 1 ? (
                                    <button
                                        type="button"
                                        aria-label={`${group} 빼기`}
                                        title="빼기"
                                        onClick={() =>
                                            onMembersChange((prev) =>
                                                prev.filter((item) => item.key !== key)
                                            )
                                        }
                                        className="-mr-2 flex h-10 w-10 shrink-0 items-center justify-center text-gray-400 hover:text-gray-700"
                                    >
                                        <IconClose className="h-4 w-4" />
                                    </button>
                                ) : null}
                            </div>
                            <div className="grid items-start gap-4 md:grid-cols-2 md:gap-x-6 xl:grid-cols-4">
                                <FormCopyField
                                    group={group}
                                    label="성명"
                                    value={name}
                                    onChange={(next) => edit(key, { name: next })}
                                    names={names}
                                />
                                <Select
                                    label="차량 배정"
                                    aria-label={`${group} 차량 배정`}
                                    fullWidth
                                    value={vehicleId}
                                    placeholder="차량 선택"
                                    options={options}
                                    onChange={(next) =>
                                        edit(key, { vehicleId: next, type: "", plate: "" })
                                    }
                                    error={!loading && !vehicleId ? "차량을 선택하세요." : undefined}
                                />
                                <FormCopyField
                                    group={group}
                                    label="차종"
                                    value={type}
                                    onChange={(next) => editVehicle({ type: next })}
                                />
                                <FormCopyField
                                    group={group}
                                    label="차번호"
                                    value={plate}
                                    onChange={(next) => editVehicle({ plate: next })}
                                />
                            </div>
                        </li>
                    );
                })}
            </ul>
            <Button
                type="button"
                variant="outline"
                fullWidth
                icon={<IconPlus className="h-4 w-4" />}
                onClick={() =>
                    onMembersChange((prev) => [
                        ...prev,
                        createMember(Math.max(...prev.map(({ key }) => key)) + 1, ""),
                    ])
                }
            >
                인원 추가
            </Button>
        </SectionCard>
    );
}
