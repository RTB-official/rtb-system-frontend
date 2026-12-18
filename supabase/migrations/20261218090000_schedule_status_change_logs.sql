-- 일정표: 출입신청 · 자재준비 변경 로그
--
-- 누가 · 언제 · 어느 판의 몇 번째 줄을 · 무엇에서 무엇으로 바꿨는지 남긴다.
-- 기존 표(schedule_rows · schedule_version_rows · schedule_versions)는 바꾸지 않는다.
--
-- 동작
--   * 화면은 저장할 때 줄마다 「불러온 판 id · 그 판의 몇 번째 줄」(source_version_id · source_position)을 같이 보낸다.
--     새 줄 · 엑셀 줄 · 달력에서 추가한 줄은 둘 다 null.
--   * 저장 함수가 원래 줄의 값을 DB 에서 직접 읽어 새 값과 비교하고, 다르면 로그를 남긴다.
--     상태만이 아니라 상세 내용이 바뀌어도 남긴다 (칸 값 전체를 비교).
--   * 원래 줄이 없는 줄(새 줄 · 엑셀 줄)은 값이 비어 있지 않으면 「없음 → 값」으로 남긴다.
--   * 판 저장과 같은 처리 안에서 남기므로, 로그만 빠지거나 로그만 남는 일은 없다.
--   * 줄에 source_version_id 키가 아예 없으면(예전 화면) 로그를 남기지 않는다.
--     그래서 이 SQL 과 화면 배포는 어느 쪽을 먼저 해도 저장은 그대로 된다.
--     다만 등록 화면의 「변경 기록」은 get_schedule_status_history 가 있어야 보이므로 이 SQL 을 먼저 넣는다.
--   * 판을 지워도 로그는 남는다 (version_id 만 null 이 되고, 판 날짜 · 글자 · 배 이름 등 사본은 그대로).
--     version_label 은 저장 당시 글자다. 이후 판을 지워 글자가 다시 매겨져도 로그는 바뀌지 않는다.
--   * 「누가」 = 저장한 사람(changed_by = auth.uid()), 「언제」 = 저장한 시각.
--
-- 마지막 변경 물려받기 (등록 화면의 출입신청 · 자재준비 칸에서 「누가 언제 바꿨는지」를 보기 위해)
--   * 로그는 값이 바뀐 저장에만 생긴다. 그래서 저장할 때마다 줄마다 「이 칸의 마지막 변경 로그」를
--     schedule_row_status_refs 에 적어 둔다. 값이 그대로면 원래 줄의 것을 그대로 물려받고,
--     바뀌면 새 로그로 바뀐다. 새 로그는 prev_log_id 로 직전 로그를 가리켜, 이전 변경도 차례로 따라갈 수 있다.
--   * 원래 줄이 없는 줄(새 줄 · 엑셀 줄)은 거기서 기록이 새로 시작한다.
--   * 이 기능을 넣기 전에 저장된 판은 물려줄 기록이 없다 (「기록 없음」).

create table if not exists public.schedule_status_logs (
  id bigint generated always as identity primary key,
  version_id uuid references public.schedule_versions (id) on delete set null,
  schedule_date date not null,
  version_label text not null,
  position int not null,
  field text not null check (field in ('entry_application', 'material_prep')),
  old_value text,
  new_value text not null,
  source_version_id uuid,
  source_position int,
  ship_name text not null default '',
  engine_type text not null default '',
  work_location text not null default '',
  period text not null default '',
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  prev_log_id bigint references public.schedule_status_logs (id)
);

comment on table public.schedule_status_logs is
  '일정표 출입신청 · 자재준비 변경 로그. save_schedule_version 만 기록한다. old_value null = 이전 값 없음(새 줄 · 엑셀 줄).';

create index if not exists schedule_status_logs_changed_at_idx
  on public.schedule_status_logs (changed_at desc);

create index if not exists schedule_status_logs_version_id_idx
  on public.schedule_status_logs (version_id);

alter table public.schedule_status_logs enable row level security;

revoke all on table public.schedule_status_logs from anon, authenticated;
grant select on table public.schedule_status_logs to authenticated;

drop policy if exists schedule_status_logs_select_authenticated on public.schedule_status_logs;
create policy schedule_status_logs_select_authenticated
  on public.schedule_status_logs
  for select
  to authenticated
  using (true);

