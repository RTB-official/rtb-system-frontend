-- 2-2 review only. Requires 1.5 transfer schema + 2-1 item writes.
-- Stock mutations for transfers run as definer; callers stay authenticated.
BEGIN;

-- Finite non-negative qty; trim rules already on transfer lines.
-- request_hash: PostgreSQL built-in SHA-256, no extension required.
ALTER TABLE public.inventory_stocks
    DROP CONSTRAINT IF EXISTS inventory_stocks_quantity_finite;
ALTER TABLE public.inventory_stocks
    ADD CONSTRAINT inventory_stocks_quantity_finite
    CHECK (quantity >= 0 AND quantity < 'Infinity'::numeric);
ALTER TABLE public.inventory_stocks
    DROP CONSTRAINT IF EXISTS inventory_stocks_slot_trim;
ALTER TABLE public.inventory_stocks
    ADD CONSTRAINT inventory_stocks_slot_trim
    CHECK (slot_code !~ '^[[:space:]]|[[:space:]]$');

-- Existing ops data: 0 duplicate bins (verified read-only). NULL location included.
CREATE UNIQUE INDEX IF NOT EXISTS inventory_stocks_item_bin_uidx
    ON public.inventory_stocks (item_id, location_id, slot_code) NULLS NOT DISTINCT;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.actor_name()
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    n text;
BEGIN
    SELECT nullif(btrim(p.name), '') INTO n FROM public.profiles p WHERE p.id = auth.uid();
    IF n IS NULL THEN
        RAISE EXCEPTION '프로필 이름을 확인할 수 없습니다.' USING ERRCODE = '42501';
    END IF;
    RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.assert_staff()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'staff')
    ) THEN
        RAISE EXCEPTION '재고 이동 권한이 없습니다.' USING ERRCODE = '42501';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.team_root(p_location_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    cur uuid := p_location_id;
    parent uuid;
    site text;
    visited uuid[] := '{}';
BEGIN
    IF p_location_id IS NULL THEN RETURN NULL; END IF;
    LOOP
        IF cur = ANY(visited) THEN RAISE EXCEPTION '작업팀 위치가 순환합니다.'; END IF;
        visited := array_append(visited, cur);
        SELECT l.parent_id, l.site INTO parent, site
        FROM public.inventory_locations l WHERE l.id = cur;
        IF NOT FOUND THEN
            RAISE EXCEPTION '보관 위치를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        IF site <> 'workteam' THEN
            RAISE EXCEPTION '작업팀 위치가 아닙니다.' USING ERRCODE = '22023';
        END IF;
        IF parent IS NULL THEN RETURN cur; END IF;
        cur := parent;
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.location_path(p_location_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    parts text[] := '{}';
    cur uuid := p_location_id;
    nm text;
    parent uuid;
    visited uuid[] := '{}';
BEGIN
    IF p_location_id IS NULL THEN RETURN '위치 미지정'; END IF;
    LOOP
        IF cur = ANY(visited) THEN RAISE EXCEPTION '보관 위치가 순환합니다.'; END IF;
        visited := array_append(visited, cur);
        SELECT l.name, l.parent_id INTO nm, parent
        FROM public.inventory_locations l WHERE l.id = cur;
        IF NOT FOUND THEN
            RAISE EXCEPTION '보관 위치를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        parts := nm || parts;
        EXIT WHEN parent IS NULL;
        cur := parent;
    END LOOP;
    RETURN array_to_string(parts, ' / ');
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.site_of_stock(
    p_location_id uuid, p_item_site text
) RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE
        WHEN p_location_id IS NULL THEN p_item_site
        ELSE (SELECT l.site FROM public.inventory_locations l WHERE l.id = p_location_id)
    END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.item_snapshot(p_item_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    i public.inventory_items%ROWTYPE;
    c record;
    f jsonb;
    g jsonb;
    b jsonb;
    groups_raw jsonb;
    fields jsonb := '[]';
    groups jsonb := '[]';
    chain jsonb := '[]';
    parts text[] := '{}';
    field_index jsonb := '{}';
    idx integer;
    label_key text;
    val text;
    labels jsonb := '{}';
BEGIN
    SELECT * INTO STRICT i FROM public.inventory_items WHERE id = p_item_id;
    -- Match inventoryApi.ts: ancestors from depth 4 (or uncategorized),
    -- then disabled inherited IDs, then the leaf's own definitions.
    FOR c IN
        WITH RECURSIVE parents AS (
            SELECT id,parent_id,name,metadata,ARRAY[id] AS seen
            FROM public.inventory_categories WHERE id = i.category_id
            UNION ALL
            SELECT a.id,a.parent_id,a.name,a.metadata,p.seen || a.id
            FROM public.inventory_categories a JOIN parents p ON a.id = p.parent_id
            WHERE NOT a.id = ANY(p.seen)
        )
        SELECT *, row_number() OVER (ORDER BY cardinality(seen) DESC) AS depth
        FROM parents ORDER BY cardinality(seen) DESC
    LOOP
        chain := chain || jsonb_build_object('id',c.id,'name',c.name,'metadata',c.metadata);
        IF c.id = i.category_id THEN
            SELECT coalesce(jsonb_agg(x ORDER BY n),'[]') INTO fields
            FROM jsonb_array_elements(fields) WITH ORDINALITY a(x,n)
            WHERE NOT coalesce((c.metadata->'disabledInheritedFieldIds') ? (x->>'id'),false);
            SELECT coalesce(jsonb_agg(x ORDER BY n),'[]') INTO groups
            FROM jsonb_array_elements(groups) WITH ORDINALITY a(x,n)
            WHERE NOT coalesce((c.metadata->'disabledInheritedButtonGroupIds') ? (x->>'id'),false);
            field_index := '{}';
            FOR idx IN 0..jsonb_array_length(fields)-1 LOOP
                field_index := field_index || jsonb_build_object(fields->idx->>'id',idx,
                    'label:' || lower(fields->idx->>'label'),idx);
            END LOOP;
        ELSIF c.depth < 4 AND coalesce(c.metadata->>'systemKey','') <> 'uncategorized'
              AND c.name NOT IN ('미분류','카테고리 미정','카테고리 없음') THEN
            CONTINUE;
        END IF;
        IF jsonb_typeof(c.metadata->'formFields') = 'array' THEN
            FOR f IN
                SELECT x || jsonb_build_object('id',coalesce(nullif(x->>'id',''),'field-'||(n-1)),
                    'label',btrim(x->>'label'), 'unit',CASE WHEN x->>'kind'='date' THEN ''
                        ELSE btrim(coalesce(x->>'unit','')) END)
                FROM jsonb_array_elements(c.metadata->'formFields') WITH ORDINALITY a(x,n)
                WHERE btrim(x->>'label') <> '' ORDER BY n
            LOOP
                label_key := 'label:' || lower(f->>'label');
                idx := coalesce((field_index->>(f->>'id'))::integer,(field_index->>label_key)::integer,
                                jsonb_array_length(fields));
                fields := jsonb_set(fields,ARRAY[idx::text],f);
                field_index := field_index || jsonb_build_object(f->>'id',idx,label_key,idx);
            END LOOP;
        END IF;
        groups_raw := c.metadata->'formButtonGroups';
        IF jsonb_typeof(groups_raw) IS DISTINCT FROM 'array' THEN
            IF jsonb_typeof(c.metadata->'formButtons') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
            groups_raw := jsonb_build_array(jsonb_build_object('id','legacy-button-group',
                'name','버튼','selection','multiple','buttons',c.metadata->'formButtons'));
        END IF;
        FOR g IN
            SELECT x || jsonb_build_object('id',coalesce(nullif(x->>'id',''),'button-group-'||(n-1)),
                'name',coalesce(nullif(btrim(x->>'name'),''),'그룹 '||n),
                'selection',CASE WHEN x->>'selection'='single' THEN 'single' ELSE 'multiple' END,
                'buttons',coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'id',coalesce(nullif(y->>'id',''),'button-'||(k-1)), 'label',btrim(y->>'label')) ORDER BY k)
                    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(x->'buttons')='array'
                        THEN x->'buttons' ELSE '[]'::jsonb END) WITH ORDINALITY a2(y,k)
                    WHERE btrim(y->>'label')<>''),'[]'::jsonb))
            FROM jsonb_array_elements(groups_raw) WITH ORDINALITY a(x,n)
            WHERE jsonb_typeof(x)='object' ORDER BY n
        LOOP
            SELECT n-1 INTO idx FROM jsonb_array_elements(groups) WITH ORDINALITY a(x,n)
            WHERE x->>'id'=g->>'id';
            groups := jsonb_set(groups,ARRAY[coalesce(idx,jsonb_array_length(groups))::text],g);
        END LOOP;
    END LOOP;
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(fields) x
                   WHERE x->>'id'='default-quantity' OR x->>'label'='수량') THEN
        fields := '[{"id":"default-quantity","label":"수량","unit":"EA"}]'::jsonb || fields;
    END IF;
    FOR f IN SELECT value FROM jsonb_array_elements(fields) LOOP
        CONTINUE WHEN f->>'id'='default-quantity' OR f->>'label'='수량' OR f->>'kind'='date';
        val := btrim(i.metadata->'fieldValues'->>(f->>'id'), E' \t\n\r');
        IF val <> '' THEN parts := array_append(parts,concat_ws(' ',val,nullif(f->>'unit',''))); END IF;
    END LOOP;
    FOR g IN SELECT value FROM jsonb_array_elements(groups) LOOP
        FOR b IN SELECT value FROM jsonb_array_elements(g->'buttons') LOOP
            labels := labels || jsonb_build_object(b->>'id',b->>'label');
        END LOOP;
    END LOOP;
    FOR g IN SELECT value FROM jsonb_array_elements(groups) LOOP
        FOR b IN SELECT value FROM jsonb_array_elements(g->'buttons') LOOP
            IF (i.metadata->'activeButtonIds') ? (b->>'id') THEN
                parts := array_append(parts,labels->>(b->>'id'));
            END IF;
        END LOOP;
    END LOOP;
    RETURN jsonb_build_object(
        'raw_spec', coalesce(i.spec, ''),
        'metadata', coalesce(i.metadata, '{}'::jsonb),
        'category_chain',chain, 'fields',fields, 'button_groups',groups,
        'display_spec',coalesce(nullif(array_to_string(parts,' · '),''),btrim(coalesce(i.spec,'')))
    );
