-- 일정 등록 > 양식 작성: 양식에 적는 바깥 담당자 · 감독의 이름과 번호
--
--   hanwha_manager  한화엔진 담당자 (「ooo 담당자님(번호)」)
--   supervisor      감독 (일정의 Customer 오른쪽 이름. 「ooo 감독님(번호)」)
--
-- 같은 구분에서 이름은 하나만 둔다. 같은 이름으로 다시 저장하면 번호가 바뀐다.
-- 양식 작성 화면이 admin 만 열 수 있으므로 보기 · 넣기 · 고치기 · 지우기 모두 admin 만.

create table if not exists public.schedule_form_contacts (
    id uuid primary key default gen_random_uuid(),
    role text not null,
    name text not null,
    phone text not null,
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_by uuid references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    constraint schedule_form_contacts_role_name_key unique (role, name),
    constraint schedule_form_contacts_role_check check (role in ('hanwha_manager', 'supervisor')),
    constraint schedule_form_contacts_name_check check (char_length(btrim(name)) between 1 and 40),
    -- 모든 번호는 - 로 나눈다
    constraint schedule_form_contacts_phone_check check (phone ~ '^[0-9]{2,4}(-[0-9]{3,4})?-[0-9]{4}$')
);

comment on table public.schedule_form_contacts is '일정 양식 작성: 담당자 · 감독의 이름과 번호';

create or replace function public.schedule_form_contacts_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(new.name);
  new.updated_at := now();
  -- SQL 편집기에서 넣을 때는 로그인한 사람이 없다
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := auth.uid();
  else
    new.id := old.id;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

revoke all on function public.schedule_form_contacts_stamp() from public, anon, authenticated;

-- 구분 · 이름 · 번호가 바뀔 때만 찍는다. 구성원을 지워 created_by · updated_by 가 비워질 때는 끼어들지 않는다
drop trigger if exists schedule_form_contacts_stamp on public.schedule_form_contacts;
create trigger schedule_form_contacts_stamp
    before insert or update of role, name, phone on public.schedule_form_contacts
    for each row execute function public.schedule_form_contacts_stamp();

alter table public.schedule_form_contacts enable row level security;

drop policy if exists schedule_form_contacts_admin on public.schedule_form_contacts;
create policy schedule_form_contacts_admin
    on public.schedule_form_contacts
    for all to authenticated
    using ((select public.is_profile_admin()))
    with check ((select public.is_profile_admin()));

revoke all on public.schedule_form_contacts from public, anon, authenticated;
grant select, insert, delete, update (role, name, phone) on public.schedule_form_contacts to authenticated;

-- 되돌리기:
--   drop table public.schedule_form_contacts;
--   drop function public.schedule_form_contacts_stamp();