-- 판의 각 줄이 물려받은 「마지막 변경 로그」. 판을 지우면 같이 지워진다 (로그 자체는 남음).
create table if not exists public.schedule_row_status_refs (
  version_id uuid not null references public.schedule_versions (id) on delete cascade,
  position int not null,
  entry_log_id bigint references public.schedule_status_logs (id),
  material_log_id bigint references public.schedule_status_logs (id),
  primary key (version_id, position)
);

comment on table public.schedule_row_status_refs is
  '판의 줄마다 출입신청 · 자재준비의 마지막 변경 로그. 값이 그대로면 원래 줄의 것을 물려받는다. save_schedule_version 만 기록한다.';

alter table public.schedule_row_status_refs enable row level security;

revoke all on table public.schedule_row_status_refs from anon, authenticated;
grant select on table public.schedule_row_status_refs to authenticated;

drop policy if exists schedule_row_status_refs_select_authenticated on public.schedule_row_status_refs;
create policy schedule_row_status_refs_select_authenticated
  on public.schedule_row_status_refs
  for select
  to authenticated
  using (true);

-- 저장 함수: 20261117075548 정의에 로그 기록만 더한다. 받는 값(시그니처)은 그대로라 함수가 두 개로 늘지 않는다.
create or replace function public.save_schedule_version(
  p_schedule_date date,
  p_rows jsonb,
  p_source_filename text default null,
  p_cell_merges jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_label text;
  v_version_id uuid;
  v_row jsonb;
  v_row_id uuid;
  v_pos int := 0;
  v_existing text[];
  v_hash text;
  v_cc text; v_ct text; v_sn text; v_et text; v_wl text; v_pe text;
  v_wi text; v_mp text; v_tm text; v_car text; v_yp text; v_rm text;
  v_ea text; v_mat text;
  v_all_empty boolean;
  v_merges jsonb := '[]'::jsonb;
  v_merge jsonb;
  v_field text;
  v_start int;
  v_end int;
  v_src_version_text text;
  v_src_position_text text;
  v_src_version uuid;
  v_src_position int;
  v_has_source boolean;
  v_old_ea text;
  v_old_mat text;
  v_src_entry_log bigint;
  v_src_mat_log bigint;
  v_entry_log bigint;
  v_mat_log bigint;
  v_allowed_fields text[] := array[
    'customerCompany',
    'customerContact',
    'shipName',
    'engineType',
    'workLocation',
    'period',
    'workItem',
    'manpower',
    'teamMember',
    'car',
    'yardPic',
    'remark',
    'entryApplication',
    'materialPrep'
  ];
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.';
  end if;

  if p_schedule_date is null then
    raise exception 'schedule_date가 필요합니다.';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '행 데이터가 올바르지 않습니다.';
  end if;

  if p_cell_merges is not null and jsonb_typeof(p_cell_merges) <> 'array' then
    raise exception '셀 병합 데이터가 올바르지 않습니다.';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('schedule_version:' || p_schedule_date::text, 0)
  );

  select coalesce(array_agg(version_label), '{}'::text[])
  into v_existing
  from public.schedule_versions
  where schedule_date = p_schedule_date;

  v_label := public.schedule_next_version_label(v_existing);

  insert into public.schedule_versions (
    schedule_date,
    version_label,
    created_by,
    source_filename,
    cell_merges
  ) values (
    p_schedule_date,
    v_label,
    v_uid,
    nullif(btrim(coalesce(p_source_filename, '')), ''),
    '[]'::jsonb
  )
  returning id into v_version_id;

  for v_row in
    select value from jsonb_array_elements(p_rows)
  loop
    v_cc := coalesce(v_row->>'customer_company', v_row->>'customerCompany', '');
    v_ct := coalesce(v_row->>'customer_contact', v_row->>'customerContact', '');
    v_sn := coalesce(v_row->>'ship_name', v_row->>'shipName', '');
    v_et := coalesce(v_row->>'engine_type', v_row->>'engineType', '');
    v_wl := coalesce(v_row->>'work_location', v_row->>'workLocation', '');
    v_pe := coalesce(v_row->>'period', '');
    v_wi := coalesce(v_row->>'work_item', v_row->>'workItem', '');
    v_mp := coalesce(v_row->>'manpower', '');
    v_tm := coalesce(v_row->>'team_member', v_row->>'teamMember', '');
    v_car := coalesce(v_row->>'car', '');
    v_yp := coalesce(v_row->>'yard_pic', v_row->>'yardPic', '');
    v_rm := coalesce(v_row->>'remark', '');
    v_ea := coalesce(v_row->>'entry_application', v_row->>'entryApplication', '');
    v_mat := coalesce(v_row->>'material_prep', v_row->>'materialPrep', '');

    v_all_empty :=
      public.normalize_schedule_text(v_cc) = ''
      and public.normalize_schedule_text(v_ct) = ''
      and public.normalize_schedule_text(v_sn) = ''
      and public.normalize_schedule_text(v_et) = ''
      and public.normalize_schedule_text(v_wl) = ''
      and public.normalize_schedule_text(v_pe) = ''
      and public.normalize_schedule_text(v_wi) = ''
      and public.normalize_schedule_text(v_mp) = ''
      and public.normalize_schedule_text(v_tm) = ''
      and public.normalize_schedule_text(v_car) = ''
      and public.normalize_schedule_text(v_yp) = ''
      and public.normalize_schedule_text(v_rm) = ''
      and public.normalize_schedule_text(v_ea) = ''
      and public.normalize_schedule_text(v_mat) = '';

    if v_all_empty then
      continue;
    end if;

    v_pos := v_pos + 1;
    v_hash := public.schedule_row_content_hash(
      v_cc, v_ct, v_sn, v_et, v_wl, v_pe, v_wi, v_mp, v_tm, v_car, v_yp, v_rm, v_ea, v_mat
    );

    insert into public.schedule_rows (
      customer_company, customer_contact, ship_name, engine_type,
      work_location, period, work_item, manpower, team_member,
      car, yard_pic, remark, entry_application, material_prep
    ) values (
      v_cc, v_ct, v_sn, v_et, v_wl, v_pe, v_wi, v_mp, v_tm, v_car, v_yp, v_rm, v_ea, v_mat
    )
    on conflict (content_hash) do nothing;

    select id into v_row_id
    from public.schedule_rows
    where content_hash = v_hash;

    if v_row_id is null then
      raise exception '행 저장에 실패했습니다. (position %)', v_pos;
    end if;

    insert into public.schedule_version_rows (version_id, row_id, position)
    values (v_version_id, v_row_id, v_pos);

    -- 출입신청 · 자재준비 변경 로그 + 마지막 변경 물려받기 (줄에 source_version_id 키가 있을 때만)
    if v_row ? 'source_version_id' then
      v_src_version_text := nullif(btrim(coalesce(v_row->>'source_version_id', '')), '');
      v_src_position_text := nullif(btrim(coalesce(v_row->>'source_position', '')), '');
      v_src_version := null;
      v_src_position := null;
      v_has_source := false;
      v_old_ea := null;
      v_old_mat := null;
      v_src_entry_log := null;
      v_src_mat_log := null;

      if v_src_version_text is not null then
        if v_src_version_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or v_src_position_text is null
          or v_src_position_text !~ '^[0-9]{1,6}$' then
          raise exception '원래 줄 정보가 올바르지 않습니다. (position %)', v_pos;
        end if;
        v_src_version := v_src_version_text::uuid;
        v_src_position := v_src_position_text::int;

        select r.entry_application, r.material_prep
        into v_old_ea, v_old_mat
        from public.schedule_version_rows vr
        join public.schedule_rows r on r.id = vr.row_id
        where vr.version_id = v_src_version
          and vr.position = v_src_position;

        v_has_source := found;

        if v_has_source then
          select ref.entry_log_id, ref.material_log_id
          into v_src_entry_log, v_src_mat_log
          from public.schedule_row_status_refs ref
          where ref.version_id = v_src_version
            and ref.position = v_src_position;
        end if;
      end if;

      -- 값이 그대로면 원래 줄의 마지막 변경을 물려받는다
      v_entry_log := v_src_entry_log;
      v_mat_log := v_src_mat_log;

      if (v_has_source
            and public.normalize_schedule_text(coalesce(v_old_ea, ''))
                <> public.normalize_schedule_text(v_ea))
         or (not v_has_source and public.normalize_schedule_text(v_ea) <> '') then
        insert into public.schedule_status_logs (
          version_id, schedule_date, version_label, position, field,
          old_value, new_value, source_version_id, source_position,
          ship_name, engine_type, work_location, period, changed_by, prev_log_id
        ) values (
          v_version_id, p_schedule_date, v_label, v_pos, 'entry_application',
          case when v_has_source then coalesce(v_old_ea, '') else null end, v_ea,
          v_src_version, v_src_position,
          v_sn, v_et, v_wl, v_pe, v_uid, v_src_entry_log
        )
        returning id into v_entry_log;
      end if;

      if (v_has_source
            and public.normalize_schedule_text(coalesce(v_old_mat, ''))
                <> public.normalize_schedule_text(v_mat))
         or (not v_has_source and public.normalize_schedule_text(v_mat) <> '') then
        insert into public.schedule_status_logs (
          version_id, schedule_date, version_label, position, field,
          old_value, new_value, source_version_id, source_position,
          ship_name, engine_type, work_location, period, changed_by, prev_log_id
        ) values (
          v_version_id, p_schedule_date, v_label, v_pos, 'material_prep',
          case when v_has_source then coalesce(v_old_mat, '') else null end, v_mat,
          v_src_version, v_src_position,
          v_sn, v_et, v_wl, v_pe, v_uid, v_src_mat_log
        )
        returning id into v_mat_log;
      end if;

      if v_entry_log is not null or v_mat_log is not null then
        insert into public.schedule_row_status_refs (
          version_id, position, entry_log_id, material_log_id
        ) values (
          v_version_id, v_pos, v_entry_log, v_mat_log
        );
      end if;
    end if;
  end loop;

  if v_pos = 0 then
    raise exception '저장할 일정 행이 없습니다.';
  end if;

  if p_cell_merges is not null then
    for v_merge in
      select value from jsonb_array_elements(p_cell_merges)
    loop
      v_field := coalesce(v_merge->>'field', '');
      begin
        v_start := (v_merge->>'start')::int;
        v_end := (v_merge->>'end')::int;
      exception
        when others then
          raise exception '셀 병합 범위가 올바르지 않습니다.';
      end;

      if not (v_field = any (v_allowed_fields)) then
        raise exception '셀 병합 필드가 올바르지 않습니다: %', v_field;
      end if;

      if v_start is null or v_end is null or v_start < 1 or v_end < v_start or v_end > v_pos then
        raise exception '셀 병합 범위가 행 수를 벗어났습니다. (%-% / %)', v_start, v_end, v_pos;
      end if;

      v_merges := v_merges || jsonb_build_array(
        jsonb_build_object(
          'field', v_field,
          'start', v_start,
          'end', v_end
        )
      );
    end loop;
  end if;

  update public.schedule_versions
  set cell_merges = v_merges
  where id = v_version_id;

  return jsonb_build_object(
    'version_id', v_version_id,
    'schedule_date', p_schedule_date,
    'version_label', v_label,
    'version_key', p_schedule_date::text || v_label,
    'row_count', v_pos
  );
