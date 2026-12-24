import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { PATHS } from "../utils/paths";
import { UserPermissions } from "./useUser";

interface MenuItem {
    label: string;
    to: string;
}

/**
 * 사이드바 메뉴 아이템 생성 로직
 */
export function useSidebarMenuItems(
    stablePermissions: UserPermissions,
    isReportEditRoute: boolean,
    location: ReturnType<typeof useLocation>,
    /** 공무팀 admin 인지 (utils/corporateCard). 법인카드 내역 · 자재 알림 관리 메뉴를 이 사람에게만 보인다 */
    showCorporateCard = false
) {
    const scheduleSubMenuItems = useMemo<MenuItem[]>(() => {
        const items: MenuItem[] = [{ label: "일정 목록", to: PATHS.scheduleList }];
        if (stablePermissions.isAdmin) {
            items.push({ label: "개인 일정", to: PATHS.schedulePersonal });
            items.push({ label: "일정 등록", to: PATHS.scheduleCreate });
        }
        return items;
    }, [stablePermissions.isAdmin]);

    const reportSubMenuItems = useMemo<MenuItem[]>(
        () => [
            { label: "보고서 목록", to: PATHS.reportList },
            {
                label: isReportEditRoute ? "보고서 작성(수정)" : "보고서 작성",
                to: isReportEditRoute ? `${location.pathname}${location.search}` : PATHS.reportCreate,
            },
        ],
        [isReportEditRoute, location.pathname, location.search]
    );

    const tbmSubMenuItems = useMemo<MenuItem[]>(
        () => [
            { label: "TBM 목록", to: PATHS.tbmList },
            { label: "TBM 작성", to: PATHS.tbmCreate },
        ],
        []
    );

    // 권한별 지출관리 서브메뉴 (role 기준: admin/staff, CEO는 admin과 동일)
    const expenseSubMenuItems = useMemo<MenuItem[]>(() => {
        if (stablePermissions.isCEO || stablePermissions.isAdmin) {
            const items: MenuItem[] = [
                { label: "개인 지출 기록", to: PATHS.expensePersonal },
                { label: "구성원 지출 관리", to: PATHS.expenseTeam },
            ];
            if (showCorporateCard) items.push({ label: "공무팀 법인카드 내역", to: PATHS.expenseCorporateCard });
            return items;
        }
        if (stablePermissions.isStaff) {
            return [{ label: "개인 지출 기록", to: PATHS.expensePersonal }];
        }
        return [];
    }, [stablePermissions.isCEO, stablePermissions.isAdmin, stablePermissions.isStaff, showCorporateCard]);

    const materialsSubMenuItems = useMemo<MenuItem[]>(() => {
        const items: MenuItem[] = [
            { label: "목록", to: PATHS.materialsList },
            { label: "등록", to: PATHS.materialsCreate },
        ];
        if (showCorporateCard) items.push({ label: "알림 관리", to: PATHS.materialsNotifications });
        return items;
    }, [showCorporateCard]);

    const materialsStatusSubMenuItems = useMemo<MenuItem[]>(
        () => [
            { label: "보유 현황", to: PATHS.materialsStatus },
            { label: "이동 이력", to: PATHS.materialsTransferHistory },
        ],
        []
    );

    const invoiceSubMenuItems = useMemo<MenuItem[]>(
        () => [
            { label: "보고서", to: PATHS.invoice },
            { label: "저장 목록", to: PATHS.invoiceDrafts },
        ],
        []
    );

    return {
        scheduleSubMenuItems,
        reportSubMenuItems,
        tbmSubMenuItems,
        expenseSubMenuItems,
        materialsSubMenuItems,
        materialsStatusSubMenuItems,
        invoiceSubMenuItems,
    };
}
