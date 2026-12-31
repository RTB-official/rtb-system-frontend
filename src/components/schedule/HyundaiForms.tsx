import { useState } from "react";
import { useLeaderSignature } from "../../hooks/useFormSignature";
import { useFormStaff } from "../../hooks/useFormStaff";
import { useScheduleFormLeader } from "../../hooks/useScheduleFormLeader";
import { getLocalScheduleDate } from "../../lib/scheduleApi";
import Tabs from "../common/Tabs";
import HyundaiRiskAssessmentForm from "./HyundaiRiskAssessmentForm";
import HyundaiSafetyPledgeForm from "./HyundaiSafetyPledgeForm";
import HyundaiSecurityPledgeForm from "./HyundaiSecurityPledgeForm";
import HyundaiWorkApplicationForm from "./HyundaiWorkApplicationForm";
import type { ScheduleFormRow } from "./scheduleFormHandoff";

const HYUNDAI_DOCUMENTS = [
    { value: "pledge", label: "보안서약서" },
    { value: "safety", label: "안전작업이행각서" },
    { value: "risk", label: "비일상작업 위험성평가" },
    { value: "application", label: "공사 신청" },
];

/** 현대 양식들. 한 화면에서 골라 하나씩 만든다. 책임자 · 서명 · 작성일은 함께 쓴다. */
export default function HyundaiForms({ row }: { row: ScheduleFormRow | null }) {
    const [active, setActive] = useState("pledge");
    /** 위험성평가는 서명을, 공사 신청은 연락처를 불러오므로 처음 열 때 만든다 */
    const [riskOpened, setRiskOpened] = useState(false);
    const [applicationOpened, setApplicationOpened] = useState(false);
    const staff = useFormStaff();
    const leader = useScheduleFormLeader(row, staff);
    const leaderSignature = useLeaderSignature(leader);
    const [date, setDate] = useState(() => getLocalScheduleDate());
    const shared = { leader, leaderSignature, date, onDateChange: setDate };

    return (
        <>
            <div className="overflow-x-auto">
                <Tabs
                    items={HYUNDAI_DOCUMENTS}
                    value={active}
                    onChange={(value) => {
                        setActive(value);
                        if (value === "risk") setRiskOpened(true);
                        if (value === "application") setApplicationOpened(true);
                    }}
                    className="w-max min-w-full whitespace-nowrap"
                />
            </div>
            {/* 탭을 옮겨도 고친 내용이 남도록 감추기만 한다 */}
            <div hidden={active !== "pledge"}>
                <HyundaiSecurityPledgeForm {...shared} />
            </div>
            <div hidden={active !== "safety"}>
                <HyundaiSafetyPledgeForm row={row} {...shared} />
            </div>
            {riskOpened ? (
                <div hidden={active !== "risk"}>
                    <HyundaiRiskAssessmentForm
                        row={row}
                        staff={staff}
                        leaderSignature={leaderSignature}
                        date={date}
                        onDateChange={setDate}
                    />
                </div>
            ) : null}
            {applicationOpened ? (
                <div hidden={active !== "application"} className="space-y-4">
                    <HyundaiWorkApplicationForm row={row} leader={leader} />
                </div>
            ) : null}
        </>
    );
}
