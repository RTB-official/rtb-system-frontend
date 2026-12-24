import { useState } from "react";
import {
    getScheduleLeaderName,
    type ScheduleFormRow,
} from "../components/schedule/scheduleFormHandoff";
import type { FormStaff } from "./useFormStaff";

export type ScheduleFormLeader = {
    /** 양식에 적을 이름. 직접 고칠 수 있다 */
    name: string;
    setName: (name: string) => void;
    /** 이름이 같은 직원. 없거나 여러 명이면 빈 값 */
    id: string;
    staff: FormStaff;
};

/** 양식의 책임자. 기본값은 일정의 책임자(Team member 의 첫 사람)이고 직접 고칠 수 있다. */
export function useScheduleFormLeader(
    row: ScheduleFormRow | null,
    staff: FormStaff
): ScheduleFormLeader {
    const [name, setName] = useState(() => getScheduleLeaderName(row?.teamMember ?? ""));
    return { name, setName, id: staff.idOf(name), staff };
}
