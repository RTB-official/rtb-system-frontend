-- 이동 이력(이동 전표 목록 · 상세) 읽기.
--
-- inventory_transfers · inventory_transfer_items 는 직접 조회를 막아 두었다(20261217113942).
-- 표 권한은 그대로 두고, 읽기만 하는 함수 두 개를 연다. 쓰기 · 고치기 · 지우기는 하지 않는다.
-- 볼 수 있는 사람: 이동을 할 수 있는 사람과 같다(profiles.role 이 admin · staff).
--
-- 구분(kind): dispatch 반출(공장 → 작업팀) · return 반납(작업팀 → 공장)
--             · team_transfer 팀 간 이동 · relocation 위치이동(공장 안 · 같은 팀 안)
-- 취소 전표(purpose = reversal)는 목록에 따로 싣지 않고, 원래 전표를 「취소됨」으로 보인다.

CREATE OR REPLACE FUNCTION public.inventory_transfer_list(
    p_from date DEFAULT NULL,
    p_to date DEFAULT NULL,
    p_kind text DEFAULT NULL,
    p_from_site text DEFAULT NULL,
    p_to_site text DEFAULT NULL,
    p_status text DEFAULT NULL,
    p_query text DEFAULT NULL,
    p_limit integer DEFAULT 20,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    transfer_id uuid,
    transfer_no text,
    kind text,
    moved_at timestamptz,
    from_label text,
    to_label text,
    line_count integer,
    unit_totals jsonb,
    created_by_name text,
    reversed boolean,
    total_count bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE
    v_query text := nullif(btrim(coalesce(p_query, '')), '');
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'staff')
    ) THEN
        RAISE EXCEPTION '이동 이력을 볼 권한이 없습니다.' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    WITH base AS (
        SELECT
            t.*,
            CASE t.transfer_type
                WHEN 'dispatch' THEN 'dispatch'
                WHEN 'inbound' THEN 'return'
                WHEN 'team_transfer' THEN 'team_transfer'
                ELSE 'relocation'
            END AS kind,
            EXISTS (
                SELECT 1 FROM public.inventory_transfers rev
                WHERE rev.reversed_transfer_id = t.id
            ) AS reversed
        FROM public.inventory_transfers t
        WHERE t.purpose <> 'reversal'
          -- 기간은 한국 날짜 기준, 끝 날짜 포함
          AND (p_from IS NULL OR t.confirmed_at >= (p_from::timestamp AT TIME ZONE 'Asia/Seoul'))
          AND (p_to IS NULL OR t.confirmed_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Seoul'))
          AND (p_from_site IS NULL OR t.from_site = p_from_site)
          AND (p_to_site IS NULL OR t.to_site = p_to_site)
          AND (
              v_query IS NULL
              OR strpos(lower(t.transfer_no), lower(v_query)) > 0
              OR EXISTS (
                  SELECT 1 FROM public.inventory_transfer_items s
                  WHERE s.transfer_id = t.id
                    AND (
                        strpos(lower(s.item_name), lower(v_query)) > 0
                        OR strpos(lower(s.item_spec), lower(v_query)) > 0
                    )
              )
          )
    ),
    filtered AS (
        SELECT * FROM base b
        WHERE (p_kind IS NULL OR b.kind = p_kind)
          AND (
              p_status IS NULL
              OR (p_status = 'confirmed' AND NOT b.reversed)
              OR (p_status = 'reversed' AND b.reversed)
          )
    )
    SELECT
        f.id,
        f.transfer_no,
        f.kind,
        f.confirmed_at,
        f.from_label,
        f.to_label,
        f.line_count,
        coalesce((
            SELECT jsonb_agg(jsonb_build_object('unit', u.unit, 'quantity', u.qty) ORDER BY u.unit)
            FROM (
                SELECT s.unit, sum(s.quantity) AS qty
                FROM public.inventory_transfer_items s
                WHERE s.transfer_id = f.id
                GROUP BY s.unit
            ) u
        ), '[]'::jsonb),
        f.created_by_name,
        f.reversed,
        count(*) OVER ()
    FROM filtered f
    -- transfers_confirmed_idx (confirmed_at DESC, id DESC) 순서
    ORDER BY f.confirmed_at DESC, f.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)
    OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.inventory_transfer_detail(p_transfer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_t public.inventory_transfers%ROWTYPE;
    v_rev public.inventory_transfers%ROWTYPE;
    v_orig_no text;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'staff')
    ) THEN
        RAISE EXCEPTION '이동 이력을 볼 권한이 없습니다.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_t FROM public.inventory_transfers WHERE id = p_transfer_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_rev FROM public.inventory_transfers WHERE reversed_transfer_id = v_t.id;
    IF v_t.reversed_transfer_id IS NOT NULL THEN
        SELECT transfer_no INTO v_orig_no FROM public.inventory_transfers
        WHERE id = v_t.reversed_transfer_id;
    END IF;

    RETURN jsonb_build_object(
        'transfer', jsonb_build_object(
            'id', v_t.id,
            'transfer_no', v_t.transfer_no,
            'kind', CASE v_t.transfer_type
                WHEN 'dispatch' THEN 'dispatch'
                WHEN 'inbound' THEN 'return'
                WHEN 'team_transfer' THEN 'team_transfer'
                ELSE 'relocation'
            END,
            'purpose', v_t.purpose,
            'moved_at', v_t.confirmed_at,
            'from_label', v_t.from_label,
            'to_label', v_t.to_label,
            'line_count', v_t.line_count,
            'created_by_name', v_t.created_by_name,
            'memo', v_t.memo
        ),
        'reversed_by', CASE WHEN v_rev.id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', v_rev.id,
            'transfer_no', v_rev.transfer_no,
            'moved_at', v_rev.confirmed_at,
            'created_by_name', v_rev.created_by_name,
            'reason', v_rev.memo
        ) END,
        'reverses', CASE WHEN v_t.reversed_transfer_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', v_t.reversed_transfer_id,
            'transfer_no', v_orig_no
        ) END,
        'lines', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'line_no', s.line_no,
                'item_id', s.item_id,
                'item_name', s.item_name,
                'item_spec', s.item_spec,
                'unit', s.unit,
                'quantity', s.quantity,
                'from_path', s.from_path,
                'to_path', s.to_path,
                'from_slot_code', s.from_slot_code,
                'to_slot_code', s.to_slot_code
            ) ORDER BY s.line_no)
            FROM public.inventory_transfer_items s
            WHERE s.transfer_id = v_t.id
        ), '[]'::jsonb)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_transfer_list(date, date, text, text, text, text, text, integer, integer)
    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.inventory_transfer_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_transfer_list(date, date, text, text, text, text, text, integer, integer)
    TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_transfer_detail(uuid) TO authenticated;
