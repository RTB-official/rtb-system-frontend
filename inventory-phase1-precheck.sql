-- Phase 1: PostgreSQL 17, 읽기 전용 단일 문장. 전체 행을 볼 수 있는 검토자 기준.
-- 결과는 한 행이다. site 차이는 분산 보관일 수 있으므로 자동 수정하지 않는다.
WITH RECURSIVE tree AS (
    SELECT id, site, kind, 1 AS depth
    FROM public.inventory_locations WHERE parent_id IS NULL
    UNION ALL
    SELECT l.id, l.site, l.kind, t.depth + 1
    FROM public.inventory_locations l JOIN tree t ON l.parent_id = t.id
), levels AS (
    SELECT site, depth, kind, count(*) AS locations
    FROM tree GROUP BY site, depth, kind ORDER BY site, depth, kind
), stock AS (
    SELECT s.*, i.site AS item_site, i.unit, l.site AS location_site,
           CASE WHEN s.location_id IS NULL THEN i.site ELSE l.site END AS effective_site,
           regexp_replace(s.slot_code, '^[[:space:]]+|[[:space:]]+$', '', 'g') AS slot_key
    FROM public.inventory_stocks s
    LEFT JOIN public.inventory_items i ON i.id = s.item_id
    LEFT JOIN public.inventory_locations l ON l.id = s.location_id
), balances AS (
    SELECT effective_site, location_id IS NULL AS unlocated, unit,
           count(*) AS stock_rows, count(DISTINCT item_id) AS items, sum(quantity) AS quantity
    FROM stock GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
), duplicates AS (
    -- GROUP BY는 NULL 위치도 하나의 키로 취급한다. 정규화 전/후를 따로 검사한다.
    SELECT item_id, effective_site, location_id, slot_key, count(*) AS rows,
           count(DISTINCT slot_code) AS raw_slots, array_agg(id ORDER BY id) AS stock_ids
    FROM stock GROUP BY 1, 2, 3, 4 HAVING count(*) > 1
), problems AS (
    SELECT id, item_id, location_id, item_site, location_site, quantity,
           slot_key <> slot_code AS needs_trim
    FROM stock
    WHERE quantity < 0 OR quantity >= 'Infinity'::numeric OR slot_key <> slot_code
       OR item_site IS NULL OR effective_site IS NULL
       OR (location_id IS NOT NULL AND item_site IS DISTINCT FROM location_site)
)
SELECT statement_timestamp() AT TIME ZONE 'Asia/Seoul' AS checked_kst,
       current_setting('server_version') AS pg_version,
       to_regclass('public.inventory_transfers') AS existing_header,
       to_regclass('public.inventory_transfer_items') AS existing_lines,
       to_regclass('public.inventory_transfer_no_seq') AS existing_sequence,
       (SELECT count(*) FROM public.inventory_categories) AS categories,
       (SELECT count(*) FROM public.inventory_item_photos) AS photos,
       (SELECT count(*) FROM public.inventory_items) AS items,
       (SELECT count(*) FROM public.inventory_locations) AS locations,
       (SELECT jsonb_agg(levels) FROM levels) AS location_tree,
       (SELECT count(*) FROM public.inventory_locations l LEFT JOIN tree t USING (id)
          WHERE t.id IS NULL) AS unreachable_locations,
       (SELECT count(*) FROM public.inventory_locations l JOIN public.inventory_locations p
          ON p.id = l.parent_id WHERE l.site <> p.site) AS cross_site_parents,
       (SELECT count(*) FROM public.inventory_items i WHERE NOT EXISTS
          (SELECT 1 FROM stock s WHERE s.item_id = i.id)) AS items_without_stock,
       (SELECT count(*) FROM (SELECT item_id FROM stock GROUP BY item_id HAVING count(*) > 1) m)
          AS multi_stock_items,
       (SELECT jsonb_agg(balances) FROM balances) AS balances,
       count(*) AS stocks,
       count(*) FILTER (WHERE location_id IS NULL) AS unlocated,
       count(*) FILTER (WHERE location_id IS NULL AND item_site = 'workteam') AS unspecified_team,
       count(*) FILTER (WHERE slot_code <> '') AS used_slots,
       count(*) FILTER (WHERE quantity < 0) AS negative,
       count(*) FILTER (WHERE quantity = 0) AS zero_qty,
       count(*) FILTER (WHERE quantity::text IN ('NaN', 'Infinity', '-Infinity')) AS non_finite,
       count(*) FILTER (WHERE location_id IS NOT NULL AND item_site IS DISTINCT FROM location_site)
          AS site_differences,
       (SELECT count(*) FROM (SELECT item_id, location_id, slot_code FROM stock
          GROUP BY 1, 2, 3 HAVING count(*) > 1) d) AS raw_duplicate_groups,
       coalesce((SELECT jsonb_agg(duplicates) FROM duplicates), '[]'::jsonb) AS normalized_duplicates,
       coalesce((SELECT jsonb_agg(problems) FROM problems), '[]'::jsonb) AS review_rows
FROM stock;
