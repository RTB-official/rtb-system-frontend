-- 법인카드 영수증을 Cloudflare R2 로 옮긴 뒤의 등록 함수 (2026-12-15)
--
-- 바뀌는 것은 create_corporate_card_expenses(jsonb) 의 영수증 확인 한 군데뿐이다.
--   전: storage.objects 에 그 파일이 있는지 본다 (Supabase 저장소)
--   후: 경로가 자기 폴더({user_id}/...)인지만 본다 (파일은 R2 에 있어 DB 에서 볼 수 없다)
-- 이 SQL 을 먼저 실행한 뒤 화면 스위치(VITE_FILE_STORAGE_BUCKETS)에 corporate-card-receipts 를 넣는다.
-- 순서가 바뀌면 R2 에 올린 영수증이 「파일을 찾지 못했습니다」로 등록되지 않는다.
-- 되돌리기: 20261210090000_corporate_card_expenses.sql 의 같은 함수를 다시 실행한다.

begin;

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
            -- 파일은 이제 Cloudflare R2 에 있어 storage.objects 로 확인할 수 없다.
            -- 대신 자기 폴더({user_id}/...) 경로인지만 본다. 파일 Worker 가 자기 폴더에만 올리게 막고,
            -- corporate_card_receipts 의 insert 정책도 같은 조건을 다시 본다.
            if v_path is null
               or split_part(v_path, '/', 1) <> v_uid::text
               or v_path !~ '^[^/]+(/[^/]+)+$'
               or v_path ~ '(^|/)\.\.?(/|$)' then
                raise exception '영수증 파일 경로가 올바르지 않습니다. 다시 등록해 주세요.' using errcode = '22023';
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