end;
$$;

comment on function public.save_schedule_version(date, jsonb, text, jsonb) is
  'Save schedule sheet with optional cell merges; allocate next A–Z label at save time; log entry_application / material_prep changes.';

grant execute on function public.save_schedule_version(date, jsonb, text, jsonb) to authenticated;

-- 등록 화면: 저장된 판의 한 칸(출입신청 · 자재준비) 변경 기록. 마지막 변경부터 직전 변경 순으로.
-- 호출한 사람 권한으로 읽는다 (로그 · 물려받기 표 · profiles 모두 로그인한 사람은 읽기 가능).
create or replace function public.get_schedule_status_history(
  p_version_id uuid,
  p_position int,
  p_field text,
  p_limit int default 10
)
returns table (
  id bigint,
  changed_at timestamptz,
  changed_by uuid,
  changed_by_name text,
  old_value text,
  new_value text,
  schedule_date date,
  version_label text
)
language sql
stable
security invoker
set search_path = public
as $$
  with recursive chain as (
    select l.id, l.prev_log_id, l.changed_at, l.changed_by, l.old_value, l.new_value,
           l.schedule_date, l.version_label, 1 as depth
    from public.schedule_row_status_refs ref
    join public.schedule_status_logs l
      on l.id = case p_field
                  when 'entry_application' then ref.entry_log_id
                  when 'material_prep' then ref.material_log_id
                end
    where ref.version_id = p_version_id
      and ref.position = p_position
    union all
    select l.id, l.prev_log_id, l.changed_at, l.changed_by, l.old_value, l.new_value,
           l.schedule_date, l.version_label, c.depth + 1
    from chain c
    join public.schedule_status_logs l on l.id = c.prev_log_id
    where c.depth < least(greatest(coalesce(p_limit, 10), 1), 50)
  )
  select c.id, c.changed_at, c.changed_by, p.name, c.old_value, c.new_value,
         c.schedule_date, c.version_label
  from chain c
  left join public.profiles p on p.id = c.changed_by
  order by c.depth;
$$;

revoke all on function public.get_schedule_status_history(uuid, int, text, int) from public, anon;
grant execute on function public.get_schedule_status_history(uuid, int, text, int) to authenticated;

notify pgrst, 'reload schema';
