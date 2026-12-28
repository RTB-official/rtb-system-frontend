-- 일정 등록 > 양식 작성 > 유니패스: 우리 직원이 아닌 승선자의 신고 정보
--
-- 직원은 구성원 정보(profiles · profile_passports)를 쓰므로 여기에 넣지 않는다.
-- 구성원 정보에는 내국인 · 외국인 구분이 없어서, 외국인 직원만 여기에 함께 저장한다.
--
--   id_number  내국인은 생년월일 8자리(19900131), 외국인은 여권번호
--
-- 이름은 하나만 둔다. 같은 이름으로 다시 저장하면 내용이 바뀐다.
-- 개인정보이고 양식 작성 화면도 admin 만 열 수 있으므로 보기 · 넣기 · 고치기 · 지우기 모두 admin 만.

create table if not exists public.schedule_form_boarders (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    is_foreigner boolean not null default false,
    id_number text not null,
    address text not null,
    address_detail text not null default '',
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_by uuid references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    constraint schedule_form_boarders_name_key unique (name),
    constraint schedule_form_boarders_name_check check (char_length(btrim(name)) between 1 and 40),
    constraint schedule_form_boarders_id_number_check check (
        case when is_foreigner then id_number ~ '^[A-Z0-9]{5,20}$' else id_number ~ '^[0-9]{8}$' end
    ),
    constraint schedule_form_boarders_address_check check (
        char_length(btrim(address)) between 1 and 200 and char_length(address_detail) <= 200
    )
);

comment on table public.schedule_form_boarders is '유니패스 승선신고: 직원이 아닌 승선자(와 외국인 직원)의 정보';

create or replace function public.schedule_form_boarders_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(new.name);
  new.address := btrim(new.address);
  new.address_detail := btrim(new.address_detail);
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

revoke all on function public.schedule_form_boarders_stamp() from public, anon, authenticated;

-- 내용이 바뀔 때만 찍는다. 구성원을 지워 created_by · updated_by 가 비워질 때는 끼어들지 않는다
drop trigger if exists schedule_form_boarders_stamp on public.schedule_form_boarders;
create trigger schedule_form_boarders_stamp
    before insert or update of name, is_foreigner, id_number, address, address_detail
    on public.schedule_form_boarders
    for each row execute function public.schedule_form_boarders_stamp();

alter table public.schedule_form_boarders enable row level security;

drop policy if exists schedule_form_boarders_admin on public.schedule_form_boarders;
create policy schedule_form_boarders_admin
    on public.schedule_form_boarders
    for all to authenticated
    using ((select public.is_profile_admin()))
    with check ((select public.is_profile_admin()));

revoke all on public.schedule_form_boarders from public, anon, authenticated;
grant select, insert, delete, update (name, is_foreigner, id_number, address, address_detail)
    on public.schedule_form_boarders to authenticated;

-- 되돌리기:
--   drop table public.schedule_form_boarders;
--   drop function public.schedule_form_boarders_stamp();
