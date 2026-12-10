-- 지출 > 공무팀 법인카드 내역
--   공무팀 admin(profiles.role = 'admin' and department = '공무팀')만 쓴다. 화면 기준(utils/corporateCard.ts)과 같다.
--   지출은 각자 자기 것만 읽고 쓴다. 종류 목록은 공무팀 admin 이 함께 쓰고 함께 고친다.
--
-- 새로 만드는 것만 있고 기존 표·함수·정책은 건드리지 않는다.
--   1. user_can_use_corporate_card()         쓸 수 있는 사람인지
--   2. corporate_card_kinds                  종류 (지우지 않고 숨긴다: 지난 지출이 그 종류를 계속 가리킨다)
--   3. corporate_card_expenses               지출 한 건 (일자 · 종류 · 내용 · 금액 · 통화)
--   4. corporate_card_receipts               지출마다 영수증 여러 장 (한 장 이상은 등록 함수가 확인)
--   5. 저장소 버킷 corporate-card-receipts    비공개. 경로 {user_id}/{yyyy-mm}/{파일}
--   6. create_corporate_card_expenses(jsonb) 여러 건을 한 번에: 전부 저장되거나 하나도 안 된다

begin;

-- 1. 쓸 수 있는 사람 ------------------------------------------------------------
create or replace function public.user_can_use_corporate_card()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles pr
    where pr.id = auth.uid()
      and pr.role = 'admin'
      and pr.department = '공무팀'
  );
$$;

comment on function public.user_can_use_corporate_card() is
  '공무팀 법인카드 내역을 쓸 수 있는지: 공무팀 admin 만';

grant execute on function public.user_can_use_corporate_card() to authenticated;

-- 2. 종류 ----------------------------------------------------------------------
create table if not exists public.corporate_card_kinds (
    id uuid primary key default gen_random_uuid(),
    name text not null check (btrim(name) <> '' and char_length(name) <= 20),
    sort_order integer not null default 0,
    is_active boolean not null default true,
    created_by uuid references auth.users (id) default auth.uid(),
    created_at timestamptz not null default now(),
    constraint corporate_card_kinds_name_key unique (name)
);

comment on table public.corporate_card_kinds is '공무팀 법인카드 내역의 종류(적요). 삭제 대신 is_active=false 로 숨긴다';
comment on column public.corporate_card_kinds.is_active is 'false 면 새 지출에서 고를 수 없다. 지난 지출에는 그대로 보인다';

insert into public.corporate_card_kinds (name, sort_order, created_by)
values
    ('조식', 1, null),
    ('중식', 2, null),
    ('석식', 3, null),
    ('간식', 4, null),
    ('숙박', 5, null),
    ('유대', 6, null),
    ('공구 구입', 7, null),
    ('도로비', 8, null),
    ('주차비', 9, null),
    ('기타', 10, null)
on conflict (name) do nothing;

-- 3. 지출 ----------------------------------------------------------------------
create table if not exists public.corporate_card_expenses (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) default auth.uid(),
    expense_date date not null,
    kind_id uuid not null references public.corporate_card_kinds (id) on delete restrict,
    detail text not null default '' check (char_length(detail) <= 200),
    amount numeric(14, 2) not null check (amount > 0),
    currency text not null default '원' check (currency in ('원', '엔', '달러', '유로', '위안')),
    created_at timestamptz not null default now()
);

comment on table public.corporate_card_expenses is '공무팀 법인카드 내역: 지출 한 건';
comment on column public.corporate_card_expenses.detail is '내용 (예: 상민 외 2명 중식)';
comment on column public.corporate_card_expenses.currency is '화폐 단위 (원, 엔, 달러, 유로, 위안). 개인 지출 기록과 같은 값';

create index if not exists idx_corporate_card_expenses_user_date
    on public.corporate_card_expenses (user_id, expense_date);

-- 4. 영수증 --------------------------------------------------------------------
create table if not exists public.corporate_card_receipts (
    id uuid primary key default gen_random_uuid(),
    expense_id uuid not null references public.corporate_card_expenses (id) on delete cascade,
    sort_order integer not null default 0,
    storage_path text not null unique,
    file_name text not null,
    content_type text,
    created_at timestamptz not null default now()
);

