/**
 * 지출 > 공무팀 법인카드 내역을 쓸 수 있는 사람: 공무팀 admin 만.
 * 사이드바 메뉴를 숨기고(useSidebarMenuItems), 주소로 들어와도 돌려보낸다(CorporateCardPage).
 * DB 도 같은 기준으로 막는다: public.user_can_use_corporate_card()
 *   (supabase/migrations/20261210090000_corporate_card_expenses.sql)
 */
export function canUseCorporateCard(isAdmin: boolean, department: string | null | undefined): boolean {
    return isAdmin && department === "공무팀";
}
