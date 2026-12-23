-- 알림 관리 금액대 mid 의 아래 경계를 「10만 원 초과」에서 「10만 원 이상」으로 바로잡는다 (2026-12-18 사용자 결정)
-- 표 · 데이터는 그대로다. 표 설명만 바꾼다. 실제 금액 판정은 발송 서버 함수를 만들 때 이 기준을 따른다.
comment on table public.material_purchase_notify_recipients is
  '자재(구매·가공) 금액대별 알림 받는 사람. mid = 10만 원 이상 30만 원 미만, high = 30만 원 이상';

-- 되돌리기
--   comment on table public.material_purchase_notify_recipients is
--     '자재(구매·가공) 금액대별 알림 받는 사람. mid = 10만 원 초과 30만 원 미만, high = 30만 원 이상';
