import { useCallback, useEffect, useState } from "react";
import { fetchFormVehicles, fetchStaffPhones, type FormVehicle } from "../lib/scheduleFormContacts";

/** 직원 연락처(직원 id → 휴대폰 번호)와 회사 차량 */
export function useStaffAndVehicles() {
    const [phones, setPhones] = useState<Record<string, string>>({});
    const [vehicles, setVehicles] = useState<FormVehicle[]>([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    const reload = useCallback(async () => {
        setLoading(true);
        // 하나를 못 불러와도 나머지는 쓴다
        const results = await Promise.allSettled([
            fetchStaffPhones().then(setPhones),
            fetchFormVehicles().then(setVehicles),
        ]);
        const errors = results.flatMap((result) =>
            result.status === "rejected" ? [result.reason] : []
        );
        if (errors.length > 0) console.error("직원 연락처 · 차량 조회 실패:", ...errors);
        setFailed(errors.length > 0);
        setLoading(false);
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { phones, vehicles, loading, failed, reload };
}
