-- 자재(구매·가공) > 알림 관리: 금액대별로 알림을 받을 공무팀 직원
--
--   1. user_is_gongmu_admin()                    관리할 수 있는 사람인지 (공무팀 admin)
--   2. material_purchase_notify_recipients       금액대 · 받는 사람
--
-- 금액대(tier)
--   mid  : 10만 원 초과 30만 원 미만
--   high : 30만 원 이상
--
-- 받는 사람은 공무팀 직원만 넣을 수 있다. 보기 · 넣기 · 빼기 모두 공무팀 admin 만.
-- 실제 발송(카카오 알림톡)은 아직 없다. 발송 서버 함수는 service_role 로 이 표를 읽는다.

-- 1. 관리할 수 있는 사람 -----------------------------------------------------------
create or replace function public.user_is_gongmu_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles pr
    where pr.id = auth.uid()
      and pr.role = 'admin'
      and pr.department = '공무팀'
  );
$$;

comment on function public.user_is_gongmu_admin() is '공무팀 admin 인지';

revoke all on function public.user_is_gongmu_admin() from public, anon;
grant execute on function public.user_is_gongmu_admin() to authenticated;

-- 2. 금액대별 받는 사람 -----------------------------------------------------------
create table if not exists public.material_purchase_notify_recipients (
    tier text not null,
    user_id uuid not null references public.profiles (id) on delete cascade,
    created_by uuid references public.profiles (id) on delete set null default auth.uid(),
    created_at timestamptz not null default now(),
    constraint material_purchase_notify_recipients_pkey primary key (tier, user_id),
    constraint material_purchase_notify_recipients_tier_check check (tier in ('mid', 'high'))
);

comment on table public.material_purchase_notify_recipients is
  '자재(구매·가공) 금액대별 알림 받는 사람. mid = 10만 원 초과 30만 원 미만, high = 30만 원 이상';

alter table public.material_purchase_notify_recipients enable row level security;

drop policy if exists material_purchase_notify_recipients_select on public.material_purchase_notify_recipients;
create policy material_purchase_notify_recipients_select
    on public.material_purchase_notify_recipients
    for select to authenticated
    using (public.user_is_gongmu_admin());

-- 넣는 사람도 공무팀 admin, 넣어지는 사람은 공무팀 직원만
drop policy if exists material_purchase_notify_recipients_insert on public.material_purchase_notify_recipients;
create policy material_purchase_notify_recipients_insert
    on public.material_purchase_notify_recipients
    for insert to authenticated
    with check (
        public.user_is_gongmu_admin()
        and exists (
            select 1 from public.profiles pr
            where pr.id = material_purchase_notify_recipients.user_id and pr.department = '공무팀'
        )
    );

drop policy if exists material_purchase_notify_recipients_delete on public.material_purchase_notify_recipients;
create policy material_purchase_notify_recipients_delete
    on public.material_purchase_notify_recipients
    for delete to authenticated
    using (public.user_is_gongmu_admin());

revoke all on public.material_purchase_notify_recipients from public, anon, authenticated;
grant select, insert, delete on public.material_purchase_notify_recipients to authenticated;

-- 되돌리기
--   drop table if exists public.material_purchase_notify_recipients;
--   drop function if exists public.user_is_gongmu_admin();
