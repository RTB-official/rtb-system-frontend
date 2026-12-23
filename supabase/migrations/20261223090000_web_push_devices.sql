-- 웹 푸시: 알림을 받을 기기 등록 (자재(구매·가공) > 알림 관리에서 쓴다)
--
--   1. web_push_devices                         기기별 알림 주소
--   2. register_web_push_device(...)            지금 쓰는 기기를 내 것으로 등록
--   3. unregister_web_push_device(...)          지금 쓰는 기기 등록 풀기
--   4. web_push_device_registered(...)          지금 쓰는 기기가 내 것으로 등록됐는지
--   5. gongmu_web_push_device_status()          공무팀 직원별 등록 기기 이름 (공무팀 admin 만)
--
-- 알림 주소(endpoint)와 키는 그 기기로 알림을 보낼 때 쓰는 값이라 화면에서 직접 읽지 못하게 한다.
-- 표에는 아무 권한도 주지 않고 위 함수로만 다룬다. 발송 서버 함수는 service_role 로 읽는다.

-- 1. 기기별 알림 주소 --------------------------------------------------------------
create table if not exists public.web_push_devices (
    id uuid not null default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    endpoint text not null,
    p256dh text not null,
    auth text not null,
    label text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint web_push_devices_pkey primary key (id),
    constraint web_push_devices_endpoint_key unique (endpoint)
);

create index if not exists web_push_devices_user_id_idx on public.web_push_devices (user_id);

comment on table public.web_push_devices is '웹 푸시 알림을 받을 기기. 함수와 service_role 로만 다룬다';

alter table public.web_push_devices enable row level security;
revoke all on public.web_push_devices from public, anon, authenticated;
grant select, delete on public.web_push_devices to service_role;

-- 2. 등록 --------------------------------------------------------------------------
-- 같은 기기를 다른 사람이 로그인해서 등록하면 주인이 바뀐다 (알림이 앞사람 것으로 가지 않게).
-- 한 사람이 10대를 넘기면 오래된 것부터 지운다.
create or replace function public.register_web_push_device(
    p_endpoint text,
    p_p256dh text,
    p_auth text,
    p_label text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user uuid := auth.uid();
begin
    if v_user is null then
        raise exception '로그인이 필요합니다.' using errcode = '42501';
    end if;

    -- 서버가 이 주소로 요청을 보내므로 브라우저 회사의 알림 서버 주소만 받는다
    if p_endpoint is null
       or length(p_endpoint) > 1000
       or p_endpoint !~ '^https://(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/' then
        raise exception '지원하지 않는 브라우저입니다.' using errcode = '22023';
    end if;
    if coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{80,100}$'
       or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{16,40}$' then
        raise exception '기기 등록 정보가 올바르지 않습니다.' using errcode = '22023';
    end if;

    insert into public.web_push_devices as d (user_id, endpoint, p256dh, auth, label)
    values (v_user, p_endpoint, p_p256dh, p_auth, left(coalesce(p_label, ''), 60))
    on conflict (endpoint) do update
        set user_id = excluded.user_id,
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            label = excluded.label,
            created_at = case when d.user_id = excluded.user_id then d.created_at else now() end,
            updated_at = now();

    delete from public.web_push_devices
    where id in (
        select x.id from public.web_push_devices x
        where x.user_id = v_user
        order by x.updated_at desc, x.id
        offset 10
    );
end;
$$;

-- 3. 등록 풀기 ----------------------------------------------------------------------
create or replace function public.unregister_web_push_device(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
    delete from public.web_push_devices
    where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- 4. 이 기기가 내 것으로 등록됐는지 ---------------------------------------------------
create or replace function public.web_push_device_registered(p_endpoint text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.web_push_devices
        where endpoint = p_endpoint and user_id = auth.uid()
    );
$$;

-- 5. 공무팀 직원별 등록 기기 이름 (주소 · 키는 내보내지 않는다) ---------------------------
create or replace function public.gongmu_web_push_device_status()
returns table (user_id uuid, label text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
    select d.user_id, d.label, d.created_at
    from public.web_push_devices d
    join public.profiles pr on pr.id = d.user_id
    where public.user_is_gongmu_admin() and pr.department = '공무팀'
    order by d.created_at;
$$;

revoke all on function public.register_web_push_device(text, text, text, text) from public, anon;
revoke all on function public.unregister_web_push_device(text) from public, anon;
revoke all on function public.web_push_device_registered(text) from public, anon;
revoke all on function public.gongmu_web_push_device_status() from public, anon;
grant execute on function public.register_web_push_device(text, text, text, text) to authenticated;
grant execute on function public.unregister_web_push_device(text) to authenticated;
grant execute on function public.web_push_device_registered(text) to authenticated;
grant execute on function public.gongmu_web_push_device_status() to authenticated;

-- 되돌리기 (등록된 기기가 모두 지워진다)
--   drop function if exists public.gongmu_web_push_device_status();
--   drop function if exists public.web_push_device_registered(text);
--   drop function if exists public.unregister_web_push_device(text);
--   drop function if exists public.register_web_push_device(text, text, text, text);
--   drop table if exists public.web_push_devices;