comment on table public.corporate_card_receipts is '공무팀 법인카드 내역의 영수증. storage_path 는 corporate-card-receipts 버킷 경로';

create index if not exists idx_corporate_card_receipts_expense_id
    on public.corporate_card_receipts (expense_id);

-- 권한 (RLS) --------------------------------------------------------------------
alter table public.corporate_card_kinds enable row level security;
alter table public.corporate_card_expenses enable row level security;
alter table public.corporate_card_receipts enable row level security;

grant select, insert, update on table public.corporate_card_kinds to authenticated;
grant select, insert, delete on table public.corporate_card_expenses to authenticated;
grant select, insert, delete on table public.corporate_card_receipts to authenticated;
grant all on table public.corporate_card_kinds to service_role;
grant all on table public.corporate_card_expenses to service_role;
grant all on table public.corporate_card_receipts to service_role;

-- 종류: 공무팀 admin 이 읽고 · 더하고 · 숨긴다(update). 지우기 정책은 두지 않는다
drop policy if exists "corporate_card_kinds_select" on public.corporate_card_kinds;
create policy "corporate_card_kinds_select"
on public.corporate_card_kinds for select to authenticated
using (public.user_can_use_corporate_card());

drop policy if exists "corporate_card_kinds_insert" on public.corporate_card_kinds;
create policy "corporate_card_kinds_insert"
on public.corporate_card_kinds for insert to authenticated
with check (public.user_can_use_corporate_card());

drop policy if exists "corporate_card_kinds_update" on public.corporate_card_kinds;
create policy "corporate_card_kinds_update"
on public.corporate_card_kinds for update to authenticated
using (public.user_can_use_corporate_card())
with check (public.user_can_use_corporate_card());

-- 지출: 자기 것만. 고치기(update) 정책은 아직 없다 (화면에 수정 기능이 없다)
drop policy if exists "corporate_card_expenses_select_own" on public.corporate_card_expenses;
create policy "corporate_card_expenses_select_own"
on public.corporate_card_expenses for select to authenticated
using (user_id = auth.uid() and public.user_can_use_corporate_card());

drop policy if exists "corporate_card_expenses_insert_own" on public.corporate_card_expenses;
create policy "corporate_card_expenses_insert_own"
on public.corporate_card_expenses for insert to authenticated
with check (user_id = auth.uid() and public.user_can_use_corporate_card());

drop policy if exists "corporate_card_expenses_delete_own" on public.corporate_card_expenses;
create policy "corporate_card_expenses_delete_own"
on public.corporate_card_expenses for delete to authenticated
using (user_id = auth.uid() and public.user_can_use_corporate_card());

-- 영수증: 부모 지출이 자기 것일 때만
drop policy if exists "corporate_card_receipts_select_own" on public.corporate_card_receipts;
create policy "corporate_card_receipts_select_own"
on public.corporate_card_receipts for select to authenticated
using (
    exists (
        select 1 from public.corporate_card_expenses e
        where e.id = corporate_card_receipts.expense_id
          and e.user_id = auth.uid()
    )
    and public.user_can_use_corporate_card()
);

drop policy if exists "corporate_card_receipts_insert_own" on public.corporate_card_receipts;
create policy "corporate_card_receipts_insert_own"
on public.corporate_card_receipts for insert to authenticated
with check (
    exists (
        select 1 from public.corporate_card_expenses e
        where e.id = expense_id
          and e.user_id = auth.uid()
    )
    and split_part(storage_path, '/', 1) = auth.uid()::text
    and public.user_can_use_corporate_card()
);

drop policy if exists "corporate_card_receipts_delete_own" on public.corporate_card_receipts;
create policy "corporate_card_receipts_delete_own"
on public.corporate_card_receipts for delete to authenticated
using (
    exists (
        select 1 from public.corporate_card_expenses e
        where e.id = corporate_card_receipts.expense_id
          and e.user_id = auth.uid()
    )
    and public.user_can_use_corporate_card()
);

-- 5. 저장소 버킷 (비공개) --------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('corporate-card-receipts', 'corporate-card-receipts', false)
on conflict (id) do nothing;

-- 첫 폴더가 자기 user_id 인 파일만 올리고 · 보고 · 지운다
drop policy if exists "corporate_card_receipts_storage_insert" on storage.objects;
create policy "corporate_card_receipts_storage_insert"
on storage.objects for insert to authenticated
with check (
    bucket_id = 'corporate-card-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.user_can_use_corporate_card()
);

