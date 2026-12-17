-- REVIEW ONLY: fresh installation, PostgreSQL 17, run once in a dedicated session.
-- Requires explicit approval in the same session. Never combine with individual phases.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $preflight$
BEGIN
    IF current_setting('rtb.inventory_cutover_verified', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION '컷오버 검증 플래그가 없습니다.';
    END IF;
    IF current_setting('transaction_isolation') <> 'read committed'
       OR current_setting('server_version_num')::int < 150000
       OR to_regnamespace('inventory_transfer_internal') IS NOT NULL
       OR to_regclass('public.inventory_transfers') IS NOT NULL
       OR to_regclass('public.inventory_transfer_items') IS NOT NULL
       OR to_regclass('public.inventory_stocks_item_bin_uidx') IS NOT NULL
       OR EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN
          ('confirm_inventory_transfer','return_inventory_transfer','reverse_inventory_transfer',
           'inventory_create_item','inventory_edit_stocks','inventory_update_item_info',
           'inventory_delete_item','inventory_delete_location_tree')) THEN
        RAISE EXCEPTION '신규 설치 조건 불일치: 버전, 격리 수준, 기존 객체를 확인하세요.';
    END IF;
END;
$preflight$;
LOCK TABLE public.inventory_items, public.inventory_locations, public.inventory_stocks,
    public.inventory_item_photos, public.inventory_categories IN ACCESS EXCLUSIVE MODE;
DO $stock$
BEGIN
    IF EXISTS (SELECT FROM public.inventory_stocks s JOIN public.inventory_items i ON i.id=s.item_id
               WHERE (upper(btrim(i.unit))='EA' AND s.quantity<>trunc(s.quantity))
                  OR (s.location_id IS NULL AND i.site<>'factory'))
       OR EXISTS (SELECT FROM public.inventory_locations l JOIN public.inventory_locations p
                  ON p.id=l.parent_id WHERE l.site<>p.site) THEN
        RAISE EXCEPTION '재고 단위 또는 사이트 사전점검 실패';
    END IF;
END;
$stock$;

-- migrations/20261217113942_inventory_transfers_phase1.sql
-- 확정 전표 전용. 기존 재고/마스터/정책 변경 및 이동 RPC 없음.
-- 한 트랜잭션에서 헤더 → 모든 상세 → (2차 RPC에서) 재고 변경 순으로 기록.
-- 충돌 시 기존 객체를 덮어쓰거나 건너뛰지 않고 실패한다.


CREATE SCHEMA inventory_transfer_internal;
REVOKE ALL ON SCHEMA inventory_transfer_internal FROM PUBLIC, anon, authenticated, service_role;

-- 일련번호는 날짜가 바뀌어도 초기화하지 않는다. 롤백 시 결번 허용.
CREATE SEQUENCE public.inventory_transfer_no_seq AS bigint NO CYCLE;
REVOKE ALL ON SEQUENCE public.inventory_transfer_no_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.inventory_transfers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_no text NOT NULL UNIQUE,
    request_id uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    transfer_type text NOT NULL,
    purpose text NOT NULL DEFAULT 'move' CHECK (purpose IN ('move', 'return', 'reversal')),
    status text NOT NULL DEFAULT 'confirmed' CHECK (status = 'confirmed'),
    from_site text NOT NULL,
    to_site text NOT NULL,
    from_scope text NOT NULL CHECK (from_scope IN ('site', 'location', 'unlocated')),
    to_scope text NOT NULL CHECK (to_scope IN ('site', 'location', 'unlocated')),
    from_location_id uuid,
    to_location_id uuid,
    from_label text NOT NULL CHECK (btrim(from_label) <> ''),
    to_label text NOT NULL CHECK (btrim(to_label) <> ''),
    line_count integer NOT NULL CHECK (line_count > 0),
    created_by uuid NOT NULL DEFAULT auth.uid(),
    created_by_name text NOT NULL CHECK (btrim(created_by_name) <> ''),
    memo text NOT NULL DEFAULT '',
    reversed_transfer_id uuid UNIQUE REFERENCES public.inventory_transfers(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    confirmed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT transfer_route CHECK (
        (transfer_type, from_site, to_site) IN (
            ('dispatch', 'factory', 'workteam'),
            ('inbound', 'workteam', 'factory'),
            ('team_transfer', 'workteam', 'workteam'),
            ('team_relocation', 'workteam', 'workteam'),
            ('relocation', 'factory', 'factory')
        )
    ),
    CONSTRAINT transfer_scopes CHECK (
        (from_scope = 'location') = (from_location_id IS NOT NULL)
        AND (to_scope = 'location') = (to_location_id IS NOT NULL)
        AND (from_scope <> 'unlocated' OR from_site = 'factory')
        AND (to_scope <> 'unlocated' OR to_site = 'factory')
    ),
    CONSTRAINT transfer_purpose CHECK (
        (purpose <> 'return' OR transfer_type = 'inbound')
        AND (purpose = 'reversal') = (reversed_transfer_id IS NOT NULL)
        AND reversed_transfer_id IS DISTINCT FROM id
    )
);

