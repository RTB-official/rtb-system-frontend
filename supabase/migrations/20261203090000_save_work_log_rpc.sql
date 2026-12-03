-- save_work_log: 보고서 저장(새로 작성·수정·임시저장·제출)을 한 번의 호출 = 한 트랜잭션으로.
--
-- 왜: 브라우저가 표마다·줄마다 REST 요청을 따로 보내면 (1) 서버(ap-south-1)까지 수십 번 왕복해 느리고
--     (2) 요청마다 따로 확정돼서 중간에 끊기면 반만 저장된다. 이 함수 안에서 실패하면 전부 취소된다.
--
-- security invoker: 기존 RLS(작성자·수정 권한자만 수정, 서포트 보고서 공무팀 제한)가 그대로 적용된다.
--
-- p_work_log_id: null 이면 새로 작성, 있으면 그 보고서 수정.
-- p_payload:
--   work_log            {author, vessel, engine, order_group, order_person, location, vehicle, subject,
--                        is_draft, created_by(작성 때만), report_type(작성 때만)}
--   workers             ["이름", ...]
--   incoming_entry_ids  화면이 보낸 일지 id(분할 전). 하나라도 있으면 여기에 없는 기존 일지는 지운다 (기존 규칙 그대로)
--   delete_entry_ids    자정 분할된 원본·0시간 일지 id (지운다)
--   entries             자정 분할을 마친 최종 조각 [{id|null, date_from, time_from, date_to, time_to, desc_type, details, note,
--                        move_from, move_to, move_via, lunch_worked, split_group_id, persons:[...]}]
--   expenses            [{id|null, expense_date, expense_type, detail, amount, currency}]
--   materials           [{id|null, material_name, qty, unit}]
--   id 는 이 보고서에 실제로 있는 줄일 때만 수정, 아니면 새 줄로 넣는다. 내용이 같은 줄은 쓰지 않는다.
-- 반환: {work_log: 저장된 work_logs 행, was_draft: 수정 전 임시저장 여부(새로 작성이면 null)}