drop policy if exists "corporate_card_receipts_storage_select" on storage.objects;
create policy "corporate_card_receipts_storage_select"
on storage.objects for select to authenticated
using (
    bucket_id = 'corporate-card-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.user_can_use_corporate_card()
);

drop policy if exists "corporate_card_receipts_storage_delete" on storage.objects;
create policy "corporate_card_receipts_storage_delete"
on storage.objects for delete to authenticated
using (
    bucket_id = 'corporate-card-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
);

-- 6. 여러 건 한 번에 등록 ----------------------------------------------------------
-- p_items: [{ expense_date, kind_id, detail, amount, currency, receipts: [{ storage_path, file_name, content_type }] }]
-- 영수증 파일은 화면이 먼저 버킷에 올리고 경로만 넘긴다. 이 함수가 실패하면 화면이 올린 파일을 지운다.
-- security invoker: 위 RLS 정책을 그대로 거친다. 함수 하나가 한 트랜잭션이라 중간에 실패하면 전부 되돌아간다.
create or replace function public.create_corporate_card_expenses(p_items jsonb)
returns setof uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_item jsonb;
    v_receipt jsonb;
    v_expense_id uuid;
    v_order integer;
    v_path text;
begin
    if v_uid is null or not public.user_can_use_corporate_card() then
        raise exception '공무팀 admin 만 등록할 수 있습니다.' using errcode = '42501';
    end if;

    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
        raise exception '등록할 지출이 없습니다.' using errcode = '22023';
    end if;

    if jsonb_array_length(p_items) > 100 then
        raise exception '한 번에 100건까지 등록할 수 있습니다.' using errcode = '22023';
    end if;

    for v_item in select value from jsonb_array_elements(p_items) loop
        if jsonb_typeof(v_item -> 'receipts') is distinct from 'array'
           or jsonb_array_length(v_item -> 'receipts') = 0 then
            raise exception '영수증이 없는 지출이 있습니다.' using errcode = '22023';
        end if;

        if not exists (
            select 1 from public.corporate_card_kinds k
            where k.id = (v_item ->> 'kind_id')::uuid
              and k.is_active
        ) then
            raise exception '고를 수 없는 종류가 있습니다. 화면을 새로고침해 주세요.' using errcode = '22023';
        end if;

        insert into public.corporate_card_expenses (user_id, expense_date, kind_id, detail, amount, currency)
        values (
            v_uid,
            (v_item ->> 'expense_date')::date,
            (v_item ->> 'kind_id')::uuid,
            coalesce(btrim(v_item ->> 'detail'), ''),
            (v_item ->> 'amount')::numeric,
            coalesce(nullif(v_item ->> 'currency', ''), '원')
        )
        returning id into v_expense_id;

        v_order := 0;
        for v_receipt in select value from jsonb_array_elements(v_item -> 'receipts') loop
            v_path := v_receipt ->> 'storage_path';
            -- 실제로 올라간 자기 파일인지 확인한다 (경로만 지어내 넣는 것을 막는다)
            if not exists (
                select 1 from storage.objects o
                where o.bucket_id = 'corporate-card-receipts'
                  and o.name = v_path
                  and (storage.foldername(o.name))[1] = v_uid::text
            ) then
                raise exception '영수증 파일을 찾지 못했습니다. 다시 등록해 주세요.' using errcode = '22023';
            end if;

            insert into public.corporate_card_receipts (expense_id, sort_order, storage_path, file_name, content_type)
            values (
                v_expense_id,
                v_order,
                v_path,
                coalesce(nullif(v_receipt ->> 'file_name', ''), '영수증'),
                v_receipt ->> 'content_type'
            );
            v_order := v_order + 1;
        end loop;

        return next v_expense_id;
    end loop;
end;
$$;

comment on function public.create_corporate_card_expenses(jsonb) is
  '공무팀 법인카드 내역 여러 건 등록. 전부 저장되거나 하나도 저장되지 않는다. 지출마다 영수증 한 장 이상';

revoke all on function public.create_corporate_card_expenses(jsonb) from public;
grant execute on function public.create_corporate_card_expenses(jsonb) to authenticated;

commit;
