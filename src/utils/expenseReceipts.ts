/**
 * 지출 > 영수증 등록 (목업) 을 볼 수 있는 사람: 공무팀 admin 만.
 * 사이드바 메뉴를 숨기고(useSidebarMenuItems), 주소로 들어와도 돌려보낸다(ExpenseReceiptPage).
 * 목업이라 DB 쪽 차단은 없다 — 실제 저장을 붙일 때 DB 권한도 같이 정한다.
 */
export function canUseExpenseReceipts(isAdmin: boolean, department: string | null | undefined): boolean {
    return isAdmin && department === "공무팀";
}
