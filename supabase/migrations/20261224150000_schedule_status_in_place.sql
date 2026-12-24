-- 일정표: 출입신청 · 자재준비는 새 판을 만들지 않고 저장된 판에서 바로 고친다
--
-- 동작
--   * 고칠 칸마다 { position, field, old_value, new_value } 를 받는다. 합친 칸은 줄마다 하나씩 보낸다.
--   * old_value 는 화면이 불러온 값이다. 지금 DB 값과 다르면(그 사이 다른 사람이 바꿈) 고치지 않고 알린다.
--   * 더 새로운 판이 있으면 고치지 않고 알린다. 옛 판을 고쳐 봐야 최신 일정표에는 보이지 않기 때문이다.
--   * 하나라도 걸리면 전부 취소한다 (한 함수 = 한 처리).
--   * 변경 로그는 save_schedule_version 과 같은 표 · 같은 형식으로 남긴다. 상태만이 아니라 상세 내용이 바뀌어도 남긴다.
--   * schedule_rows 는 내용이 같으면 여러 판이 같이 쓰므로 고치지 않는다. 새 내용의 줄을 찾거나 만들어 이 판만 바꿔 잇는다.
--     그래서 이전 판의 내용은 바뀌지 않는다.
--
-- 표는 바꾸지 않는다. 되돌리기: drop function public.update_schedule_row_status(uuid, jsonb);