CREATE TABLE public.inventory_transfer_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_id uuid NOT NULL REFERENCES public.inventory_transfers(id) ON DELETE RESTRICT,
    line_no integer NOT NULL CHECK (line_no > 0),
    item_id uuid NOT NULL,
    from_stock_id uuid NOT NULL,
    from_location_id uuid,
    to_location_id uuid,
    from_team_id uuid,
    to_team_id uuid,
    from_path text NOT NULL CHECK (btrim(from_path) <> ''),
    to_path text NOT NULL CHECK (btrim(to_path) <> ''),
    from_slot_code text NOT NULL DEFAULT '',
    to_slot_code text NOT NULL DEFAULT '',
    quantity numeric NOT NULL CHECK (quantity > 0 AND quantity < 'Infinity'::numeric),
    item_name text NOT NULL CHECK (btrim(item_name) <> ''),
    item_spec text NOT NULL,
    unit text NOT NULL CHECK (btrim(unit) <> ''),
    item_snapshot jsonb NOT NULL,
    original_line_id uuid REFERENCES public.inventory_transfer_items(id) ON DELETE RESTRICT,
    reversed_line_id uuid UNIQUE REFERENCES public.inventory_transfer_items(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (transfer_id, line_no),
    CONSTRAINT line_distinct_refs CHECK (
        original_line_id IS DISTINCT FROM id AND reversed_line_id IS DISTINCT FROM id
    ),
    CONSTRAINT line_slots CHECK (
        from_slot_code !~ '^[[:space:]]|[[:space:]]$'
        AND to_slot_code !~ '^[[:space:]]|[[:space:]]$'
    ),
    CONSTRAINT line_changed CHECK (
        from_location_id IS DISTINCT FROM to_location_id OR from_slot_code <> to_slot_code
    ),
    CONSTRAINT line_snapshot CHECK (
        jsonb_typeof(item_snapshot) = 'object'
        AND item_snapshot ?& ARRAY['raw_spec', 'metadata', 'fields', 'button_groups']
        AND jsonb_typeof(item_snapshot->'raw_spec') = 'string'
        AND jsonb_typeof(item_snapshot->'metadata') = 'object'
        AND jsonb_typeof(item_snapshot->'fields') = 'array'
        AND jsonb_typeof(item_snapshot->'button_groups') = 'array'
    )
);

COMMENT ON TABLE public.inventory_transfers IS '확정 전표. 취소는 별도 reversal, 반납은 별도 return.';
COMMENT ON COLUMN public.inventory_transfers.transfer_type IS 'team_transfer: 다른 작업팀으로 이동. team_relocation: 같은 작업팀 내 위치 또는 슬롯 변경.';
COMMENT ON COLUMN public.inventory_transfers.request_hash IS '서버 정규화 요청의 SHA-256. 재시도 시 등록자도 별도 대조.';
COMMENT ON COLUMN public.inventory_transfers.from_scope IS 'site=조회 범위, unlocated=실제 미지정, location=단일 위치';
COMMENT ON COLUMN public.inventory_transfers.to_scope IS '역전표는 원전표의 여러 출발지로 복귀 가능';
COMMENT ON TABLE public.inventory_transfer_items IS '품목·위치·팀 루트·재고 UUID는 당시 값. 마스터 삭제와 독립된 불변 기록.';
COMMENT ON COLUMN public.inventory_transfer_items.item_spec IS '당시 해석 완료한 표시 규격. 현재 카테고리에서 재계산하지 않음.';
COMMENT ON COLUMN public.inventory_transfer_items.original_line_id IS '최초 반출 상세. 다른 원반출분을 합쳐 보낼 때에도 원반출별 행 분리.';
COMMENT ON COLUMN public.inventory_transfer_items.reversed_line_id IS '취소 대상 직전 상세. 원반출 추적용 original_line_id와 별개.';

