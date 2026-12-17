-- 2-1 review only. Requires the 1.5 transfer schema. No transfer slips are issued here.
BEGIN;

ALTER TABLE public.inventory_items ADD COLUMN revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.inventory_stocks ADD COLUMN revision bigint NOT NULL DEFAULT 0;

CREATE FUNCTION inventory_transfer_internal.advance_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_item_revision BEFORE UPDATE ON public.inventory_items
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.advance_revision();
CREATE TRIGGER inventory_stock_revision BEFORE UPDATE ON public.inventory_stocks
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.advance_revision();

-- The ledger is not readable by API roles. Check outstanding dispatches as its owner.
-- Conservatively retain every location touched by an open origin, including team roots.
CREATE FUNCTION inventory_transfer_internal.guard_inventory_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    item uuid;
    locations uuid[];
BEGIN
    IF TG_RELID = 'public.inventory_items'::regclass THEN
        item := OLD.id;
    ELSIF TG_RELID = 'public.inventory_locations'::regclass THEN
        WITH RECURSIVE subtree(id) AS (
            SELECT OLD.id UNION
            SELECT l.id FROM public.inventory_locations l JOIN subtree t ON l.parent_id = t.id
        ) SELECT array_agg(id) INTO locations FROM subtree;
    ELSIF TG_RELID = 'public.inventory_stocks'::regclass THEN
        IF OLD.quantity <> 0 THEN
            RAISE EXCEPTION '수량이 남은 재고는 삭제할 수 없습니다.' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    ELSE
        RAISE EXCEPTION 'invalid delete context' USING ERRCODE = '42501';
    END IF;

    PERFORM 1 FROM public.inventory_stocks s
    WHERE s.item_id = item OR s.location_id = ANY(locations) ORDER BY s.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.inventory_stocks s
               WHERE (s.item_id = item OR s.location_id = ANY(locations)) AND s.quantity <> 0) THEN
        RAISE EXCEPTION '해당 품목 또는 하위 위치에 재고가 남아 있습니다.' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
        WITH valid AS (
            SELECT d.*, h.transfer_type, h.purpose
            FROM public.inventory_transfer_items d
            JOIN public.inventory_transfers h ON h.id = d.transfer_id
            WHERE h.purpose <> 'reversal' AND NOT EXISTS (
                SELECT 1 FROM public.inventory_transfers r WHERE r.reversed_transfer_id = h.id
            )
        )
        SELECT 1 FROM valid origin
        WHERE origin.transfer_type = 'dispatch' AND origin.purpose = 'move'
          AND (origin.item_id = item OR EXISTS (
              SELECT 1 FROM valid leg
              WHERE (leg.id = origin.id OR leg.original_line_id = origin.id)
                AND ARRAY[leg.from_location_id, leg.to_location_id, leg.from_team_id, leg.to_team_id] && locations
          ))
          AND origin.quantity > (SELECT coalesce(sum(ret.quantity), 0) FROM valid ret
                                 WHERE ret.original_line_id = origin.id AND ret.purpose = 'return')
    ) THEN
        RAISE EXCEPTION '미반납 전표에 연결된 품목 또는 위치입니다.' USING ERRCODE = '23514';
    END IF;
    -- Do not let ON DELETE SET NULL merge an empty bin into an existing
    -- unlocated bin. Only the location actually being deleted is affected.
    IF TG_RELID = 'public.inventory_locations'::regclass THEN
        DELETE FROM public.inventory_stocks WHERE location_id = OLD.id AND quantity = 0;
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER inventory_guard_item BEFORE DELETE ON public.inventory_items
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.guard_inventory_delete();
CREATE TRIGGER inventory_guard_location BEFORE DELETE ON public.inventory_locations
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.guard_inventory_delete();
CREATE TRIGGER inventory_guard_stock BEFORE DELETE ON public.inventory_stocks
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.guard_inventory_delete();
REVOKE ALL ON FUNCTION inventory_transfer_internal.advance_revision(),
    inventory_transfer_internal.guard_inventory_delete() FROM PUBLIC, anon, authenticated, service_role;

