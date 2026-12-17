-- 2-3 review only. Requires 1.5 transfer schema + 2-1 + phase2-2 transfer RPC.
-- reverse_inventory_transfer: admin-only full-slip reversal (purpose=reversal).
-- Does not mutate or delete the original transfer. All stock work is one transaction.
BEGIN;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.assert_admin()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
    ) THEN
        RAISE EXCEPTION '전표 취소는 관리자만 할 수 있습니다.' USING ERRCODE = '42501';
    END IF;
END;
$$;

-- Earliest valid successor that still depends on p_transfer_id's movement.
CREATE OR REPLACE FUNCTION inventory_transfer_internal.blocking_successor(
    p_transfer_id uuid
) RETURNS TABLE(transfer_id uuid, transfer_no text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH target AS (
        -- The trigger assigns the global sequence after item locks. Statement
        -- start time (and a random UUID tie-break) is not serialization order.
        SELECT split_part(h.transfer_no, '-', 3)::bigint AS serial_no, h.purpose,
               d.id AS line_id, d.item_id,
               d.from_location_id, d.from_slot_code,
               d.to_location_id, d.to_slot_code, d.original_line_id
        FROM public.inventory_transfers h
        JOIN public.inventory_transfer_items d ON d.transfer_id = h.id
        WHERE h.id = p_transfer_id
    ),
    valid AS (
        SELECT h.id, h.transfer_no, split_part(h.transfer_no, '-', 3)::bigint AS serial_no, d.item_id,
               d.from_location_id, d.from_slot_code,
               d.to_location_id, d.to_slot_code, d.original_line_id
        FROM public.inventory_transfers h
        JOIN public.inventory_transfer_items d ON d.transfer_id = h.id
        WHERE h.purpose <> 'reversal'
          AND h.id <> p_transfer_id
          AND NOT EXISTS (
              SELECT 1 FROM public.inventory_transfers r
              WHERE r.reversed_transfer_id = h.id
          )
    )
    SELECT v.id, v.transfer_no
    FROM valid v
    WHERE EXISTS (
        SELECT 1 FROM target t
        WHERE v.item_id = t.item_id
          AND v.serial_no > t.serial_no
          AND (
              v.original_line_id = t.line_id
              OR (
                  v.original_line_id IS NOT NULL
                  AND v.original_line_id IS NOT DISTINCT FROM t.original_line_id
                  AND v.from_location_id IS NOT DISTINCT FROM t.to_location_id
                  AND v.from_slot_code = t.to_slot_code
              )
              OR (
                  -- A factory return loses its origin tag on the next issue.
                  (t.original_line_id IS NULL OR t.purpose = 'return')
                  AND v.from_location_id IS NOT DISTINCT FROM t.to_location_id
                  AND v.from_slot_code = t.to_slot_code
              )
              OR (
                  -- Untracked deposit mix: later inbound into the same destination bin.
                  t.original_line_id IS NULL
                  AND v.to_location_id IS NOT DISTINCT FROM t.to_location_id
                  AND v.to_slot_code = t.to_slot_code
              )
          )
    )
    ORDER BY v.serial_no
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.reverse_inventory_transfer(
    p_request_id uuid,
    p_transfer_id uuid,
    p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_name text;
    v_reason text := btrim(coalesce(p_reason, ''));
    v_hash bytea;
    v_norm jsonb;
    v_existing public.inventory_transfers%ROWTYPE;
    v_orig public.inventory_transfers%ROWTYPE;
    v_block record;
    v_line public.inventory_transfer_items%ROWTYPE;
    v_item public.inventory_items%ROWTYPE;
    v_stock public.inventory_stocks%ROWTYPE;
    v_rev_type text;
    v_from_site text;
    v_to_site text;
    v_from_scope text;
    v_to_scope text;
    v_from_location_id uuid;
    v_to_location_id uuid;
    v_from_label text;
    v_to_label text;
    v_header_id uuid;
    v_line_no int := 0;
    v_ids uuid[] := '{}';
    v_locked_items uuid[];
    v_before numeric;
    v_after numeric;
    v_bin record;
    v_src uuid;
    v_dest_loc uuid;
    v_dest_slot text;
    v_to_locs uuid[];
    v_single_to uuid;
    v_totals jsonb;
BEGIN
    PERFORM inventory_transfer_internal.assert_admin();
    v_name := inventory_transfer_internal.actor_name();

    IF p_request_id IS NULL OR p_transfer_id IS NULL THEN
        RAISE EXCEPTION '취소 요청이 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    IF v_reason = '' THEN
        RAISE EXCEPTION '취소 사유를 입력해 주세요.' USING ERRCODE = '22023';
    END IF;

    v_norm := jsonb_build_object(
        'op', 'reverse',
        'transfer_id', p_transfer_id,
        'reason', v_reason
    );
    v_hash := sha256(convert_to(v_norm::text, 'UTF8'));
    PERFORM pg_advisory_xact_lock(2202, hashtext(p_request_id::text));

    SELECT * INTO v_existing FROM public.inventory_transfers WHERE request_id = p_request_id;
    IF FOUND THEN
        IF v_existing.created_by = v_uid AND v_existing.request_hash = v_hash
           AND v_existing.purpose = 'reversal'
           AND v_existing.reversed_transfer_id = p_transfer_id THEN
            RETURN jsonb_build_object(
                'transfer_id', v_existing.id,
                'transfer_no', v_existing.transfer_no,
                'confirmed_at', v_existing.confirmed_at,
                'line_count', v_existing.line_count,
                'affected_item_ids', (
                    SELECT coalesce(jsonb_agg(DISTINCT item_id), '[]'::jsonb)
                    FROM public.inventory_transfer_items WHERE transfer_id = v_existing.id
                ),
                'replayed', true
            );
        END IF;
        RAISE EXCEPTION '중복 요청이 충돌합니다.' USING ERRCODE = '23505';
    END IF;

    SELECT * INTO v_orig FROM public.inventory_transfers WHERE id = p_transfer_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '취소할 전표를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
    END IF;
    IF v_orig.purpose = 'reversal' THEN
        RAISE EXCEPTION '역전표는 다시 취소할 수 없습니다.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.inventory_transfers r WHERE r.reversed_transfer_id = p_transfer_id
    ) THEN
        RAISE EXCEPTION '이미 취소된 전표입니다.' USING ERRCODE = '22023';
    END IF;

    -- Reverse route: swap sites; cross-site types flip dispatch↔inbound.
    v_from_site := v_orig.to_site;
    v_to_site := v_orig.from_site;
    v_rev_type := CASE v_orig.transfer_type
        WHEN 'dispatch' THEN 'inbound'
        WHEN 'inbound' THEN 'dispatch'
        ELSE v_orig.transfer_type
    END;

    SELECT array_agg(DISTINCT d.item_id ORDER BY d.item_id) INTO v_locked_items
    FROM public.inventory_transfer_items d WHERE d.transfer_id = p_transfer_id;
    IF v_locked_items IS NULL THEN
        RAISE EXCEPTION '전표 상세가 없습니다.' USING ERRCODE = '23514';
    END IF;

    PERFORM i.id FROM public.inventory_items i WHERE i.id = ANY(v_locked_items)
        ORDER BY i.id FOR UPDATE;
    -- Re-read after any concurrent move has committed (READ COMMITTED).
    SELECT * INTO v_block FROM inventory_transfer_internal.blocking_successor(p_transfer_id);
    IF FOUND THEN
        RAISE EXCEPTION '후속 전표 %를 먼저 취소해 주세요.', v_block.transfer_no
            USING ERRCODE = 'P0001';
    END IF;

    PERFORM l.id FROM public.inventory_locations l WHERE l.id IN (
        WITH RECURSIVE ancestors(id) AS (
            SELECT unnest(ARRAY(
                SELECT DISTINCT x FROM (
                    SELECT d.from_location_id AS x FROM public.inventory_transfer_items d
                    WHERE d.transfer_id = p_transfer_id
                    UNION ALL
                    SELECT d.to_location_id FROM public.inventory_transfer_items d
                    WHERE d.transfer_id = p_transfer_id
                ) q WHERE x IS NOT NULL
            ))
            UNION
            SELECT a.parent_id FROM public.inventory_locations a JOIN ancestors x ON a.id = x.id
        ) SELECT id FROM ancestors
    ) ORDER BY l.id FOR SHARE;
    PERFORM d.id FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers h ON d.transfer_id = h.id
        WHERE d.item_id = ANY(v_locked_items) AND h.transfer_type = 'dispatch' AND h.purpose = 'move'
        ORDER BY d.id FOR SHARE OF d;
    PERFORM s.id FROM public.inventory_stocks s WHERE s.item_id = ANY(v_locked_items)
        ORDER BY s.id FOR UPDATE;

    -- Validate restore endpoints and current destination stock (not stale from_stock_id).
    FOR v_line IN
        SELECT * FROM public.inventory_transfer_items
        WHERE transfer_id = p_transfer_id ORDER BY line_no
    LOOP
        SELECT * INTO v_item FROM public.inventory_items WHERE id = v_line.item_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION '품목이 삭제되어 취소할 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        IF v_item.unit IS DISTINCT FROM v_line.unit THEN
            RAISE EXCEPTION '품목 단위가 변경되어 안전하게 복원할 수 없습니다.'
                USING ERRCODE = 'IV002';
        END IF;
        -- Original source must still exist to restore into.
        IF v_line.from_location_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_locations l WHERE l.id = v_line.from_location_id
        ) THEN
            RAISE EXCEPTION '원래 위치가 삭제되어 취소할 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        IF v_line.to_location_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_locations l WHERE l.id = v_line.to_location_id
        ) THEN
            RAISE EXCEPTION '현재 재고 위치가 삭제되어 취소할 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;

        v_ids := array_append(v_ids, v_line.item_id);
    END LOOP;

    FOR v_bin IN
        SELECT item_id, to_location_id, to_slot_code, sum(quantity) AS required
        FROM public.inventory_transfer_items WHERE transfer_id = p_transfer_id
        GROUP BY item_id, to_location_id, to_slot_code
    LOOP
        SELECT * INTO v_stock FROM public.inventory_stocks s
        WHERE s.item_id = v_bin.item_id
          AND s.location_id IS NOT DISTINCT FROM v_bin.to_location_id
          AND s.slot_code = v_bin.to_slot_code
        FOR UPDATE;
        IF NOT FOUND OR v_stock.quantity < v_bin.required THEN
            RAISE EXCEPTION '취소에 필요한 재고가 부족합니다. 다른 전표로 유입된 재고는 사용할 수 없습니다.'
                USING ERRCODE = 'P0001';
        END IF;
    END LOOP;

    -- Header scopes: from = original destination; to may fan out to many original sources.
    v_from_scope := v_orig.to_scope;
    v_from_location_id := CASE WHEN v_from_scope = 'location' THEN v_orig.to_location_id END;
    SELECT array_agg(DISTINCT d.from_location_id) INTO v_to_locs
    FROM public.inventory_transfer_items d WHERE d.transfer_id = p_transfer_id;
    IF cardinality(v_to_locs) = 1 THEN
        v_single_to := v_to_locs[1];
        IF v_single_to IS NULL THEN
            v_to_scope := 'unlocated';
            v_to_location_id := NULL;
        ELSE
            v_to_scope := 'location';
            v_to_location_id := v_single_to;
        END IF;
    ELSE
        v_to_scope := 'site';
        v_to_location_id := NULL;
    END IF;

    IF v_from_scope = 'location' THEN
        v_from_label := inventory_transfer_internal.location_path(v_from_location_id);
    ELSIF v_from_scope = 'unlocated' THEN
        v_from_label := '공장 / 위치 미지정';
    ELSE
        v_from_label := CASE v_from_site WHEN 'factory' THEN '공장 전체' ELSE '작업팀 범위' END;
    END IF;
    IF v_to_scope = 'location' THEN
        v_to_label := inventory_transfer_internal.location_path(v_to_location_id);
    ELSIF v_to_scope = 'unlocated' THEN
        v_to_label := '공장 / 위치 미지정';
    ELSE
        v_to_label := CASE v_to_site WHEN 'factory' THEN '공장 전체' ELSE '작업팀 범위' END;
    END IF;

    SELECT coalesce(jsonb_object_agg(i.id::text, jsonb_build_object(
        'before', coalesce((SELECT sum(s.quantity) FROM public.inventory_stocks s WHERE s.item_id = i.id), 0)
    )), '{}'::jsonb)
    INTO v_totals
    FROM public.inventory_items i WHERE i.id = ANY(v_ids);

    INSERT INTO public.inventory_transfers(
        request_id, request_hash, transfer_type, purpose,
        from_site, to_site, from_scope, to_scope,
        from_location_id, to_location_id, from_label, to_label,
        line_count, created_by, created_by_name, memo, reversed_transfer_id
    ) VALUES (
        p_request_id, v_hash, v_rev_type, 'reversal',
        v_from_site, v_to_site, v_from_scope, v_to_scope,
        v_from_location_id, v_to_location_id, v_from_label, v_to_label,
        v_orig.line_count, v_uid, v_name, v_reason, p_transfer_id
    ) RETURNING id INTO v_header_id;

    FOR v_line IN
        SELECT * FROM public.inventory_transfer_items
        WHERE transfer_id = p_transfer_id ORDER BY line_no
    LOOP
        v_line_no := v_line_no + 1;
        SELECT * INTO STRICT v_item FROM public.inventory_items WHERE id = v_line.item_id;
        -- Current on-hand at original destination (do not trust original from_stock_id).
        SELECT s.id INTO v_src FROM public.inventory_stocks s
        WHERE s.item_id = v_line.item_id
          AND s.location_id IS NOT DISTINCT FROM v_line.to_location_id
          AND s.slot_code = v_line.to_slot_code;
        IF v_src IS NULL THEN
            RAISE EXCEPTION '취소에 필요한 재고가 부족합니다.' USING ERRCODE = 'P0001';
        END IF;
        v_dest_loc := v_line.from_location_id;
        v_dest_slot := v_line.from_slot_code;

        INSERT INTO public.inventory_transfer_items(
            transfer_id, line_no, item_id, from_stock_id,
            from_location_id, to_location_id, from_team_id, to_team_id,
            from_path, to_path, from_slot_code, to_slot_code, quantity,
            item_name, item_spec, unit, item_snapshot,
            original_line_id, reversed_line_id
        ) VALUES (
            v_header_id, v_line_no, v_line.item_id, v_src,
            v_line.to_location_id, v_line.from_location_id,
            v_line.to_team_id, v_line.from_team_id,
            v_line.to_path, v_line.from_path,
            v_line.to_slot_code, v_line.from_slot_code,
            v_line.quantity,
            v_item.name, v_line.item_spec, v_line.unit, v_line.item_snapshot,
            v_line.original_line_id, v_line.id
        );

        PERFORM inventory_transfer_internal.apply_move_qty(
            v_src, v_line.item_id, v_dest_loc, v_dest_slot, v_line.quantity
        );
    END LOOP;

    FOR v_src IN SELECT DISTINCT unnest(v_ids) LOOP
        v_before := (v_totals -> v_src::text ->> 'before')::numeric;
        SELECT coalesce(sum(quantity), 0) INTO v_after
        FROM public.inventory_stocks WHERE item_id = v_src;
        IF v_before IS DISTINCT FROM v_after THEN
            RAISE EXCEPTION '회사 전체 재고 수량이 변경되었습니다.' USING ERRCODE = '23514';
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'transfer_id', v_header_id,
        'transfer_no', (SELECT transfer_no FROM public.inventory_transfers WHERE id = v_header_id),
        'confirmed_at', (SELECT confirmed_at FROM public.inventory_transfers WHERE id = v_header_id),
        'line_count', v_line_no,
        'affected_item_ids', to_jsonb((SELECT array_agg(DISTINCT x) FROM unnest(v_ids) x)),
        'replayed', false
    );
END;
$$;

REVOKE ALL ON FUNCTION inventory_transfer_internal.assert_admin(),
    inventory_transfer_internal.blocking_successor(uuid)
    FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.reverse_inventory_transfer(uuid, uuid, text)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.reverse_inventory_transfer(uuid, uuid, text)
    TO authenticated;

COMMIT;