CREATE INDEX transfers_confirmed_idx ON public.inventory_transfers (confirmed_at DESC, id DESC);
CREATE INDEX transfers_creator_idx ON public.inventory_transfers (created_by, confirmed_at DESC);
CREATE INDEX transfers_route_idx ON public.inventory_transfers (transfer_type, confirmed_at DESC);
CREATE INDEX transfer_lines_item_idx ON public.inventory_transfer_items (item_id, created_at DESC);
CREATE INDEX transfer_lines_source_idx ON public.inventory_transfer_items (from_location_id, created_at DESC);
CREATE INDEX transfer_lines_target_idx ON public.inventory_transfer_items (to_location_id, created_at DESC);
CREATE INDEX transfer_lines_origin_idx ON public.inventory_transfer_items (original_line_id)
    WHERE original_line_id IS NOT NULL;

ALTER TABLE public.inventory_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transfer_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_transfers, public.inventory_transfer_items
    FROM PUBLIC, anon, authenticated, service_role;
-- 직접 조회도 기본 거부. COMMIT 시점의 상세 수 검사만 비공개 definer로 실행.

CREATE FUNCTION inventory_transfer_internal.issue_header() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    serial_text text;
BEGIN
    IF auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'transfer actor mismatch' USING ERRCODE = '42501';
    END IF;
    IF NEW.reversed_transfer_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.inventory_transfers t
        WHERE t.id = NEW.reversed_transfer_id AND t.purpose <> 'reversal'
          AND t.from_site = NEW.to_site AND t.to_site = NEW.from_site
          AND (t.from_site <> t.to_site OR t.transfer_type = NEW.transfer_type)
          AND t.line_count = NEW.line_count
    ) THEN
        RAISE EXCEPTION 'invalid reversal header' USING ERRCODE = '23514';
    END IF;
    NEW.confirmed_at := statement_timestamp();
    serial_text := nextval('public.inventory_transfer_no_seq'::regclass)::text;
    NEW.transfer_no := 'TR-' || to_char(NEW.confirmed_at AT TIME ZONE 'Asia/Seoul', 'YYYYMMDD')
        || '-' || lpad(serial_text, greatest(3, length(serial_text)), '0');
    RETURN NEW;
END;
$$;

