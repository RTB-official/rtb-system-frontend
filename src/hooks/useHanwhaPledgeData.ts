import { useCallback, useEffect, useState } from "react";
import {
    fetchFormContacts,
    fetchFormVehicles,
    fetchStaffPhones,
    type FormContact,
    type FormVehicle,
} from "../lib/scheduleFormContacts";

/** 한화 양식에 불러와 쓰는 직원 연락처 · 차량 · 저장된 담당자 */
export function useHanwhaPledgeData() {
    const [phones, setPhones] = useState<Record<string, string>>({});
    const [vehicles, setVehicles] = useState<FormVehicle[]>([]);
    const [contacts, setContacts] = useState<FormContact[]>([]);
    const [loading, setLoading] = useState(true);
    const [errors, setErrors] = useState<string[]>([]);
    /** 직원 연락처만 쓰는 양식에 보여 줄 오류 */
    const [phoneError, setPhoneError] = useState("");

    const reloadContacts = useCallback(async () => setContacts(await fetchFormContacts()), []);

    const reload = useCallback(async () => {
        setLoading(true);
        // 하나를 못 불러와도 나머지는 쓴다
        const results = await Promise.allSettled([
            fetchStaffPhones().then(setPhones),
            fetchFormVehicles().then(setVehicles),
            reloadContacts(),
        ]);
        const messages = results.map((result) =>
            result.status === "fulfilled"
                ? ""
                : result.reason instanceof Error
                  ? result.reason.message
                  : "불러오지 못했습니다."
        );
        setErrors(messages.filter(Boolean));
        setPhoneError(messages[0]);
        setLoading(false);
    }, [reloadContacts]);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { phones, vehicles, contacts, loading, errors, phoneError, reload, reloadContacts };
}

export type HanwhaFormData = ReturnType<typeof useHanwhaPledgeData>;
