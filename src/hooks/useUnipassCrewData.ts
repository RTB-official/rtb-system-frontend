import { useCallback, useEffect, useState } from "react";
import {
    fetchSavedCrew,
    fetchStaffCrewInfo,
    type SavedCrew,
    type StaffCrewInfo,
} from "../lib/unipassCrew";

/** 유니패스에 불러와 쓰는 직원 정보와 저장된 승선자 */
export function useUnipassCrewData() {
    const [staffInfo, setStaffInfo] = useState<Record<string, StaffCrewInfo>>({});
    const [saved, setSaved] = useState<SavedCrew[]>([]);
    const [loading, setLoading] = useState(true);
    const [errors, setErrors] = useState<string[]>([]);

    const reloadSaved = useCallback(async () => setSaved(await fetchSavedCrew()), []);

    const reload = useCallback(async () => {
        setLoading(true);
        // 하나를 불러오지 못해도 나머지는 쓴다
        const results = await Promise.allSettled([
            fetchStaffCrewInfo().then(setStaffInfo),
            reloadSaved(),
        ]);
        setErrors(
            results.flatMap((result) =>
                result.status === "rejected"
                    ? [result.reason instanceof Error ? result.reason.message : "불러오지 못했습니다."]
                    : []
            )
        );
        setLoading(false);
    }, [reloadSaved]);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { staffInfo, saved, loading, errors, reload, reloadSaved };
}
