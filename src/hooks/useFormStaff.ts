import { useEffect, useMemo, useState } from "react";
import { useWorkReportStore } from "../store/workReportStore";

export type FormStaff = {
    /** 그 부서의 이름 목록 */
    namesOf: (department: "공사팀" | "공무팀") => string[];
    /** 이름이 같은 직원. 없거나 여러 명이면 빈 값 (등록된 서명을 불러오지 않는다) */
    idOf: (name: string) => string;
    loaded: boolean;
    failed: boolean;
    reload: () => Promise<void>;
};

/** 양식에 넣을 사람을 고르기 위한 직원 명단 */
export function useFormStaff(): FormStaff {
    const allStaff = useWorkReportStore((state) => state.allStaff);
    const fetchAllStaff = useWorkReportStore((state) => state.fetchAllStaff);
    const [loaded, setLoaded] = useState(false);

    const reload = async () => {
        setLoaded(false);
        await fetchAllStaff();
        setLoaded(true);
    };

    useEffect(() => {
        void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const members = useMemo(
        () =>
            allStaff
                .map(({ id, name, department }) => ({ id, name: name.trim(), department }))
                // 「★공사팀★」 같은 공용 계정은 사람이 아니다
                .filter(({ name }) => name && !name.includes("★")),
        [allStaff]
    );

    return useMemo(
        () => ({
            namesOf: (department) => [
                ...new Set(
                    members
                        .filter((member) => member.department === department)
                        .map((member) => member.name)
                ),
            ],
            idOf: (name) => {
                const matches = members.filter((member) => member.name === name.trim());
                return matches.length === 1 ? matches[0].id : "";
            },
            loaded,
            failed: loaded && members.length === 0,
            reload,
        }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [members, loaded]
    );
}