create or replace function public.update_schedule_row_status(
  p_version_id uuid,
  p_changes jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_label text;
  v_newer text;
  v_change jsonb;
  v_pos int;
  v_field text;
  v_old text;
  v_new text;
  v_current text;
  v_row public.schedule_rows%rowtype;
  v_ea text;
  v_mat text;
  v_row_id uuid;
  v_prev_log bigint;
  v_log bigint;
  v_who text;
  v_count int := 0;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.';
  end if;

  if not public.is_admin() then
    raise exception '일정을 수정할 권한이 없습니다.';
  end if;

  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then
    raise exception '변경할 내용이 올바르지 않습니다.';
  end if;

  select schedule_date into v_date
  from public.schedule_versions
  where id = p_version_id;

  if v_date is null then
    raise exception '삭제된 일정표입니다. 최신 일정표를 불러온 뒤 다시 저장하세요.';
  end if;

  -- 판 저장 · 삭제와 같은 잠금. 새 판은 오늘 날짜로 생기므로 오늘 것도 같이 잡는다.
  perform pg_advisory_xact_lock(
    hashtextextended('schedule_version:' || least(v_date, v_today)::text, 0)
  );
  perform pg_advisory_xact_lock(
    hashtextextended('schedule_version:' || greatest(v_date, v_today)::text, 0)
  );

  -- 잠금을 기다리는 사이 지워지거나 글자가 다시 매겨졌을 수 있어 다시 읽는다
  select version_label into v_label
  from public.schedule_versions
  where id = p_version_id;

  if v_label is null then
    raise exception '삭제된 일정표입니다. 최신 일정표를 불러온 뒤 다시 저장하세요.';
  end if;

  select v.schedule_date::text || v.version_label into v_newer
  from public.schedule_versions v
  where (v.schedule_date, v.version_label) > (v_date, v_label)
  order by v.schedule_date desc, v.version_label desc
  limit 1;

  if v_newer is not null then
    raise exception '그 사이 새 일정표(%)가 저장되었습니다. 최신 일정표를 불러온 뒤 다시 저장하세요.', v_newer;
  end if;

  for v_change in
    select value from jsonb_array_elements(p_changes)
  loop
    if coalesce(v_change->>'position', '') !~ '^[0-9]{1,6}$' then
      raise exception '줄 정보가 올바르지 않습니다.';
    end if;
    v_pos := (v_change->>'position')::int;
    v_field := coalesce(v_change->>'field', '');
    v_old := coalesce(v_change->>'old_value', '');
    v_new := coalesce(v_change->>'new_value', '');

    if v_field not in ('entry_application', 'material_prep') then
      raise exception '바꿀 수 없는 칸입니다: %', v_field;
    end if;

    select r.* into v_row
    from public.schedule_version_rows vr
    join public.schedule_rows r on r.id = vr.row_id
    where vr.version_id = p_version_id
      and vr.position = v_pos;

    if not found then
      raise exception '일정 줄을 찾을 수 없습니다. (position %)', v_pos;
    end if;

    v_current := case v_field
                   when 'entry_application' then v_row.entry_application
                   else v_row.material_prep
                 end;

    -- 이미 같은 값이면 할 일이 없다
    if public.normalize_schedule_text(v_current) = public.normalize_schedule_text(v_new) then
      continue;
    end if;

    select case v_field when 'entry_application' then ref.entry_log_id else ref.material_log_id end
    into v_prev_log
    from public.schedule_row_status_refs ref
    where ref.version_id = p_version_id
      and ref.position = v_pos;

    if public.normalize_schedule_text(v_current) <> public.normalize_schedule_text(v_old) then
      select p.name into v_who
      from public.schedule_status_logs l
      join public.profiles p on p.id = l.changed_by
      where l.id = v_prev_log;

      raise exception '그 사이 %님이 먼저 변경했습니다. 최신 일정표를 불러온 뒤 다시 저장하세요.',
        coalesce(nullif(btrim(v_who), ''), '다른 사용자');
    end if;

    v_ea := case when v_field = 'entry_application' then v_new else v_row.entry_application end;
    v_mat := case when v_field = 'material_prep' then v_new else v_row.material_prep end;

    insert into public.schedule_rows (
      customer_company, customer_contact, ship_name, engine_type,
      work_location, period, work_item, manpower, team_member,
      car, yard_pic, remark, entry_application, material_prep
    ) values (
      v_row.customer_company, v_row.customer_contact, v_row.ship_name, v_row.engine_type,
      v_row.work_location, v_row.period, v_row.work_item, v_row.manpower, v_row.team_member,
      v_row.car, v_row.yard_pic, v_row.remark, v_ea, v_mat
    )
    on conflict (content_hash) do nothing;

    select id into v_row_id
    from public.schedule_rows
    where content_hash = public.schedule_row_content_hash(
      v_row.customer_company, v_row.customer_contact, v_row.ship_name, v_row.engine_type,
      v_row.work_location, v_row.period, v_row.work_item, v_row.manpower, v_row.team_member,
      v_row.car, v_row.yard_pic, v_row.remark, v_ea, v_mat
    );

    if v_row_id is null then
      raise exception '행 저장에 실패했습니다. (position %)', v_pos;
    end if;

    update public.schedule_version_rows
    set row_id = v_row_id
    where version_id = p_version_id
      and position = v_pos;

    insert into public.schedule_status_logs (
      version_id, schedule_date, version_label, position, field,
      old_value, new_value, source_version_id, source_position,
      ship_name, engine_type, work_location, period, changed_by, prev_log_id
    ) values (
      p_version_id, v_date, v_label, v_pos, v_field,
      coalesce(v_current, ''), v_new, p_version_id, v_pos,
      v_row.ship_name, v_row.engine_type, v_row.work_location, v_row.period, v_uid, v_prev_log
    )
    returning id into v_log;

    insert into public.schedule_row_status_refs as ref (
      version_id, position, entry_log_id, material_log_id
    ) values (
      p_version_id, v_pos,
      case when v_field = 'entry_application' then v_log end,
      case when v_field = 'material_prep' then v_log end
    )
    on conflict (version_id, position) do update
    set entry_log_id = coalesce(excluded.entry_log_id, ref.entry_log_id),
        material_log_id = coalesce(excluded.material_log_id, ref.material_log_id);

    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    update public.schedule_versions
    set updated_at = now()
    where id = p_version_id;
  end if;

  return jsonb_build_object(
    'version_key', v_date::text || v_label,
    'changed_count', v_count
  );
end;
$$;

comment on function public.update_schedule_row_status(uuid, jsonb) is
  '최신 일정표의 출입신청 · 자재준비를 새 판 없이 바로 고치고 변경 로그를 남긴다. 관리자만.';

revoke all on function public.update_schedule_row_status(uuid, jsonb) from public, anon;
grant execute on function public.update_schedule_row_status(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