-- 마스터에 영구 FK를 걸지 않고 기록 시점에 실제 키 및 사이트를 확인한다.
-- 2차 RPC가 먼저 재고를 잠그고 표시값·가용량·반납 누계를 검증해야 한다.
CREATE FUNCTION inventory_transfer_internal.check_line() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    h public.inventory_transfers%ROWTYPE;
BEGIN
    SELECT * INTO STRICT h FROM public.inventory_transfers WHERE id = NEW.transfer_id;
    IF NEW.line_no > h.line_count
       OR (h.from_scope <> 'site' AND NEW.from_location_id IS DISTINCT FROM h.from_location_id)
       OR (h.to_scope <> 'site' AND NEW.to_location_id IS DISTINCT FROM h.to_location_id)
       OR (h.from_site = 'workteam') <> (NEW.from_team_id IS NOT NULL)
       OR (h.to_site = 'workteam') <> (NEW.to_team_id IS NOT NULL)
       OR (h.transfer_type = 'team_transfer' AND NEW.from_team_id = NEW.to_team_id)
       OR (h.transfer_type = 'team_relocation' AND NEW.from_team_id IS DISTINCT FROM NEW.to_team_id)
    THEN
        RAISE EXCEPTION 'line outside header scope' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.inventory_stocks s
        JOIN public.inventory_items i ON i.id = s.item_id
        LEFT JOIN public.inventory_locations l ON l.id = s.location_id
        WHERE s.id = NEW.from_stock_id AND s.item_id = NEW.item_id
          AND s.location_id IS NOT DISTINCT FROM NEW.from_location_id
          AND s.slot_code = NEW.from_slot_code
          AND CASE WHEN s.location_id IS NULL THEN i.site ELSE l.site END = h.from_site
          AND (s.location_id IS NOT NULL OR h.from_site = 'factory')
          AND (NEW.to_location_id IS NOT NULL OR i.site = 'factory')
    ) OR (NEW.to_location_id IS NULL AND h.to_site <> 'factory')
      OR (NEW.to_location_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.inventory_locations l
          WHERE l.id = NEW.to_location_id AND l.site = h.to_site
      )) THEN
        RAISE EXCEPTION 'invalid stock or endpoint' USING ERRCODE = '23514';
    END IF;
    -- 팀은 org 이름이 아니라 workteam 위치 트리의 루트 UUID다.
    -- UNION으로 잘못된 순환 트리도 유한하게 검사한다.
    IF EXISTS (
        WITH RECURSIVE endpoints(loc, root) AS (
            VALUES (NEW.from_location_id, NEW.from_team_id), (NEW.to_location_id, NEW.to_team_id)
        ), ancestors(loc, id, parent_id) AS (
            SELECT e.loc, l.id, l.parent_id FROM endpoints e
            JOIN public.inventory_locations l ON l.id = e.loc
            WHERE e.root IS NOT NULL AND l.site = 'workteam'
            UNION
            SELECT a.loc, p.id, p.parent_id FROM ancestors a
            JOIN public.inventory_locations p ON p.id = a.parent_id WHERE p.site = 'workteam'
        )
        SELECT 1 FROM endpoints e WHERE e.root IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM ancestors a WHERE a.loc = e.loc AND a.id = e.root AND a.parent_id IS NULL
        )
    ) THEN
        RAISE EXCEPTION 'invalid team root' USING ERRCODE = '23514';
    END IF;
    IF ((h.purpose = 'return' OR h.transfer_type = 'team_relocation') AND NEW.original_line_id IS NULL)
       OR (h.purpose = 'move' AND h.transfer_type NOT IN ('team_transfer', 'team_relocation')
           AND NEW.original_line_id IS NOT NULL)
       OR (NEW.original_line_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_transfer_items d
            JOIN public.inventory_transfers t ON t.id = d.transfer_id
            WHERE d.id = NEW.original_line_id AND d.item_id = NEW.item_id
              AND t.transfer_type = 'dispatch' AND t.purpose = 'move'
              AND (h.transfer_type <> 'team_relocation' OR (
                  d.unit = NEW.unit AND NOT EXISTS (
                      SELECT 1 FROM public.inventory_transfers rev WHERE rev.reversed_transfer_id = t.id
                  )
              ))
       )) THEN
        RAISE EXCEPTION 'invalid dispatch origin' USING ERRCODE = '23514';
    END IF;
    -- 같은 품목의 다른 원반출을 잘못 연결하지 않도록 출발 칸까지 이어지는
    -- 유효한 도착 기록을 요구한다. 원천별 잔량과 경합 검사는 2차 RPC의 책임.
    -- 역전표는 아래에서 취소 대상 행과 정확히 대조한다.
    IF h.transfer_type = 'team_relocation' AND h.purpose = 'move' AND NOT EXISTS (
        SELECT 1 FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers t ON t.id = d.transfer_id
        WHERE (d.id = NEW.original_line_id OR d.original_line_id = NEW.original_line_id)
          AND t.id <> h.id AND t.purpose = 'move'
          AND t.transfer_type IN ('dispatch', 'team_transfer', 'team_relocation')
          AND d.item_id = NEW.item_id AND d.unit = NEW.unit
          AND d.to_team_id = NEW.from_team_id AND d.to_location_id = NEW.from_location_id
          AND d.to_slot_code = NEW.from_slot_code
          AND NOT EXISTS (
              SELECT 1 FROM public.inventory_transfers rev WHERE rev.reversed_transfer_id = t.id
          )
    ) THEN
        RAISE EXCEPTION 'no dispatch history for source bin' USING ERRCODE = '23514';
    END IF;
    IF (h.purpose = 'reversal') <> (NEW.reversed_line_id IS NOT NULL)
       OR (NEW.reversed_line_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_transfer_items d
            WHERE d.id = NEW.reversed_line_id AND d.transfer_id = h.reversed_transfer_id
              AND d.item_id = NEW.item_id AND d.quantity = NEW.quantity AND d.unit = NEW.unit
              AND d.original_line_id IS NOT DISTINCT FROM NEW.original_line_id
              AND d.from_location_id IS NOT DISTINCT FROM NEW.to_location_id
              AND d.to_location_id IS NOT DISTINCT FROM NEW.from_location_id
              AND d.from_team_id IS NOT DISTINCT FROM NEW.to_team_id
              AND d.to_team_id IS NOT DISTINCT FROM NEW.from_team_id
              AND d.from_slot_code = NEW.to_slot_code AND d.to_slot_code = NEW.from_slot_code
       )) THEN
        RAISE EXCEPTION 'invalid reversal line' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

