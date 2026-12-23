-- 자재(구매·가공) 품목 알림 자동 발송
--
--   1. 받는 사람 구분에 urgent(긴급 구매) 추가
--   2. material_purchase_notify_sent               품목마다 어디까지 알렸는지 (같은 알림을 두 번 보내지 않게)
--   3. claim_material_purchase_notifications(...)  새로 알려야 하는 품목과 받는 사람. 부르는 순간 「알림」으로 적는다
--
-- 알리는 때 (품목 한 줄마다)
--   mid    : 원화 10만 원 이상 30만 원 미만
--   high   : 원화 30만 원 이상
--   urgent : 긴급으로 등록 (금액 · 화폐와 관계없음)
--   금액을 고치면 금액대가 전보다 올라갔을 때만 다시 알린다.
-- 받는 사람은 공무팀 직원만이고, 등록하거나 고친 본인은 뺀다. 여러 구분에 들어 있어도 품목당 한 번만 받는다.
-- 부르는 곳: supabase/functions/material-purchase-notify (service_role)

-- 1. 긴급 구매 --------------------------------------------------------------------
alter table public.material_purchase_notify_recipients
    drop constraint if exists material_purchase_notify_recipients_tier_check;
alter table public.material_purchase_notify_recipients
    add constraint material_purchase_notify_recipients_tier_check check (tier in ('mid', 'high', 'urgent'));

comment on table public.material_purchase_notify_recipients is
  '자재(구매·가공) 알림 받는 사람. mid = 10만 원 이상 30만 원 미만, high = 30만 원 이상, urgent = 긴급 구매';

-- 2. 어디까지 알렸는지 --------------------------------------------------------------
create table if not exists public.material_purchase_notify_sent (
    line_id uuid not null references public.material_purchase_lines (id) on delete cascade,
    amount_rank smallint not null default 0,
    urgent boolean not null default false,
    updated_at timestamptz not null default now(),
    constraint material_purchase_notify_sent_pkey primary key (line_id),
    constraint material_purchase_notify_sent_amount_rank_check check (amount_rank in (0, 1, 2))
);

comment on table public.material_purchase_notify_sent is
  '품목별로 이미 알린 금액대(0 없음, 1 mid, 2 high)와 긴급 여부. 함수로만 다룬다';

alter table public.material_purchase_notify_sent enable row level security;
revoke all on public.material_purchase_notify_sent from public, anon, authenticated;

-- 이미 등록된 품목은 알린 것으로 적어 둔다 (예전 품목을 고칠 때 새 구매처럼 알리지 않게)
insert into public.material_purchase_notify_sent (line_id, amount_rank, urgent)
select l.id,
       case when l.currency = '원' and l.amount >= 300000 then 2
            when l.currency = '원' and l.amount >= 100000 then 1
            else 0 end,
       l.urgent
from public.material_purchase_lines l
on conflict (line_id) do nothing;

-- 3. 새로 알릴 품목 ------------------------------------------------------------------
create or replace function public.claim_material_purchase_notifications(p_purchase_id uuid, p_actor uuid)
returns table (
    line_id uuid,
    material_name text,
    amount numeric,
    currency text,
    urgent boolean,
    author_name text,
    user_ids uuid[]
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
    v_author text;
    v_line record;
    v_rank smallint;
    v_sent_rank smallint;
    v_sent_urgent boolean;
    v_tiers text[];
    v_users uuid[];
begin
    -- 등록한 사람과 관리자만 (구매를 고칠 수 있는 사람과 같다)
    select coalesce(btrim(author.name), '') into v_author
    from public.material_purchases p
    left join public.profiles author on author.id = p.user_id
    where p.id = p_purchase_id
      and (
          p.user_id = p_actor
          or exists (select 1 from public.profiles a where a.id = p_actor and a.role = 'admin')
      );
    if not found then
        raise exception '알림을 보낼 수 없는 구매입니다.' using errcode = '42501';
    end if;

    for v_line in
        select l.id, l.material_name, l.amount, l.currency, l.urgent
        from public.material_purchase_lines l
        where l.purchase_id = p_purchase_id
        order by l.sort_order, l.id
    loop
        v_rank := case when v_line.currency = '원' and v_line.amount >= 300000 then 2
                       when v_line.currency = '원' and v_line.amount >= 100000 then 1
                       else 0 end;

        insert into public.material_purchase_notify_sent (line_id) values (v_line.id)
        on conflict (line_id) do nothing;
        -- 같은 품목을 동시에 부르면 한쪽이 기다렸다가 「이미 알림」을 본다
        select s.amount_rank, s.urgent into v_sent_rank, v_sent_urgent
        from public.material_purchase_notify_sent s
        where s.line_id = v_line.id
        for update;

        v_tiers := '{}';
        if v_rank > v_sent_rank then
            v_tiers := v_tiers || case v_rank when 2 then 'high' else 'mid' end;
        end if;
        if v_line.urgent and not v_sent_urgent then
            v_tiers := v_tiers || 'urgent'::text;
        end if;
        if cardinality(v_tiers) = 0 then
            continue;
        end if;

        update public.material_purchase_notify_sent s
        set amount_rank = greatest(s.amount_rank, v_rank),
            urgent = s.urgent or v_line.urgent,
            updated_at = now()
        where s.line_id = v_line.id;

        select array_agg(distinct r.user_id) into v_users
        from public.material_purchase_notify_recipients r
        join public.profiles pr on pr.id = r.user_id and pr.department = '공무팀'
        where r.tier = any (v_tiers)
          and r.user_id is distinct from p_actor;
        if v_users is null then
            continue;
        end if;

        line_id := v_line.id;
        material_name := v_line.material_name;
        amount := v_line.amount;
        currency := v_line.currency;
        urgent := v_line.urgent;
        author_name := v_author;
        user_ids := v_users;
        return next;
    end loop;
end;
$$;

revoke all on function public.claim_material_purchase_notifications(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_material_purchase_notifications(uuid, uuid) to service_role;

-- 되돌리기 (긴급 구매로 정해 둔 받는 사람이 지워진다)
--   drop function if exists public.claim_material_purchase_notifications(uuid, uuid);
--   drop table if exists public.material_purchase_notify_sent;
--   delete from public.material_purchase_notify_recipients where tier = 'urgent';
--   alter table public.material_purchase_notify_recipients drop constraint if exists material_purchase_notify_recipients_tier_check;
--   alter table public.material_purchase_notify_recipients add constraint material_purchase_notify_recipients_tier_check check (tier in ('mid', 'high'));