END;
$$;

-- Open dispatch origins (FIFO): remaining qty at a current bin for an item.
CREATE OR REPLACE FUNCTION inventory_transfer_internal.open_origins(
    p_item_id uuid,
    p_team_id uuid,
    p_location_id uuid,
    p_slot_code text
) RETURNS TABLE(origin_id uuid, remaining numeric, unit text, arrived_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH valid AS (
        SELECT d.*, h.transfer_type, h.purpose, h.confirmed_at
        FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers h ON h.id = d.transfer_id
        WHERE d.item_id = p_item_id AND h.purpose <> 'reversal'
          AND NOT EXISTS (
              SELECT 1 FROM public.inventory_transfers r WHERE r.reversed_transfer_id = h.id
          )
    ),
    origins AS (
        SELECT d.id, d.quantity, d.unit, d.confirmed_at AS dispatched_at
        FROM valid d
        WHERE d.item_id = p_item_id
          AND d.transfer_type = 'dispatch' AND d.purpose = 'move'
    ),
    legs AS (
        SELECT coalesce(original_line_id,id) AS origin_id, quantity AS delta
        FROM valid WHERE to_team_id=p_team_id AND to_location_id=p_location_id AND to_slot_code=p_slot_code
        UNION ALL
        SELECT original_line_id,-quantity FROM valid
        WHERE from_team_id=p_team_id AND from_location_id=p_location_id AND from_slot_code=p_slot_code
    )
    SELECT o.id, sum(l.delta), o.unit, o.dispatched_at
    FROM origins o JOIN legs l ON l.origin_id=o.id
    GROUP BY o.id,o.unit,o.dispatched_at HAVING sum(l.delta)>0
    ORDER BY o.dispatched_at,o.id;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.lock_bin(
    p_item_id uuid, p_location_id uuid, p_slot_code text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    sid uuid;
BEGIN
    -- Advisory lock for concurrent inserts into the same empty bin.
    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_item_id::text || '|' || coalesce(p_location_id::text, '') || '|' || p_slot_code, 0)
    );
    SELECT s.id INTO sid FROM public.inventory_stocks s
    WHERE s.item_id = p_item_id
      AND s.location_id IS NOT DISTINCT FROM p_location_id
      AND s.slot_code = p_slot_code
    FOR UPDATE;
    RETURN sid;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.apply_move_qty(
    p_from_stock_id uuid,
    p_item_id uuid,
    p_to_location_id uuid,
    p_to_slot_code text,
    p_qty numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    src public.inventory_stocks%ROWTYPE;
    dest uuid;
BEGIN
    SELECT * INTO STRICT src FROM public.inventory_stocks WHERE id = p_from_stock_id FOR UPDATE;
    IF src.item_id <> p_item_id OR src.quantity < p_qty THEN
        RAISE EXCEPTION '재고가 부족합니다.' USING ERRCODE = 'P0001';
    END IF;
    dest := inventory_transfer_internal.lock_bin(p_item_id, p_to_location_id, p_to_slot_code);
    IF dest IS NOT DISTINCT FROM p_from_stock_id THEN
        RAISE EXCEPTION '출발과 도착이 같습니다.' USING ERRCODE = '22023';
    END IF;
    IF dest IS NULL AND p_qty = src.quantity THEN
        -- Relocate the same row so company total never dips to zero mid-statement.
        UPDATE public.inventory_stocks
        SET location_id = p_to_location_id, slot_code = p_to_slot_code
        WHERE id = src.id
        RETURNING id INTO dest;
    ELSE
        UPDATE public.inventory_stocks SET quantity = quantity - p_qty WHERE id = src.id;
        IF dest IS NULL THEN
            INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
            VALUES (p_item_id, p_to_location_id, p_to_slot_code, p_qty)
            RETURNING id INTO dest;
        ELSE
            UPDATE public.inventory_stocks SET quantity = quantity + p_qty WHERE id = dest;
            -- Only remove rows emptied by this move, after all slip lines exist.
            DELETE FROM public.inventory_stocks WHERE id=src.id AND quantity=0;
        END IF;
    END IF;
    RETURN dest;
END;
$$;

-- Initial stock rows for create_item (cutover-safe; no public edit_stocks).
CREATE OR REPLACE FUNCTION inventory_transfer_internal.apply_initial_stocks(
    p_item_id uuid, p_initial jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    cmd jsonb;
    loc uuid;
    slot text;
    qty numeric;
    item_site text;
BEGIN
    SELECT site INTO STRICT item_site FROM public.inventory_items WHERE id = p_item_id;
    FOR cmd IN SELECT value FROM jsonb_array_elements(p_initial) LOOP
        IF cmd->>'op' IS DISTINCT FROM 'add' THEN
            RAISE EXCEPTION '초기 재고만 등록할 수 있습니다.' USING ERRCODE = '22023';
        END IF;
        loc := (cmd->>'location_id')::uuid;
        slot := btrim(coalesce(cmd->>'slot_code', ''));
        qty := (cmd->>'quantity')::numeric;
        IF qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric THEN
            RAISE EXCEPTION '재고 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NULL AND cmd->>'site' IS DISTINCT FROM item_site THEN
            RAISE EXCEPTION '다른 사이트는 실제 보관 위치를 선택해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_locations WHERE id = loc AND site = cmd->>'site'
        ) THEN
            RAISE EXCEPTION '보관 위치가 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF inventory_transfer_internal.lock_bin(p_item_id, loc, slot) IS NOT NULL THEN
            RAISE EXCEPTION '이미 같은 위치와 슬롯에 재고가 있습니다.' USING ERRCODE = 'IV002';
        END IF;
        INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
        VALUES (p_item_id, loc, slot, qty);
    END LOOP;
END;
$$;

-- DEFINER: cutover 이후에도 authenticated가 stocks INSERT 권한 없이 등록 가능.
-- 세션 사용자 RLS를 우회하지 않도록 update_item_info(INVOKER)를 중첩 호출하지 않는다.
CREATE OR REPLACE FUNCTION public.inventory_create_item(
    p_item_id uuid, p_site text, p_unit text, p_patch jsonb, p_initial jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    meta jsonb := '{}'::jsonb;
    delta jsonb := coalesce(p_patch->'metadata', '{}'::jsonb);
    photo jsonb;
    path text;
BEGIN
    PERFORM inventory_transfer_internal.assert_staff();
    PERFORM inventory_transfer_internal.actor_name();
    IF p_site NOT IN ('factory', 'workteam') OR coalesce(btrim(p_unit), '') = '' THEN
        RAISE EXCEPTION '사이트 또는 단위가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object'
       OR p_patch - ARRAY['name','spec','note','category_id','min_quantity','metadata','add_photos','remove_photos'] <> '{}'
       OR coalesce(btrim(p_patch->>'name'), '') = '' THEN
        RAISE EXCEPTION '허용되지 않은 기본정보 입력입니다.' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(delta) = 'object' THEN
        meta := delta;
        IF delta ? 'fieldValues' AND jsonb_typeof(delta->'fieldValues') <> 'object' THEN
            RAISE EXCEPTION '허용되지 않은 기본정보 입력입니다.' USING ERRCODE = '22023';
        END IF;
    END IF;
    INSERT INTO public.inventory_items(
        id, name, site, unit, created_by, spec, note, category_id, min_quantity, metadata
    ) VALUES (
        p_item_id, btrim(p_patch->>'name'), p_site, p_unit, auth.uid(),
        coalesce(p_patch->>'spec', ''), coalesce(p_patch->>'note', ''),
        (p_patch->>'category_id')::uuid, coalesce((p_patch->>'min_quantity')::numeric, 0), meta
    );
    PERFORM inventory_transfer_internal.apply_initial_stocks(p_item_id, p_initial);
    FOR photo IN SELECT value FROM jsonb_array_elements(coalesce(p_patch->'add_photos', '[]'::jsonb)) LOOP
        path := photo->>'storage_path';
        IF path IS NULL OR NOT starts_with(path, auth.uid()::text || '/' || p_item_id::text || '/') THEN
            RAISE insufficient_privilege;
        END IF;
        INSERT INTO public.inventory_item_photos(item_id, storage_path, file_name, content_type, sort_order)
        VALUES (p_item_id, path, photo->>'file_name', photo->>'content_type', (photo->>'sort_order')::integer);
    END LOOP;
    RETURN jsonb_build_object('id', p_item_id);
END;
$$;

-- Legacy callers must never mutate a bin outside the transfer ledger.
CREATE OR REPLACE FUNCTION public.inventory_edit_stocks(
    p_item_id uuid, p_changes jsonb,
    p_revision bigint DEFAULT NULL, p_patch jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION '위치 변경은 이동전표로 처리해 주세요. 수량 조정은 지원하지 않습니다.'
        USING ERRCODE = '22023';
END;
$$;

-- Both public entry points use the same locks, allocation, totals and write path.
CREATE OR REPLACE FUNCTION inventory_transfer_internal.process_transfer(
    p_return boolean,
    p_request_id uuid,
    p_transfer_type text,
    p_from_scope text,
    p_from_location_id uuid,
    p_to_scope text,
    p_to_location_id uuid,
    p_lines jsonb,
    p_memo text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_name text;
    v_hash bytea;
    v_norm jsonb;
    v_existing public.inventory_transfers%ROWTYPE;
    v_from_site text;
    v_to_site text;
    v_from_label text;
    v_to_label text;
    v_header_id uuid;
    v_line jsonb;
    v_lines jsonb := '[]'::jsonb;
    v_exp jsonb;
    v_stock public.inventory_stocks%ROWTYPE;
    v_item public.inventory_items%ROWTYPE;
    v_qty numeric;
    v_slot text;
    v_to_slot text;
    v_from_team uuid;
    v_to_team uuid;
    v_origin uuid;
    v_need numeric;
    v_take numeric;
    v_orig record;
    v_line_no int := 0;
    v_req_sum numeric;
    v_before numeric;
    v_after numeric;
    v_item_id uuid;
    v_ids uuid[] := '{}';
    v_stock_ids uuid[] := '{}';
    v_purpose text := 'move';
    v_reserved numeric;
    v_tracked numeric;
    v_snapshot jsonb;
    v_snapshots jsonb;
    v_has_tracked boolean := false;
    v_has_direct boolean := false;
    v_locked_items uuid[];
    v_dest uuid;
BEGIN
    PERFORM inventory_transfer_internal.assert_staff();
    v_name := inventory_transfer_internal.actor_name();
    IF p_request_id IS NULL OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array'
       OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION '이동 요청이 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;

    v_from_site := CASE p_transfer_type
        WHEN 'dispatch' THEN 'factory'
        WHEN 'inbound' THEN 'workteam'
        WHEN 'team_transfer' THEN 'workteam'
        WHEN 'team_relocation' THEN 'workteam'
        WHEN 'relocation' THEN 'factory'
        ELSE NULL END;
    v_to_site := CASE p_transfer_type
        WHEN 'dispatch' THEN 'workteam'
        WHEN 'inbound' THEN 'factory'
        WHEN 'team_transfer' THEN 'workteam'
        WHEN 'team_relocation' THEN 'workteam'
        WHEN 'relocation' THEN 'factory'
        ELSE NULL END;
    IF v_from_site IS NULL THEN
        RAISE EXCEPTION '지원하지 않는 이동 유형입니다.' USING ERRCODE = '22023';
    END IF;
    IF p_from_scope IS NULL OR p_to_scope IS NULL OR p_from_scope NOT IN ('site', 'location', 'unlocated')
       OR p_to_scope NOT IN ('site', 'location', 'unlocated') THEN
        RAISE EXCEPTION '이동 범위가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    IF (p_from_scope = 'location') <> (p_from_location_id IS NOT NULL)
       OR (p_to_scope = 'location') <> (p_to_location_id IS NOT NULL)
       OR (p_from_scope = 'unlocated' AND v_from_site <> 'factory')
       OR (p_to_scope = 'unlocated' AND v_to_site <> 'factory') THEN
        RAISE EXCEPTION '출발/도착 범위가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;

    -- Canonical hash ignores client-provided names/paths.
    v_norm := jsonb_build_object(
        'return_path', p_return, 'transfer_type', p_transfer_type,
        'from_scope', p_from_scope,
        'from_location_id', p_from_location_id,
        'to_scope', p_to_scope,
        'to_location_id', p_to_location_id,
        'memo', coalesce(p_memo, ''),
        'lines', (
            SELECT coalesce(jsonb_agg(x ORDER BY x->>'from_stock_id', x->>'to_location_id',
                                      x->>'to_slot_code', x->>'quantity', x->>'original_line_id', x), '[]'::jsonb)
            FROM (
                SELECT jsonb_build_object(
                    'from_stock_id', e->>'from_stock_id',
                    'item_id', e->>'item_id',
                    'expected_revision', e->>'expected_revision',
                    'from_location_id', e->>'from_location_id',
                    'from_slot_code', btrim(coalesce(e->>'from_slot_code', '')),
                    'to_location_id', coalesce(e->>'to_location_id',p_to_location_id::text),
                    'to_slot_code', btrim(coalesce(e->>'to_slot_code', '')),
                    'quantity', trim_scale((e->>'quantity')::numeric)::text,
                    'original_line_id', e->>'original_line_id'
                ) AS x
                FROM jsonb_array_elements(p_lines) e
            ) q
        )
    );
    v_hash := sha256(convert_to(v_norm::text, 'UTF8'));
    -- Two-int namespace is distinct from the bigint bin advisory locks.
    PERFORM pg_advisory_xact_lock(2202, hashtext(p_request_id::text));

    SELECT * INTO v_existing FROM public.inventory_transfers WHERE request_id = p_request_id;
    IF FOUND THEN
        IF v_existing.created_by = v_uid AND v_existing.request_hash = v_hash THEN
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

    -- A site-scoped legacy header still needs one actual destination across its lines.
    v_dest := p_to_location_id;
    IF p_to_scope='site' THEN
        v_dest := (v_norm->'lines'->0->>'to_location_id')::uuid;
        IF v_dest IS NULL OR EXISTS (
            SELECT FROM jsonb_array_elements(v_norm->'lines') x
            WHERE (x->>'to_location_id')::uuid IS DISTINCT FROM v_dest
        ) THEN
            RAISE EXCEPTION '도착 위치는 한 곳만 지정해 주세요.' USING ERRCODE='22023';
        END IF;
    END IF;
    -- No stock, location or origin checks before replay. Lock the real item
    -- owners first, even when the request supplied a stale or incorrect item ID.
    SELECT array_agg(DISTINCT s.item_id) INTO v_locked_items
    FROM public.inventory_stocks s JOIN jsonb_array_elements(p_lines) e
        ON s.id=(e->>'from_stock_id')::uuid;
    PERFORM i.id FROM public.inventory_items i WHERE i.id=ANY(v_locked_items)
        ORDER BY i.id FOR UPDATE;
    PERFORM l.id FROM public.inventory_locations l WHERE l.id IN (
        WITH RECURSIVE ancestors(id) AS (
            SELECT unnest(ARRAY[p_from_location_id,v_dest] || ARRAY(
                SELECT s.location_id FROM public.inventory_stocks s WHERE s.item_id=ANY(v_locked_items)
            ))
            UNION
            SELECT a.parent_id FROM public.inventory_locations a JOIN ancestors x ON a.id=x.id
        ) SELECT id FROM ancestors
    ) ORDER BY l.id FOR SHARE;
    PERFORM d.id FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers h ON d.transfer_id=h.id
        WHERE d.item_id=ANY(v_locked_items) AND h.transfer_type='dispatch' AND h.purpose='move'
        ORDER BY d.id FOR SHARE OF d;
    -- Includes existing destinations. The item lock serializes missing bins.
    PERFORM s.id FROM public.inventory_stocks s WHERE s.item_id=ANY(v_locked_items)
        ORDER BY s.id FOR UPDATE;

    IF v_dest IS NOT NULL THEN
        v_to_label := inventory_transfer_internal.location_path(v_dest);
    ELSE
        v_to_label := '공장 / 위치 미지정';
    END IF;
    IF p_from_scope = 'location' THEN
        v_from_label := inventory_transfer_internal.location_path(p_from_location_id);
    ELSIF p_from_scope = 'unlocated' THEN
        v_from_label := '공장 / 위치 미지정';
    ELSE
        v_from_label := CASE v_from_site WHEN 'factory' THEN '공장 전체' ELSE '작업팀 범위' END;
    END IF;

    -- Reserve explicitly selected origins before allocating the unpinned rows.
    FOR v_line IN
        SELECT value FROM jsonb_array_elements(v_norm->'lines')
        ORDER BY value->>'from_stock_id', (value->>'original_line_id') IS NULL, value
    LOOP
        SELECT * INTO v_stock FROM public.inventory_stocks
        WHERE id = (v_line->>'from_stock_id')::uuid AND item_id=ANY(v_locked_items);
        IF NOT FOUND THEN
            RAISE EXCEPTION '출발 재고를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        SELECT * INTO v_item FROM public.inventory_items WHERE id = v_stock.item_id;
        IF (NOT p_return OR v_line->>'item_id' IS NOT NULL)
           AND v_item.id IS DISTINCT FROM (v_line->>'item_id')::uuid THEN
            RAISE EXCEPTION '품목 정보가 일치하지 않습니다.' USING ERRCODE = '22023';
        END IF;
        IF v_stock.revision IS DISTINCT FROM (v_line->>'expected_revision')::bigint THEN
            RAISE EXCEPTION '재고가 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
        END IF;
        v_slot := btrim(coalesce(v_line->>'from_slot_code', ''));
        IF (NOT p_return OR v_line->>'item_id' IS NOT NULL)
           AND (v_line->>'from_location_id')::uuid IS DISTINCT FROM v_stock.location_id THEN
            RAISE EXCEPTION '출발 위치가 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF (NOT p_return OR v_line->>'item_id' IS NOT NULL) AND v_stock.slot_code IS DISTINCT FROM v_slot THEN
            RAISE EXCEPTION '출발 슬롯이 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF inventory_transfer_internal.site_of_stock(v_stock.location_id, v_item.site) IS DISTINCT FROM v_from_site THEN
            RAISE EXCEPTION '출발 사이트가 올바르지 않습니다.' USING ERRCODE = '22023';
        END IF;
        IF p_from_scope = 'location' AND v_stock.location_id IS DISTINCT FROM p_from_location_id THEN
            RAISE EXCEPTION '출발 범위 밖의 재고입니다.' USING ERRCODE = '22023';
        END IF;
        IF p_from_scope = 'unlocated' AND v_stock.location_id IS NOT NULL THEN
            RAISE EXCEPTION '위치 미지정 재고만 선택할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_qty := (v_line->>'quantity')::numeric;
        IF v_qty IS NULL OR v_qty <= 0 OR v_qty >= 'Infinity'::numeric OR v_qty <> v_qty THEN
            RAISE EXCEPTION '이동 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF upper(v_item.unit) = 'EA' AND v_qty <> trunc(v_qty) THEN
            RAISE EXCEPTION 'EA 단위는 정수만 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_to_slot := btrim(coalesce(v_line->>'to_slot_code', ''));
        IF v_line->>'to_location_id' IS NOT NULL
           AND (v_line->>'to_location_id')::uuid IS DISTINCT FROM v_dest THEN
            RAISE EXCEPTION '도착 위치가 전표 범위와 다릅니다.' USING ERRCODE = '22023';
        END IF;
        IF v_stock.location_id IS NOT DISTINCT FROM v_dest AND v_stock.slot_code = v_to_slot THEN
            RAISE EXCEPTION '같은 위치와 슬롯으로는 이동할 수 없습니다.' USING ERRCODE = '22023';
        END IF;
        IF v_dest IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.inventory_locations l WHERE l.id = v_dest AND l.site = v_to_site
            ) THEN
                RAISE EXCEPTION '도착 위치가 올바르지 않습니다.' USING ERRCODE = '22023';
            END IF;
        ELSIF v_to_site <> 'factory' OR v_item.site <> 'factory' THEN
            RAISE EXCEPTION '공장 등록 품목만 공장 위치 미지정으로 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_from_team := CASE WHEN v_from_site = 'workteam'
            THEN inventory_transfer_internal.team_root(v_stock.location_id) ELSE NULL END;
        v_to_team := CASE WHEN v_to_site = 'workteam'
            THEN inventory_transfer_internal.team_root(v_dest) ELSE NULL END;
        IF p_transfer_type = 'team_transfer' AND v_from_team = v_to_team THEN
            RAISE EXCEPTION '다른 작업팀으로만 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;
        IF p_transfer_type = 'team_relocation' AND v_from_team IS DISTINCT FROM v_to_team THEN
            RAISE EXCEPTION '동일 작업팀 내부에서만 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_stock_ids := array_append(v_stock_ids, v_stock.id);
        v_ids := array_append(v_ids, v_item.id);
        v_origin := nullif(v_line->>'original_line_id','')::uuid;
        v_exp := jsonb_build_object(
            'stock',to_jsonb(v_stock), 'item',to_jsonb(v_item),
            'to_location_id',v_dest, 'to_slot',v_to_slot,
            'from_team',v_from_team, 'to_team',v_to_team);
        IF v_from_site = 'factory' THEN
            IF v_origin IS NOT NULL THEN
                RAISE EXCEPTION '공장 출발에는 원반출을 지정할 수 없습니다.' USING ERRCODE='22023';
            END IF;
            v_lines := v_lines || (v_exp || jsonb_build_object('qty',v_qty));
            CONTINUE;
        END IF;

        v_need := v_qty;
        v_tracked := 0;
        FOR v_orig IN
            SELECT * FROM inventory_transfer_internal.open_origins(
                v_item.id,v_from_team,v_stock.location_id,v_stock.slot_code
            ) ORDER BY arrived_at,origin_id
        LOOP
            v_tracked := v_tracked + v_orig.remaining;
            IF v_tracked > v_stock.quantity OR v_orig.unit IS DISTINCT FROM v_item.unit THEN
                RAISE EXCEPTION '원반출 잔량과 실제 재고를 확인해 주세요.' USING ERRCODE='IV002';
            END IF;
            IF p_transfer_type='inbound' AND NOT p_return THEN
                RAISE EXCEPTION '원반출 재고는 반납 전표로 처리해 주세요.';
            END IF;
            CONTINUE WHEN v_need=0 OR (v_origin IS NOT NULL AND v_orig.origin_id<>v_origin);
            SELECT coalesce(sum((x->>'qty')::numeric),0) INTO v_reserved
            FROM jsonb_array_elements(v_lines) x
            WHERE (x->'stock'->>'id')::uuid=v_stock.id AND (x->>'origin')::uuid=v_orig.origin_id;
            v_take := least(v_need,v_orig.remaining-v_reserved);
            CONTINUE WHEN v_take<=0;
            v_lines := v_lines || (v_exp || jsonb_build_object('qty',v_take,'origin',v_orig.origin_id));
            v_need := v_need-v_take;
            v_has_tracked := true;
        END LOOP;
        IF v_need > 0 THEN
            IF v_origin IS NOT NULL OR p_transfer_type='team_relocation'
               OR (p_return AND v_tracked>0) THEN
                RAISE EXCEPTION '해당 위치의 원반출 잔량이 부족합니다. 출처 없는 재고는 별도로 처리해 주세요.';
            END IF;
            v_has_direct := true;
            v_lines := v_lines || (v_exp || jsonb_build_object('qty',v_need));
        END IF;
    END LOOP;

    IF p_return AND v_has_tracked THEN
        IF v_has_direct THEN
            RAISE EXCEPTION '원반출 반납과 일반 반입은 별도 전표로 처리해 주세요.';
        END IF;
        v_purpose := 'return';
    END IF;
    -- Global outstanding limit, independent of local allocations across bins.
    IF EXISTS (
        SELECT FROM (
            SELECT (x->>'origin')::uuid AS id,sum((x->>'qty')::numeric) AS requested
            FROM jsonb_array_elements(v_lines) x WHERE x->>'origin' IS NOT NULL
            GROUP BY 1
        ) a JOIN public.inventory_transfer_items o ON o.id=a.id
        WHERE a.requested > o.quantity - (
            SELECT coalesce(sum(r.quantity),0)
            FROM public.inventory_transfer_items r JOIN public.inventory_transfers h ON h.id=r.transfer_id
            WHERE r.original_line_id=o.id AND h.purpose='return'
              AND NOT EXISTS (SELECT FROM public.inventory_transfers z WHERE z.reversed_transfer_id=h.id)
        )
    ) THEN
        RAISE EXCEPTION '원반출 잔량을 초과했습니다.';
    END IF;

    -- Aggregate qty per source stock
    FOR v_stock IN
        SELECT DISTINCT ON (s.id) s.*
        FROM public.inventory_stocks s
        WHERE s.id = ANY(v_stock_ids)
        ORDER BY s.id
    LOOP
        SELECT coalesce(sum((e->>'qty')::numeric), 0) INTO v_req_sum
        FROM jsonb_array_elements(v_lines) e
        WHERE (e->'stock'->>'id')::uuid = v_stock.id;
        IF v_req_sum > v_stock.quantity THEN
            RAISE EXCEPTION '재고가 부족합니다.' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;

    -- Company totals before mutation. Team totals only for relocation (avoid evaluating
    -- team_root on factory rows — planners may reorder AND predicates).
    v_norm := (
        SELECT coalesce(jsonb_object_agg(i.id::text, jsonb_build_object(
            'before', coalesce((SELECT sum(s.quantity) FROM public.inventory_stocks s WHERE s.item_id = i.id), 0),
            'team', CASE WHEN p_transfer_type = 'team_relocation' THEN coalesce((
                SELECT sum(s.quantity)
                FROM public.inventory_stocks s
                WHERE s.item_id = i.id
                  AND s.location_id IN (
                      WITH RECURSIVE tree(id) AS (
                          SELECT root_id FROM (
                              SELECT (e->>'from_team')::uuid AS root_id
                              FROM jsonb_array_elements(v_lines) e
                              WHERE (e->'item'->>'id')::uuid = i.id AND e->>'from_team' IS NOT NULL
                              LIMIT 1
                          ) r
                          UNION ALL
                          SELECT l.id FROM public.inventory_locations l
                          JOIN tree t ON l.parent_id = t.id
                          WHERE l.site = 'workteam'
                      )
                      SELECT id FROM tree
                  )
            ), 0) ELSE 0 END
        )), '{}'::jsonb)
        FROM public.inventory_items i WHERE i.id = ANY(v_ids)
    );

    INSERT INTO public.inventory_transfers(
        request_id, request_hash, transfer_type, purpose,
        from_site, to_site, from_scope, to_scope,
        from_location_id, to_location_id, from_label, to_label,
        line_count, created_by, created_by_name, memo
    ) VALUES (
        p_request_id, v_hash, p_transfer_type, v_purpose,
        v_from_site, v_to_site, p_from_scope, p_to_scope,
        CASE WHEN p_from_scope = 'location' THEN p_from_location_id END,
        CASE WHEN p_to_scope = 'location' THEN p_to_location_id END,
        v_from_label, v_to_label,
        jsonb_array_length(v_lines), v_uid, v_name, coalesce(p_memo, '')
    ) RETURNING id INTO v_header_id;

    -- One statement snapshot for all category chains; FIFO splits share the same copy.
    SELECT jsonb_object_agg(i.id::text, inventory_transfer_internal.item_snapshot(i.id))
    INTO v_snapshots FROM public.inventory_items i WHERE i.id=ANY(v_ids);
    FOR v_exp IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
        v_line_no := v_line_no + 1;
        v_snapshot := v_snapshots->(v_exp->'item'->>'id');
        INSERT INTO public.inventory_transfer_items(
            transfer_id, line_no, item_id, from_stock_id,
            from_location_id, to_location_id, from_team_id, to_team_id,
            from_path, to_path, from_slot_code, to_slot_code, quantity,
            item_name, item_spec, unit, item_snapshot, original_line_id
        ) VALUES (
            v_header_id, v_line_no,
            (v_exp->'item'->>'id')::uuid,
            (v_exp->'stock'->>'id')::uuid,
            (v_exp->'stock'->>'location_id')::uuid,
            (v_exp->>'to_location_id')::uuid,
            (v_exp->>'from_team')::uuid,
            (v_exp->>'to_team')::uuid,
            CASE WHEN (v_exp->'stock'->>'location_id') IS NULL THEN '위치 미지정'
                 ELSE inventory_transfer_internal.location_path((v_exp->'stock'->>'location_id')::uuid) END,
            CASE WHEN (v_exp->>'to_location_id') IS NULL THEN '위치 미지정'
                 ELSE inventory_transfer_internal.location_path((v_exp->>'to_location_id')::uuid) END,
            v_exp->'stock'->>'slot_code',
            v_exp->>'to_slot',
            (v_exp->>'qty')::numeric,
            v_exp->'item'->>'name',
            v_snapshot->>'display_spec',
            v_exp->'item'->>'unit', v_snapshot,
            (v_exp->>'origin')::uuid
        );
    END LOOP;

    -- Apply stock moves after lines exist (1.5 check_line saw pre-move bins).
    FOR v_exp IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
        PERFORM inventory_transfer_internal.apply_move_qty(
            (v_exp->'stock'->>'id')::uuid,
            (v_exp->'item'->>'id')::uuid,
            (v_exp->>'to_location_id')::uuid,
            v_exp->>'to_slot',
            (v_exp->>'qty')::numeric
        );
    END LOOP;

    FOR v_item_id IN SELECT DISTINCT unnest(v_ids) LOOP
        v_before := (v_norm -> v_item_id::text ->> 'before')::numeric;
        SELECT coalesce(sum(quantity), 0) INTO v_after
        FROM public.inventory_stocks WHERE item_id = v_item_id;
        IF v_before IS DISTINCT FROM v_after THEN
            RAISE EXCEPTION '회사 전체 재고 수량이 변경되었습니다.' USING ERRCODE = '23514';
        END IF;
        IF p_transfer_type = 'team_relocation' THEN
            v_before := (v_norm -> v_item_id::text ->> 'team')::numeric;
            SELECT coalesce(sum(s.quantity), 0) INTO v_after
            FROM public.inventory_stocks s
            WHERE s.item_id = v_item_id
              AND s.location_id IN (
                  WITH RECURSIVE tree(id) AS (
                      SELECT root_id FROM (
                          SELECT (e->>'from_team')::uuid AS root_id
                          FROM jsonb_array_elements(v_lines) e
                          WHERE (e->'item'->>'id')::uuid = v_item_id AND e->>'from_team' IS NOT NULL
                          LIMIT 1
                      ) r
                      UNION ALL
                      SELECT l.id FROM public.inventory_locations l
                      JOIN tree t ON l.parent_id = t.id
                      WHERE l.site = 'workteam'
                  )
                  SELECT id FROM tree
              );
            IF v_before IS DISTINCT FROM v_after THEN
                RAISE EXCEPTION '작업팀 보유 수량이 변경되었습니다.' USING ERRCODE = '23514';
            END IF;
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

CREATE OR REPLACE FUNCTION public.confirm_inventory_transfer(
    p_request_id uuid, p_transfer_type text, p_from_scope text, p_from_location_id uuid,
    p_to_scope text, p_to_location_id uuid, p_lines jsonb, p_memo text DEFAULT ''
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    SELECT inventory_transfer_internal.process_transfer(false,p_request_id,p_transfer_type,
        p_from_scope,p_from_location_id,p_to_scope,p_to_location_id,p_lines,p_memo);
$$;

-- Missing original_line_id selects FIFO; only a completely untracked source
-- can fall back to a regular inbound. One header cannot mix both purposes.
CREATE OR REPLACE FUNCTION public.return_inventory_transfer(
    p_request_id uuid, p_to_location_id uuid, p_lines jsonb, p_memo text DEFAULT ''
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    SELECT inventory_transfer_internal.process_transfer(true,p_request_id,'inbound','site',NULL,
        CASE WHEN p_to_location_id IS NULL THEN 'unlocated' ELSE 'location' END,
        p_to_location_id,p_lines,p_memo);
$$;

-- Grant table DML to transfer owner functions via definer; keep grants for invoker paths until cutover.
REVOKE ALL ON FUNCTION inventory_transfer_internal.process_transfer(boolean,uuid,text,text,uuid,text,uuid,jsonb,text),
    inventory_transfer_internal.actor_name(),
    inventory_transfer_internal.assert_staff(),
    inventory_transfer_internal.team_root(uuid),
    inventory_transfer_internal.location_path(uuid),
    inventory_transfer_internal.item_snapshot(uuid),
    inventory_transfer_internal.open_origins(uuid,uuid,uuid,text),
    inventory_transfer_internal.lock_bin(uuid,uuid,text),
    inventory_transfer_internal.apply_move_qty(uuid,uuid,uuid,text,numeric),
    inventory_transfer_internal.apply_initial_stocks(uuid,jsonb)
    FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text),
    public.return_inventory_transfer(uuid,uuid,jsonb,text)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text),
    public.return_inventory_transfer(uuid,uuid,jsonb,text)
    TO authenticated;

-- Recreate create/edit grants after OR REPLACE
REVOKE ALL ON FUNCTION public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)
    TO authenticated;

COMMIT;