-- 1..line_count 유일 + 상한 + 커밋 시 개수 일치: 확정 후 상세 추가도 불가.
-- 지연 트리거는 쓰기 RPC가 반환된 뒤 호출자 권한으로 발화할 수 있다.
-- 테이블 소유자의 고정 SELECT 하나만 허용하며 API 역할에 직접 권한을 주지 않는다.
CREATE FUNCTION inventory_transfer_internal.check_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_RELID <> 'public.inventory_transfers'::regclass OR TG_OP <> 'INSERT'
       OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW'
       OR auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'invalid transfer completion context' USING ERRCODE = '42501';
    END IF;
    IF NEW.line_count <> (SELECT count(*) FROM public.inventory_transfer_items
                          WHERE transfer_id = NEW.id) THEN
        RAISE EXCEPTION 'incomplete transfer' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION inventory_transfer_internal.reject_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'confirmed transfer history is immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER transfer_issue BEFORE INSERT ON public.inventory_transfers
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.issue_header();
CREATE TRIGGER transfer_validate_line BEFORE INSERT ON public.inventory_transfer_items
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.check_line();
CREATE CONSTRAINT TRIGGER transfer_complete AFTER INSERT ON public.inventory_transfers
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    EXECUTE FUNCTION inventory_transfer_internal.check_complete();
CREATE TRIGGER transfers_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.inventory_transfers
    FOR EACH STATEMENT EXECUTE FUNCTION inventory_transfer_internal.reject_change();
CREATE TRIGGER transfer_lines_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.inventory_transfer_items
    FOR EACH STATEMENT EXECUTE FUNCTION inventory_transfer_internal.reject_change();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA inventory_transfer_internal
    FROM PUBLIC, anon, authenticated, service_role;

-- phase2-1/inventory_item_writes.sql
-- 2-1 review only. Requires the 1.5 transfer schema. No transfer slips are issued here.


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

-- phase2-2/inventory_transfer_rpc.sql
-- 2-2 review only. Requires 1.5 transfer schema + 2-1 item writes.
-- Stock mutations for transfers run as definer; callers stay authenticated.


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

-- phase2-3/inventory_transfer_reversal.sql
-- 2-3 review only. Requires 1.5 transfer schema + 2-1 + phase2-2 transfer RPC.
-- reverse_inventory_transfer: admin-only full-slip reversal (purpose=reversal).
-- Does not mutate or delete the original transfer. All stock work is one transaction.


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

-- phase2-3/post_cutover_permissions.sql
-- 2-3 cutover template (includes reverse RPC). Do NOT run on production without staging verification.
-- Preconditions (all required):
--   1) 1.5 + 2-1 + phase2-2/inventory_transfer_rpc.sql + phase2-3/inventory_transfer_reversal.sql
--   2) confirm/return/reverse/create/info/delete RPCs verified under authenticated
--   3) Legacy clients blocked or expired
--   4) SET rtb.inventory_cutover_verified = 'yes' in the same session

DO $$
DECLARE
    signature text;
    fn regprocedure;
