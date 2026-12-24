export const PATHS = {
    dashboard: "/dashboard",
    board: "/board",
    boardCreate: "/board/create",
    boardView: (id: string) => `/board/${id}`,
    boardEdit: (id: string) => `/board/${id}/edit`,
    scheduleList: "/schedule",
    scheduleCreate: "/schedule/create",
    schedulePersonal: "/schedule/personal",
    /** 일정 등록 > 양식 작성 (hyundai · hanwha · unipass) */
    scheduleForm: (key: string, rowKey?: string | null) =>
        `/schedule/forms/${key}${rowKey ? `?row=${rowKey}` : ""}`,
    reportList: "/report",
    reportCreate: "/reportcreate",
    invoice: "/invoice",
    invoiceDrafts: "/invoice/drafts",
    invoiceCreate: "/invoice/create",
    tbmList: "/tbm",
    tbmCreate: "/tbm/create",
    workload: "/workload",
    expenseTeam: "/expense/member",
    expensePersonal: "/expense",
    /** 공무팀 법인카드 내역 (공무팀 admin 만) */
    expenseCorporateCard: "/expense/corporate-card",
    materialsList: "/materials",
    materialsCreate: "/materials/create",
    /** 자재(구매·가공) > 알림 관리 (공무팀 admin 만) */
    materialsNotifications: "/materials/notifications",
    /** 공구·자재 관리 > 재고 현황 (공장·작업팀 통합) */
    materialsStatus: "/materials/status",
    /** 공구·자재 관리 > 이동 이력 */
    materialsTransferHistory: "/materials/transfer-history",
    /** @deprecated 통합 경로로 리다이렉트 */
    materialsStatusFactory: "/materials/status/factory",
    /** @deprecated 통합 경로로 리다이렉트 */
    materialsStatusWorkteam: "/materials/status/workteam",
    /** @deprecated workteam → 통합 경로 */
    materialsStatusUlsan: "/materials/status/ulsan",
    vacation: "/vacation",
    members: "/members",
    vehicles: "/vehicles",
} as const;