create or replace function public.save_work_log(
  p_work_log_id bigint,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id bigint := p_work_log_id;
  v_was_draft boolean := null;
  v_wl public.work_logs;
  v_saved public.work_logs;
  v_e jsonb;
  v_entry public.work_log_entries;
  v_exp public.work_log_expenses;
  v_mat public.work_log_materials;
  v_in_id bigint;
  v_entry_id bigint;
  v_names text[];
  v_ids bigint[];
  v_delete_ids bigint[];
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  -- 1) 보고서 본문 -----------------------------------------------------------
  v_wl := jsonb_populate_record(null::public.work_logs, coalesce(p_payload -> 'work_log', '{}'::jsonb));

  if v_id is null then
    insert into public.work_logs (
      author, vessel, engine, order_group, order_person, location, vehicle, subject,
      is_draft, created_by, report_type
    )
    values (
      v_wl.author, v_wl.vessel, v_wl.engine, v_wl.order_group, v_wl.order_person, v_wl.location,
      v_wl.vehicle, v_wl.subject, coalesce(v_wl.is_draft, false), v_wl.created_by, v_wl.report_type
    )
    returning id into v_id;
  else
    select wl.is_draft into v_was_draft
    from public.work_logs wl
    where wl.id = v_id;

    if not found then
      raise exception '보고서를 찾을 수 없습니다. (id=%)', v_id;
    end if;

    -- created_by · report_type 은 수정에서 바꾸지 않는다
    update public.work_logs wl
    set author = v_wl.author,
        vessel = v_wl.vessel,
        engine = v_wl.engine,
        order_group = v_wl.order_group,
        order_person = v_wl.order_person,
        location = v_wl.location,
        vehicle = v_wl.vehicle,
        subject = v_wl.subject,
        is_draft = coalesce(v_wl.is_draft, false)
    where wl.id = v_id;

    if not found then
      raise exception '보고서를 수정할 권한이 없습니다. (id=%)', v_id;
    end if;
  end if;

  -- 2) 투입 인원 -------------------------------------------------------------
  v_names := array(
    select distinct btrim(t.v)
    from jsonb_array_elements_text(coalesce(p_payload -> 'workers', '[]'::jsonb)) as t(v)
    where btrim(t.v) <> ''
  );

  delete from public.work_log_persons p
  where p.work_log_id = v_id
    and not (btrim(p.person_name) = any (v_names));

  insert into public.work_log_persons (work_log_id, person_name)
  select v_id, u.n
  from unnest(v_names) as u(n)
  where not exists (
    select 1 from public.work_log_persons p
    where p.work_log_id = v_id and btrim(p.person_name) = u.n
  );

  -- 3) 업무 일지 -------------------------------------------------------------
  v_delete_ids := '{}';

  if p_work_log_id is not null then
    v_ids := array(
      select t.v::bigint
      from jsonb_array_elements_text(coalesce(p_payload -> 'incoming_entry_ids', '[]'::jsonb)) as t(v)
      where t.v ~ '^[0-9]+$'
    );
    if cardinality(v_ids) > 0 then
      v_delete_ids := array(
        select e.id from public.work_log_entries e
        where e.work_log_id = v_id and not (e.id = any (v_ids))
      );
    end if;

    v_delete_ids := v_delete_ids || array(
      select t.v::bigint
      from jsonb_array_elements_text(coalesce(p_payload -> 'delete_entry_ids', '[]'::jsonb)) as t(v)
      where t.v ~ '^[0-9]+$'
    );

    if cardinality(v_delete_ids) > 0 then
      delete from public.work_log_entry_persons ep
      where ep.entry_id in (
        select e.id from public.work_log_entries e
        where e.work_log_id = v_id and e.id = any (v_delete_ids)
      );
      delete from public.work_log_entries e
      where e.work_log_id = v_id and e.id = any (v_delete_ids);
    end if;
  end if;

  for v_e in
    select t.v from jsonb_array_elements(coalesce(p_payload -> 'entries', '[]'::jsonb)) as t(v)
  loop
    v_entry := jsonb_populate_record(null::public.work_log_entries, v_e - 'id' - 'persons' - 'work_log_id');
    v_in_id := case when (v_e ->> 'id') ~ '^[0-9]+$' then (v_e ->> 'id')::bigint end;
    v_entry_id := null;

    if v_in_id is not null and p_work_log_id is not null then
      select e.id into v_entry_id
      from public.work_log_entries e
      where e.id = v_in_id and e.work_log_id = v_id;
    end if;

    if v_entry_id is not null then
      -- 바뀐 줄만 쓴다. split_group_id 는 값이 올 때만 바꾼다 (기존 동작과 같음)
      update public.work_log_entries e
      set date_from = v_entry.date_from,
          time_from = v_entry.time_from,
          date_to = v_entry.date_to,
          time_to = v_entry.time_to,
          desc_type = v_entry.desc_type,
          details = v_entry.details,
          note = v_entry.note,
          move_from = v_entry.move_from,
          move_to = v_entry.move_to,
          move_via = v_entry.move_via,
          lunch_worked = v_entry.lunch_worked,
          split_group_id = coalesce(v_entry.split_group_id, e.split_group_id)
      where e.id = v_entry_id
        and (
          e.date_from, e.time_from, e.date_to, e.time_to, e.desc_type, e.details, e.note,
          e.move_from, e.move_to, e.move_via, e.lunch_worked, e.split_group_id
        ) is distinct from (
          v_entry.date_from, v_entry.time_from, v_entry.date_to, v_entry.time_to, v_entry.desc_type,
          v_entry.details, v_entry.note, v_entry.move_from, v_entry.move_to, v_entry.move_via,
          v_entry.lunch_worked, coalesce(v_entry.split_group_id, e.split_group_id)
        );
    else
      insert into public.work_log_entries (
        work_log_id, date_from, time_from, date_to, time_to, desc_type, details, note,
        move_from, move_to, move_via, lunch_worked, split_group_id
      )
      values (
        v_id, v_entry.date_from, v_entry.time_from, v_entry.date_to, v_entry.time_to, v_entry.desc_type,
        v_entry.details, v_entry.note, v_entry.move_from, v_entry.move_to, v_entry.move_via,
        coalesce(v_entry.lunch_worked, false), v_entry.split_group_id
      )
      returning id into v_entry_id;
    end if;

    -- 이 일지의 참여자
    v_names := array(
      select distinct btrim(t.v)
      from jsonb_array_elements_text(coalesce(v_e -> 'persons', '[]'::jsonb)) as t(v)
      where btrim(t.v) <> ''
    );

    delete from public.work_log_entry_persons ep
    where ep.entry_id = v_entry_id
      and not (btrim(ep.person_name) = any (v_names));

    insert into public.work_log_entry_persons (entry_id, person_name)
    select v_entry_id, u.n
    from unnest(v_names) as u(n)
    where not exists (
      select 1 from public.work_log_entry_persons ep
      where ep.entry_id = v_entry_id and btrim(ep.person_name) = u.n
    );
  end loop;

  -- 4) 지출 ------------------------------------------------------------------
  -- 이 보고서에 실제로 있는 id 만 기존 줄로 본다 (화면의 새 줄은 임시 번호를 가짐)
  v_ids := array(
    select x.id
    from public.work_log_expenses x
    where x.work_log_id = v_id
      and x.id in (
        select (t.v ->> 'id')::bigint
        from jsonb_array_elements(coalesce(p_payload -> 'expenses', '[]'::jsonb)) as t(v)
        where (t.v ->> 'id') ~ '^[0-9]+$'
      )
  );

  delete from public.work_log_expenses x
  where x.work_log_id = v_id and not (x.id = any (v_ids));

  for v_e in
    select t.v from jsonb_array_elements(coalesce(p_payload -> 'expenses', '[]'::jsonb)) as t(v)
  loop
    v_exp := jsonb_populate_record(null::public.work_log_expenses, v_e - 'id' - 'work_log_id');
    v_in_id := case when (v_e ->> 'id') ~ '^[0-9]+$' then (v_e ->> 'id')::bigint end;

    if v_in_id is not null and v_in_id = any (v_ids) then
      update public.work_log_expenses x
      set expense_date = v_exp.expense_date,
          expense_type = v_exp.expense_type,
          detail = v_exp.detail,
          amount = v_exp.amount,
          currency = coalesce(v_exp.currency, '원')
      where x.id = v_in_id
        and x.work_log_id = v_id
        and (x.expense_date, x.expense_type, x.detail, x.amount, x.currency)
          is distinct from
            (v_exp.expense_date, v_exp.expense_type, v_exp.detail, v_exp.amount, coalesce(v_exp.currency, '원'));
    else
      insert into public.work_log_expenses (work_log_id, expense_date, expense_type, detail, amount, currency)
      values (v_id, v_exp.expense_date, v_exp.expense_type, v_exp.detail, v_exp.amount, coalesce(v_exp.currency, '원'));
    end if;
  end loop;

  -- 5) 소모 자재 -------------------------------------------------------------
  v_ids := array(
    select m.id
    from public.work_log_materials m
    where m.work_log_id = v_id
      and m.id in (
        select (t.v ->> 'id')::bigint
        from jsonb_array_elements(coalesce(p_payload -> 'materials', '[]'::jsonb)) as t(v)
        where (t.v ->> 'id') ~ '^[0-9]+$'
      )
  );

  delete from public.work_log_materials m
  where m.work_log_id = v_id and not (m.id = any (v_ids));

  for v_e in
    select t.v from jsonb_array_elements(coalesce(p_payload -> 'materials', '[]'::jsonb)) as t(v)
  loop
    v_mat := jsonb_populate_record(null::public.work_log_materials, v_e - 'id' - 'work_log_id');
    v_in_id := case when (v_e ->> 'id') ~ '^[0-9]+$' then (v_e ->> 'id')::bigint end;

    if v_in_id is not null and v_in_id = any (v_ids) then
      update public.work_log_materials m
      set material_name = v_mat.material_name,
          qty = v_mat.qty,
          unit = v_mat.unit
      where m.id = v_in_id
        and m.work_log_id = v_id
        and (m.material_name, m.qty, m.unit) is distinct from (v_mat.material_name, v_mat.qty, v_mat.unit);
    else
      insert into public.work_log_materials (work_log_id, material_name, qty, unit)
      values (v_id, v_mat.material_name, v_mat.qty, v_mat.unit);
    end if;
  end loop;

  -- 6) 결과 ------------------------------------------------------------------
  select * into v_saved from public.work_logs wl where wl.id = v_id;

  return jsonb_build_object(
    'work_log', to_jsonb(v_saved),
    'was_draft', v_was_draft
  );
end;
$$;

comment on function public.save_work_log(bigint, jsonb) is
  '보고서 저장(작성·수정·임시저장·제출)을 한 트랜잭션으로. 실패하면 전부 취소. RLS 그대로(security invoker)';

grant execute on function public.save_work_log(bigint, jsonb) to authenticated;

notify pgrst, 'reload schema';
