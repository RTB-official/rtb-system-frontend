import { useState } from "react";
import { useFormStaff } from "../../hooks/useFormStaff";
import { useHanwhaPledgeData } from "../../hooks/useHanwhaPledgeData";
import Tabs from "../common/Tabs";
import HanwhaSafetyPledgeForm from "./HanwhaSafetyPledgeForm";
import HanwhaWorkRequestForm from "./HanwhaWorkRequestForm";
import type { ScheduleFormRow } from "./scheduleFormHandoff";

const HANWHA_DOCUMENTS = [
    { value: "pledge", label: "안전수칙 준수 서약서" },
    { value: "request", label: "내방 작업신청서" },
];

/** 한화 양식 2가지. 직원 명단과 연락처를 함께 쓴다. */
export default function HanwhaForms({ row }: { row: ScheduleFormRow | null }) {
    const [active, setActive] = useState("pledge");
    const staff = useFormStaff();
    const data = useHanwhaPledgeData();

    return (
        <>
            <div className="overflow-x-auto">
                <Tabs
                    items={HANWHA_DOCUMENTS}
                    value={active}
                    onChange={setActive}
                    className="w-max min-w-full whitespace-nowrap"
                />
            </div>
            {/* 탭을 옮겨도 고친 내용이 남도록 감추기만 한다 */}
            <div hidden={active !== "pledge"}>
                <HanwhaSafetyPledgeForm row={row} staff={staff} data={data} />
            </div>
            <div hidden={active !== "request"}>
                <HanwhaWorkRequestForm row={row} staff={staff} data={data} />
            </div>
        </>
    );
}
