-- 차량 담당자 알림을 한 번씩만 보내기 위한 표시.
-- 주행거리 최신화 필요, 엔진오일 교체 필요가 다시 생기면 값을 비우고 다시 보낸다.

alter table public.vehicles
    add column if not exists km_stale_alert_key text,
    add column if not exists oil_change_alert_key text;
