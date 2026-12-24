-- 일정 등록 > 양식 작성 > 현대 > 비일상작업 위험성평가: 본문 불러오기
--
--   1. risk_assessment_works      작업 묶음 (작업도구 · 장비 · 작업 수순 · 안전/보건). 여러 개를 골라 본문에 더한다
--   2. risk_assessment_snapshots  「양식 저장」한 본문 전체 (개략도 그림 포함). 이름은 작업명이고, 불러오면 본문이 통째로 바뀐다
--
-- 본문은 content(jsonb) 한 칸에 넣는다. 화면이 줄이고 압축한 그림도 그 안에 들어간다.
-- 모양은 src/lib/riskBody.ts 의 StoredRiskBody 와 같다.
-- 양식 작성 화면이 admin 만 열 수 있으므로 보기 · 넣기 · 고치기 · 지우기 모두 admin 만.

create or replace function public.risk_assessment_stamp()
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

revoke all on function public.risk_assessment_stamp() from public, anon, authenticated;

create table if not exists public.risk_assessment_works (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    content jsonb not null,
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_by uuid references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    constraint risk_assessment_works_name_key unique (name),
    constraint risk_assessment_works_name_check check (char_length(btrim(name)) between 1 and 200),
    constraint risk_assessment_works_content_check check (jsonb_typeof(content) = 'object')
);

create table if not exists public.risk_assessment_snapshots (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    content jsonb not null,
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_by uuid references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    constraint risk_assessment_snapshots_name_key unique (name),
    constraint risk_assessment_snapshots_name_check check (char_length(btrim(name)) between 1 and 200),
    constraint risk_assessment_snapshots_content_check check (jsonb_typeof(content) = 'object')
);

comment on table public.risk_assessment_works is '비일상작업 위험성평가: 골라서 본문에 더하는 작업 묶음';
comment on table public.risk_assessment_snapshots is '비일상작업 위험성평가: 저장한 본문 전체. 이름은 작업명';

-- 이름 · 내용이 바뀔 때만 찍는다. 구성원을 지워 created_by · updated_by 가 비워질 때는 끼어들지 않는다
drop trigger if exists risk_assessment_works_stamp on public.risk_assessment_works;
create trigger risk_assessment_works_stamp
    before insert or update of name, content on public.risk_assessment_works
    for each row execute function public.risk_assessment_stamp();

drop trigger if exists risk_assessment_snapshots_stamp on public.risk_assessment_snapshots;
create trigger risk_assessment_snapshots_stamp
    before insert or update of name, content on public.risk_assessment_snapshots
    for each row execute function public.risk_assessment_stamp();

alter table public.risk_assessment_works enable row level security;
alter table public.risk_assessment_snapshots enable row level security;

drop policy if exists risk_assessment_works_admin on public.risk_assessment_works;
create policy risk_assessment_works_admin
    on public.risk_assessment_works
    for all to authenticated
    using ((select public.is_profile_admin()))
    with check ((select public.is_profile_admin()));

drop policy if exists risk_assessment_snapshots_admin on public.risk_assessment_snapshots;
create policy risk_assessment_snapshots_admin
    on public.risk_assessment_snapshots
    for all to authenticated
    using ((select public.is_profile_admin()))
    with check ((select public.is_profile_admin()));

revoke all on public.risk_assessment_works from public, anon, authenticated;
revoke all on public.risk_assessment_snapshots from public, anon, authenticated;
grant select, insert, delete, update (name, content) on public.risk_assessment_works to authenticated;
grant select, insert, delete, update (name, content) on public.risk_assessment_snapshots to authenticated;

-- 되돌리기 (저장한 내용도 모두 지워진다)
--   drop table if exists public.risk_assessment_works;
--   drop table if exists public.risk_assessment_snapshots;
--   drop function if exists public.risk_assessment_stamp();