-- Versioned info/photo patch. No stock query, stock payload or stock DML.
CREATE FUNCTION public.inventory_update_item_info(p_item_id uuid, p_revision bigint, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    current_item public.inventory_items%ROWTYPE;
    meta jsonb;
    delta jsonb := coalesce(p_patch->'metadata', '{}'::jsonb);
    photo jsonb;
    removed text[] := '{}';
    path text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object'
       OR p_patch - ARRAY['name','spec','note','category_id','min_quantity','metadata','add_photos','remove_photos'] <> '{}'
       OR jsonb_typeof(delta) <> 'object'
       OR delta - ARRAY['fieldValues','activeButtonIds','modelName','manufacturer'] <> '{}'
       OR jsonb_typeof(delta->'fieldValues') <> 'object'
       OR jsonb_typeof(delta->'activeButtonIds') <> 'array'
       OR jsonb_typeof(delta->'manufacturer') <> 'string'
       OR jsonb_typeof(delta->'modelName') <> 'string'
       OR jsonb_typeof(p_patch->'name') <> 'string'
       OR jsonb_typeof(p_patch->'spec') <> 'string'
       OR jsonb_typeof(p_patch->'note') <> 'string'
       OR jsonb_typeof(p_patch->'min_quantity') <> 'number'
       OR jsonb_typeof(p_patch->'add_photos') <> 'array'
       OR jsonb_typeof(p_patch->'remove_photos') <> 'array' THEN
        RAISE EXCEPTION '허용되지 않은 기본정보 입력입니다.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(delta->'fieldValues') WHERE jsonb_typeof(value) <> 'string')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(delta->'activeButtonIds') WHERE jsonb_typeof(value) <> 'string') THEN
        RAISE EXCEPTION '입력값과 버튼 ID는 문자열이어야 합니다.' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO current_item FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN
            RAISE insufficient_privilege;
        END IF;
        RAISE EXCEPTION '삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF current_item.revision IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION '다른 사용자가 품목 정보를 변경했습니다. 다시 열어 주세요.' USING ERRCODE = 'IV001';
    END IF;
    IF p_patch = '{}'::jsonb THEN
        RETURN jsonb_build_object('id', p_item_id);
    END IF;
    meta := current_item.metadata || delta;
    IF delta ? 'fieldValues' THEN
        IF jsonb_typeof(current_item.metadata->'fieldValues') NOT IN ('object','null') THEN
            RAISE EXCEPTION '기존 사용자 입력값 형식을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        meta := jsonb_set(meta, '{fieldValues}',
            coalesce(nullif(current_item.metadata->'fieldValues', 'null'::jsonb), '{}'::jsonb) || (delta->'fieldValues'));
    END IF;
    IF p_patch ? 'name' AND coalesce(btrim(p_patch->>'name'), '') = '' THEN
        RAISE EXCEPTION '자재명을 입력해 주세요.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.inventory_items SET
        name = coalesce(btrim(p_patch->>'name'), name),
        spec = coalesce(p_patch->>'spec', spec),
        note = coalesce(p_patch->>'note', note),
        category_id = CASE WHEN p_patch ? 'category_id' THEN (p_patch->>'category_id')::uuid ELSE category_id END,
        min_quantity = coalesce((p_patch->>'min_quantity')::numeric, min_quantity),
        metadata = meta
    WHERE id = p_item_id AND revision = p_revision;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;

    FOR photo IN SELECT value FROM jsonb_array_elements(p_patch->'remove_photos') LOOP
        DELETE FROM public.inventory_item_photos
        WHERE item_id = p_item_id AND id = (photo #>> '{}')::uuid RETURNING storage_path INTO path;
        IF NOT FOUND THEN
            IF EXISTS (SELECT 1 FROM public.inventory_item_photos
                       WHERE item_id = p_item_id AND id = (photo #>> '{}')::uuid) THEN
                RAISE insufficient_privilege;
            END IF;
            RAISE EXCEPTION '삭제할 사진이 변경되었습니다.' USING ERRCODE = 'IV001';
        END IF;
        removed := array_append(removed, path);
    END LOOP;
    FOR photo IN SELECT value FROM jsonb_array_elements(p_patch->'add_photos') LOOP
        path := photo->>'storage_path';
        IF path IS NULL OR NOT starts_with(path, auth.uid()::text || '/' || p_item_id::text || '/') THEN
            RAISE insufficient_privilege;
        END IF;
        INSERT INTO public.inventory_item_photos(item_id, storage_path, file_name, content_type, sort_order)
        VALUES (p_item_id, path, photo->>'file_name', photo->>'content_type', (photo->>'sort_order')::integer);
    END LOOP;
    RETURN jsonb_build_object('id', p_item_id, 'removed', removed);
END;
$$;

-- Transitional explicit edits only. Never reconcile a client's complete stock list.
-- Stock lock order: item first, then touched rows. Stop using this entry point at 2-2 cutover.
CREATE FUNCTION public.inventory_edit_stocks(p_item_id uuid, p_changes jsonb,
    p_revision bigint DEFAULT NULL, p_patch jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    result jsonb := jsonb_build_object('id', p_item_id);
    cmd jsonb;
    source public.inventory_stocks%ROWTYPE;
    target uuid;
    loc uuid;
    slot text;
    qty numeric;
    item_site text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
        RAISE EXCEPTION '재고 변경 내역이 없습니다.' USING ERRCODE = '22023';
    END IF;
    SELECT site INTO item_site FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN RAISE insufficient_privilege; END IF;
        RAISE EXCEPTION '삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF p_patch IS NOT NULL THEN
        result := public.inventory_update_item_info(p_item_id, p_revision, p_patch);
    END IF;
    FOR cmd IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
        IF coalesce(cmd->>'op','') NOT IN ('add','set','remove','move') THEN
            RAISE EXCEPTION '잘못된 재고 명령입니다.' USING ERRCODE = '22023';
        END IF;
        IF cmd->>'op' <> 'add' THEN
            SELECT * INTO source FROM public.inventory_stocks
            WHERE item_id = p_item_id AND id = (cmd->>'id')::uuid FOR UPDATE;
            IF NOT FOUND THEN
                IF EXISTS (SELECT 1 FROM public.inventory_stocks
                           WHERE item_id = p_item_id AND id = (cmd->>'id')::uuid) THEN
                    RAISE insufficient_privilege;
                END IF;
                RAISE EXCEPTION '재고 행이 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
            END IF;
            IF source.revision IS DISTINCT FROM (cmd->>'revision')::bigint THEN
                RAISE EXCEPTION '재고가 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
            END IF;
        END IF;
        IF cmd->>'op' = 'remove' THEN
            IF source.quantity <> 0 THEN
                RAISE EXCEPTION '수량이 남은 재고는 삭제할 수 없습니다.' USING ERRCODE = '23514';
            END IF;
            DELETE FROM public.inventory_stocks WHERE item_id = p_item_id AND id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
            CONTINUE;
        END IF;
        loc := (cmd->>'location_id')::uuid;
        slot := btrim(coalesce(cmd->>'slot_code',''));
        qty := (cmd->>'quantity')::numeric;
        IF NOT (cmd ? 'location_id') OR qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric THEN
            RAISE EXCEPTION '재고 위치 또는 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NULL AND cmd->>'site' IS DISTINCT FROM item_site THEN
            RAISE EXCEPTION '다른 사이트는 실제 보관 위치를 선택해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.inventory_locations
                                         WHERE id = loc AND site = cmd->>'site') THEN
            RAISE EXCEPTION '보관 위치가 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        -- Never guess which of multiple pre-existing bins should receive the quantity.
        target := (SELECT id FROM public.inventory_stocks WHERE item_id = p_item_id
                   AND location_id IS NOT DISTINCT FROM loc AND slot_code = slot FOR UPDATE);
        IF cmd->>'op' = 'move' THEN
            IF qty <= 0 OR qty > source.quantity OR target = source.id THEN
                RAISE EXCEPTION '이동 위치 또는 수량을 확인해 주세요.' USING ERRCODE = '22023';
            END IF;
            IF qty = source.quantity AND target IS NULL THEN
                UPDATE public.inventory_stocks SET location_id = loc, slot_code = slot WHERE id = source.id;
                IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
                CONTINUE;
            END IF;
            UPDATE public.inventory_stocks SET quantity = quantity - qty WHERE id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
            -- Full merge leaves a zero source: staff may update, but cannot delete it.
            IF target IS NOT NULL THEN
                UPDATE public.inventory_stocks SET quantity = quantity + qty WHERE id = target;
                IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
                CONTINUE;
            END IF;
        ELSIF target IS NOT NULL AND (cmd->>'op' = 'add' OR target <> source.id) THEN
            RAISE EXCEPTION '이미 같은 위치와 슬롯에 재고가 있습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF cmd->>'op' = 'set' THEN
            UPDATE public.inventory_stocks SET location_id = loc, slot_code = slot, quantity = qty
            WHERE item_id = p_item_id AND id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
        ELSE
            INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
            VALUES (p_item_id, loc, slot, qty);
        END IF;
    END LOOP;
    RETURN result;
END;
$$;

-- Stage files before the request. All relational writes succeed or roll back together.
CREATE FUNCTION public.inventory_create_item(p_item_id uuid, p_site text, p_unit text,
    p_patch jsonb, p_initial jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_initial) c WHERE c->>'op' IS DISTINCT FROM 'add') THEN
        RAISE EXCEPTION '초기 재고만 등록할 수 있습니다.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.inventory_items(id, name, site, unit, created_by)
    VALUES (p_item_id, p_patch->>'name', p_site, p_unit, auth.uid());
    RETURN public.inventory_edit_stocks(p_item_id, p_initial, 0, p_patch);
END;
$$;

CREATE FUNCTION public.inventory_delete_item(p_item_id uuid, p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    paths text[];
    rev bigint;
BEGIN
    SELECT revision INTO rev FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN RAISE insufficient_privilege; END IF;
        RAISE EXCEPTION '이미 삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF rev IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION '품목이 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV001';
    END IF;
    SELECT array_agg(storage_path) INTO paths FROM public.inventory_item_photos WHERE item_id = p_item_id;
    DELETE FROM public.inventory_items WHERE id = p_item_id;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    RETURN jsonb_build_object('id', p_item_id, 'removed', coalesce(paths, '{}'::text[]));
END;
$$;

CREATE FUNCTION public.inventory_delete_location_tree(p_location_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    ids uuid[];
    affected integer;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    WITH RECURSIVE tree(id) AS (
        SELECT id FROM public.inventory_locations WHERE id = p_location_id UNION
        SELECT l.id FROM public.inventory_locations l JOIN tree t ON l.parent_id = t.id
    ) SELECT array_agg(id) INTO ids FROM tree;
    IF ids IS NULL THEN RAISE EXCEPTION '이미 삭제된 위치입니다.' USING ERRCODE = 'P0002'; END IF;
    DELETE FROM public.inventory_locations WHERE id = ANY(ids);
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> cardinality(ids) THEN RAISE insufficient_privilege; END IF;
    RETURN p_location_id;
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_update_item_info(uuid,bigint,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb),
    public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_delete_item(uuid,bigint), public.inventory_delete_location_tree(uuid)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.inventory_update_item_info(uuid,bigint,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb),
    public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_delete_item(uuid,bigint), public.inventory_delete_location_tree(uuid)
    TO authenticated;
COMMIT;
