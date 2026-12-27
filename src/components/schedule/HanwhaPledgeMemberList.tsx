import type { FormVehicle } from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import Select from "../common/Select";
import { IconClose, IconPlus } from "../icons/Icons";

export type PledgeMemberItem = {
    key: string;
    name: string;
    phone: string;
    vehicleId: string;
    /** 이 사람 서류에서 비어 있는 것 (「연락처」 「차량」) */
    missing: string[];
};

/** 차량 목록에 더하는 항목 */
// eslint-disable-next-line react-refresh/only-export-components
export const VEHICLE_NONE = "none";
// eslint-disable-next-line react-refresh/only-export-components
export const VEHICLE_CUSTOM = "custom";

/** 일정의 차량을 먼저, 나머지를 그 아래에 둔다 */
// eslint-disable-next-line react-refresh/only-export-components
export function getVehicleOptions(vehicles: FormVehicle[], scheduled: FormVehicle[]) {
    const isScheduled = (vehicle: FormVehicle) => scheduled.some(({ id }) => id === vehicle.id);
    return [
        ...scheduled,
        ...vehicles.filter((vehicle) => !isScheduled(vehicle)),
    ]
        .map(({ id, type, plate }) => ({ value: id, label: `${plate} ${type}` }))
        .concat([
            { value: VEHICLE_CUSTOM, label: "직접 입력" },
            { value: VEHICLE_NONE, label: "차량 없음" },
        ]);
}

type HanwhaPledgeMemberListProps = {
    members: PledgeMemberItem[];
    selectedKey: string;
    vehicleOptions: { value: string; label: string }[];
    onSelect: (key: string) => void;
    onVehicleChange: (key: string, vehicleId: string) => void;
    onAdd: () => void;
    onRemove: (key: string) => void;
};

/** 서약서를 만들 사람들. 누르면 그 사람의 서류가 미리보기에 나온다. */
export default function HanwhaPledgeMemberList({
    members,
    selectedKey,
    vehicleOptions,
    onSelect,
    onVehicleChange,
    onAdd,
    onRemove,
}: HanwhaPledgeMemberListProps) {
    return (
        <div className="flex flex-col gap-2">
            <ul className="flex flex-col gap-2">
                {members.map((member) => {
                    const selected = member.key === selectedKey;
                    const name = member.name.trim() || "이름 없음";
                    return (
                        <li
                            key={member.key}
                            className={`rounded-xl border p-2 ${
                                selected ? "border-gray-800 bg-gray-50" : "border-gray-200 bg-white"
                            }`}
                        >
                            <div className="flex items-center">
                                <button
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => onSelect(member.key)}
                                    className="flex min-h-10 min-w-0 flex-1 flex-wrap items-baseline gap-x-2 px-2 py-1 text-left"
                                >
                                    <span className="text-base font-semibold text-gray-900">{name}</span>
                                    <span className="text-sm text-gray-500">{member.phone}</span>
                                    {member.missing.length > 0 ? (
                                        <span className="text-sm text-red-500">
                                            {member.missing.join(" · ")} 필요
                                        </span>
                                    ) : null}
                                </button>
                                {members.length > 1 ? (
                                    <button
                                        type="button"
                                        aria-label={`${name} 빼기`}
                                        title="빼기"
                                        onClick={() => onRemove(member.key)}
                                        className="flex h-10 w-10 shrink-0 items-center justify-center text-gray-400 hover:text-gray-700"
                                    >
                                        <IconClose className="h-4 w-4" />
                                    </button>
                                ) : null}
                            </div>
                            <Select
                                fullWidth
                                size="sm"
                                aria-label={`${name} 차량`}
                                value={member.vehicleId}
                                placeholder="차량 선택"
                                options={vehicleOptions}
                                onChange={(vehicleId) => onVehicleChange(member.key, vehicleId)}
                            />
                        </li>
                    );
                })}
            </ul>
            <Button
                type="button"
                variant="outline"
                fullWidth
                icon={<IconPlus className="h-4 w-4" />}
                onClick={onAdd}
            >
                인원 추가
            </Button>
        </div>
    );
}
