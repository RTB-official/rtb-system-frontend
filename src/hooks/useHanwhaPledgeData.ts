import { useCallback, useEffect, useState } from "react";
import {
    fetchFormContacts,
    fetchFormVehicles,
    fetchStaffPhones,
    type FormContact,
    type FormVehicle,
} from "../lib/scheduleFormContacts";

/** 서약서에 불러와 쓰는 직원 연락처 · 차량 · 저장된 담당자 */
export function useHanwhaPledgeData() {
    const [phones, setPhones] = useState<Record<string, string>>({});
    const [vehicles, setVehicles] = useState<FormVehicle[]>([]);
    const [contacts, setContacts] = useState<FormContact[]>([]);
    const [loading, setLoading] = useState(true);
    const [errors, setErrors] = useState<string[]>([]);

    const reloadContacts = useCallback(async () => setContacts(await fetchFormContacts()), []);

    const reload = useCallback(async () => {
        setLoading(true);
        // 하나를 못 불러와도 나머지는 쓴다
        const results = await Promise.allSettled([
            fetchStaffPhones().then(setPhones),
            fetchFormVehicles().then(setVehicles),
            reloadContacts(),
        ]);
        setErrors(
            results.flatMap((result) =>
                result.status === "rejected"
                    ? [result.reason instanceof Error ? result.reason.message : "불러오지 못했습니다."]
                    : []
            )
        );
        setLoading(false);
    }, [reloadContacts]);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { phones, vehicles, contacts, loading, errors, reload, reloadContacts };
}