BEGIN
    IF current_setting('rtb.inventory_cutover_verified', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION '컷오버 검증 플래그가 없습니다.';
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_class
        WHERE relnamespace='public'::regnamespace AND relkind='r' AND relrowsecurity
          AND relname IN ('inventory_categories','inventory_locations','inventory_items',
                          'inventory_stocks','inventory_item_photos','inventory_transfers',
                          'inventory_transfer_items')) <> 7 THEN
        RAISE EXCEPTION '재고·전표 테이블 RLS 확인 실패';
    END IF;
    FOREACH signature IN ARRAY ARRAY[
        'public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text)',
        'public.return_inventory_transfer(uuid,uuid,jsonb,text)',
        'public.reverse_inventory_transfer(uuid,uuid,text)',
        'public.inventory_create_item(uuid,text,text,jsonb,jsonb)',
        'public.inventory_update_item_info(uuid,bigint,jsonb)',
        'public.inventory_delete_item(uuid,bigint)',
        'public.inventory_delete_location_tree(uuid)'
    ] LOOP
        fn := to_regprocedure(signature);
        IF fn IS NULL OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
           OR has_function_privilege('anon',fn,'EXECUTE')
           OR NOT EXISTS (
               SELECT FROM pg_catalog.pg_proc WHERE oid=fn
                 AND prosecdef = (proname IN (
                     'confirm_inventory_transfer','return_inventory_transfer',
                     'reverse_inventory_transfer','inventory_create_item'
                 ))
                 AND 'search_path=""'=ANY(proconfig)
           ) THEN
            RAISE EXCEPTION 'RPC 또는 실행 권한 검증 실패: %',signature;
        END IF;
    END LOOP;
    IF to_regprocedure('inventory_transfer_internal.apply_initial_stocks(uuid,jsonb)') IS NULL
       OR to_regprocedure('inventory_transfer_internal.process_transfer(boolean,uuid,text,text,uuid,text,uuid,jsonb,text)') IS NULL
       OR to_regprocedure('inventory_transfer_internal.assert_admin()') IS NULL
       OR to_regprocedure('inventory_transfer_internal.blocking_successor(uuid)') IS NULL
       OR has_schema_privilege('authenticated','inventory_transfer_internal','USAGE')
       OR NOT has_table_privilege('authenticated','public.inventory_stocks','SELECT')
       OR NOT has_table_privilege('authenticated','public.inventory_items','UPDATE')
       OR NOT has_table_privilege('authenticated','public.inventory_items','DELETE')
       OR NOT has_table_privilege('authenticated','public.inventory_locations','DELETE')
       OR NOT has_table_privilege('authenticated','public.inventory_item_photos','INSERT')
       OR NOT has_table_privilege('authenticated','public.inventory_item_photos','DELETE') THEN
        RAISE EXCEPTION '내부 함수 또는 기존 조회·수정·삭제 권한 검증 실패';
    END IF;
END;
$$;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES
    ON public.inventory_stocks FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES
    ON public.inventory_items, public.inventory_locations, public.inventory_item_photos
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.inventory_edit_stocks(uuid, jsonb, bigint, jsonb)
    FROM PUBLIC, anon, authenticated;

-- Keep SELECT on stocks/items/photos/locations for app reads.
-- Keep EXECUTE on: create_item, update_item_info, delete_item, delete_location_tree,
-- confirm_inventory_transfer, return_inventory_transfer, reverse_inventory_transfer.

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM (VALUES ('authenticated'),('anon')) AS roles(r)
        CROSS JOIN (VALUES ('public.inventory_transfers'),('public.inventory_transfer_items')) AS ledger(t)
        WHERE has_any_column_privilege(r::name,t,'INSERT,UPDATE,REFERENCES')
           OR has_table_privilege(r::name,t,'DELETE,TRUNCATE,TRIGGER')
    ) THEN
        RAISE EXCEPTION '전표 직접 쓰기 권한이 남아 있습니다.';
    END IF;
    IF EXISTS (
        SELECT FROM (VALUES ('authenticated'),('anon')) AS roles(r)
        WHERE has_any_column_privilege(r::name,'public.inventory_stocks','INSERT,UPDATE,REFERENCES')
           OR has_table_privilege(r::name,'public.inventory_stocks','DELETE,TRUNCATE,TRIGGER')
           OR has_function_privilege(r::name,'public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)','EXECUTE')
    ) THEN
        RAISE EXCEPTION '재고 직접 쓰기 또는 edit_stocks 실행권이 남아 있습니다.';
    END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
