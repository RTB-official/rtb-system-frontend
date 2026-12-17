-- 확정 전표 전용. 기존 재고/마스터/정책 변경 및 이동 RPC 없음.
-- 한 트랜잭션에서 헤더 → 모든 상세 → (2차 RPC에서) 재고 변경 순으로 기록.
-- 충돌 시 기존 객체를 덮어쓰거나 건너뛰지 않고 실패한다.
BEGIN;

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
COMMIT;
