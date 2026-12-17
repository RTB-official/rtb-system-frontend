import fs from "fs";

const additions = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/attachments/c2d6cd42-91fd-4160-8de0-baaa8c8b1e70/RTB-inventory-additions.json",
    "utf8"
  )
);

const payloadSql = JSON.stringify(additions.additions).replace(/'/g, "''");

const sql = `-- 공구·자재현황 카테고리 추가 전용 (기존 행 UPDATE 금지)
-- source: RTB-inventory-additions.json (insert_missing_only)
-- 규칙:
--   - parentId + parentPath 일치하는 기존 부모만 사용 (불일치 시 중단)
--   - 같은 부모+이름 존재 시 재사용 (sort_order/metadata/사진/품목 변경 없음)
--   - 신규는 형제 max(sort_order)+10 으로만 INSERT

CREATE OR REPLACE FUNCTION public.inventory_append_category_if_missing(
    p_parent_id uuid,
    p_name text
)
RETURNS uuid
LANGUAGE plpgsql
AS $$
DECLARE
    v_id uuid;
    v_parent_key uuid := COALESCE(p_parent_id, '00000000-0000-0000-0000-000000000000'::uuid);
    v_next_sort int;
BEGIN
    SELECT c.id INTO v_id
    FROM public.inventory_categories c
    WHERE lower(c.name) = lower(p_name)
      AND COALESCE(c.parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_parent_key
    LIMIT 1;

    IF v_id IS NOT NULL THEN
        RETURN v_id;
    END IF;

    SELECT COALESCE(MAX(c.sort_order), 0) + 10 INTO v_next_sort
    FROM public.inventory_categories c
    WHERE COALESCE(c.parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_parent_key;

    INSERT INTO public.inventory_categories (parent_id, name, sort_order, is_active, metadata)
    VALUES (p_parent_id, p_name, v_next_sort, true, '{}'::jsonb)
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventory_category_path(p_id uuid)
RETURNS text
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE chain AS (
        SELECT c.id, c.parent_id, c.name, 1 AS depth
        FROM public.inventory_categories c
        WHERE c.id = p_id
        UNION ALL
        SELECT p.id, p.parent_id, p.name, chain.depth + 1
        FROM public.inventory_categories p
        JOIN chain ON p.id = chain.parent_id
        WHERE chain.depth < 20
    )
    SELECT string_agg(name, '/' ORDER BY depth DESC)
    FROM chain;
$$;

-- returns [inserted, reused] as int[2]
CREATE OR REPLACE FUNCTION public.inventory_walk_category_nodes(
    p_nodes jsonb,
    p_parent uuid
)
RETURNS int[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_node jsonb;
    v_name text;
    v_children jsonb;
    v_existed boolean;
    v_id uuid;
    v_inserted int := 0;
    v_reused int := 0;
    v_child int[];
BEGIN
    IF p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array' THEN
        RETURN ARRAY[0, 0];
    END IF;

    FOR v_node IN SELECT value FROM jsonb_array_elements(p_nodes)
    LOOP
        v_name := NULLIF(btrim(v_node->>'name'), '');
        IF v_name IS NULL THEN
            RAISE EXCEPTION '카테고리 name이 비어 있습니다: %', v_node;
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.inventory_categories c
            WHERE lower(c.name) = lower(v_name)
              AND COALESCE(c.parent_id, '00000000-0000-0000-0000-000000000000'::uuid)
                  = COALESCE(p_parent, '00000000-0000-0000-0000-000000000000'::uuid)
        ) INTO v_existed;

        v_id := public.inventory_append_category_if_missing(p_parent, v_name);

        IF v_existed THEN
            v_reused := v_reused + 1;
        ELSE
            v_inserted := v_inserted + 1;
        END IF;

        v_children := v_node->'children';
        IF v_children IS NOT NULL
           AND jsonb_typeof(v_children) = 'array'
           AND jsonb_array_length(v_children) > 0 THEN
            v_child := public.inventory_walk_category_nodes(v_children, v_id);
            v_inserted := v_inserted + v_child[1];
            v_reused := v_reused + v_child[2];
        END IF;
    END LOOP;

    RETURN ARRAY[v_inserted, v_reused];
END;
$$;

CREATE OR REPLACE FUNCTION public.inventory_apply_category_additions(p_additions jsonb)
RETURNS TABLE(inserted_count int, reused_count int)
LANGUAGE plpgsql
AS $$
DECLARE
    v_block jsonb;
    v_parent_id uuid;
    v_parent_path text;
    v_actual_path text;
    v_counts int[] := ARRAY[0, 0];
    v_part int[];
BEGIN
    IF p_additions IS NULL OR jsonb_typeof(p_additions) <> 'array' THEN
        RAISE EXCEPTION 'additions 배열이 필요합니다';
    END IF;

    FOR v_block IN SELECT value FROM jsonb_array_elements(p_additions)
    LOOP
        IF (v_block->>'parentId') IS NULL AND (v_block->>'parentPath') IS NULL THEN
            v_parent_id := NULL;
        ELSE
            IF (v_block->>'parentId') IS NULL OR (v_block->>'parentPath') IS NULL THEN
                RAISE EXCEPTION 'parentId/parentPath 불완전: %', v_block;
            END IF;

            v_parent_id := (v_block->>'parentId')::uuid;
            v_parent_path := v_block->>'parentPath';

            IF NOT EXISTS (
                SELECT 1 FROM public.inventory_categories c WHERE c.id = v_parent_id
            ) THEN
                RAISE EXCEPTION '부모 ID 없음: % (%)', v_parent_id, v_parent_path;
            END IF;

            v_actual_path := public.inventory_category_path(v_parent_id);
            IF v_actual_path IS DISTINCT FROM v_parent_path THEN
                RAISE EXCEPTION 'parentPath 불일치: expected %, got % (id=%)',
                    v_parent_path, v_actual_path, v_parent_id;
            END IF;
        END IF;

        v_part := public.inventory_walk_category_nodes(v_block->'children', v_parent_id);
        v_counts[1] := v_counts[1] + v_part[1];
        v_counts[2] := v_counts[2] + v_part[2];
    END LOOP;

    inserted_count := v_counts[1];
    reused_count := v_counts[2];
    RETURN NEXT;
END;
$$;

DO $$
DECLARE
    v_result record;
    v_payload jsonb := '${payloadSql}'::jsonb;
BEGIN
    SELECT * INTO v_result FROM public.inventory_apply_category_additions(v_payload);
    RAISE NOTICE 'inventory category additions: inserted=%, reused=%',
        v_result.inserted_count, v_result.reused_count;
END $$;
`;

const outPath =
  "c:/project/rtb-system-frontend/supabase/migrations/20261217100000_inventory_category_additions_insert_only.sql";
fs.writeFileSync(outPath, sql, "utf8");
console.log("wrote", outPath, "bytes", fs.statSync(outPath).size);
