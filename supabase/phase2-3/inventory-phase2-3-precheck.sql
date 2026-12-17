-- Read-only operational precheck for inventory phase 2-3 cutover.
-- Safe to run against a staging or production replica. Does not write.
-- Review each section; non-zero anomaly counts need a decision before cutover.

-- 1) Schema / function presence
SELECT
    to_regprocedure('public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text)') AS confirm_rpc,
    to_regprocedure('public.return_inventory_transfer(uuid,uuid,jsonb,text)') AS return_rpc,
    to_regprocedure('public.reverse_inventory_transfer(uuid,uuid,text)') AS reverse_rpc,
    to_regprocedure('public.inventory_create_item(uuid,text,text,jsonb,jsonb)') AS create_item_rpc,
    to_regprocedure('public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)') AS edit_stocks_rpc,
    to_regprocedure('inventory_transfer_internal.process_transfer(boolean,uuid,text,text,uuid,text,uuid,jsonb,text)') AS process_transfer,
    to_regprocedure('inventory_transfer_internal.assert_admin()') AS assert_admin,
    to_regprocedure('inventory_transfer_internal.open_origins(uuid,uuid,uuid,text)') AS open_origins;

-- 2) EXECUTE privileges (authenticated should have transfer RPCs; anon should not)
SELECT p.proname,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       p.prosecdef AS security_definer,
       p.proconfig
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'confirm_inventory_transfer','return_inventory_transfer','reverse_inventory_transfer',
      'inventory_create_item','inventory_update_item_info','inventory_delete_item',
      'inventory_delete_location_tree','inventory_edit_stocks'
  )
ORDER BY p.proname;

-- 3) Direct stock DML privileges (should be absent after cutover)
SELECT
    has_table_privilege('authenticated','public.inventory_stocks','INSERT') AS auth_insert,
    has_table_privilege('authenticated','public.inventory_stocks','UPDATE') AS auth_update,
    has_table_privilege('authenticated','public.inventory_stocks','DELETE') AS auth_delete,
    has_table_privilege('anon','public.inventory_stocks','INSERT') AS anon_insert;

-- 4) NULL-location stocks by item site
SELECT i.site, count(*) AS rows, coalesce(sum(s.quantity),0) AS qty
FROM public.inventory_stocks s
JOIN public.inventory_items i ON i.id = s.item_id
WHERE s.location_id IS NULL
GROUP BY i.site
ORDER BY i.site;

-- 5) Zero-quantity stock rows
SELECT count(*) AS zero_qty_rows,
       count(*) FILTER (WHERE location_id IS NULL) AS zero_unlocated
FROM public.inventory_stocks
WHERE quantity = 0;

-- 6) Duplicate bins (should be 0 when unique index exists)
SELECT item_id, location_id, slot_code, count(*) AS cnt
FROM public.inventory_stocks
GROUP BY item_id, location_id, slot_code
HAVING count(*) > 1;

-- 7) Non-finite or negative quantities
SELECT id, item_id, location_id, slot_code, quantity
FROM public.inventory_stocks
WHERE quantity < 0 OR quantity >= 'Infinity'::numeric OR quantity <> quantity;

-- 8) Stocks pointing at missing locations
SELECT s.id, s.item_id, s.location_id, s.quantity
FROM public.inventory_stocks s
LEFT JOIN public.inventory_locations l ON l.id = s.location_id
WHERE s.location_id IS NOT NULL AND l.id IS NULL;

-- 9) Site mismatch: stock location site vs item registration site (informational)
SELECT i.id AS item_id, i.site AS item_site, l.site AS location_site, count(*) AS bins, sum(s.quantity) AS qty
FROM public.inventory_stocks s
JOIN public.inventory_items i ON i.id = s.item_id
JOIN public.inventory_locations l ON l.id = s.location_id
WHERE l.site IS DISTINCT FROM i.site AND s.quantity > 0
GROUP BY i.id, i.site, l.site
ORDER BY qty DESC
LIMIT 50;

-- 10) Transfer integrity: reversal pairs and orphan reversed_line refs
SELECT
    (SELECT count(*) FROM public.inventory_transfers WHERE purpose = 'reversal') AS reversal_headers,
    (SELECT count(*) FROM public.inventory_transfers h
     WHERE h.purpose = 'reversal' AND NOT EXISTS (
         SELECT 1 FROM public.inventory_transfers o WHERE o.id = h.reversed_transfer_id
     )) AS broken_reversal_headers,
    (SELECT count(*) FROM public.inventory_transfer_items d
     WHERE d.reversed_line_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.inventory_transfer_items x WHERE x.id = d.reversed_line_id
     )) AS broken_reversed_lines;

-- 11) Profile roles used for RPC gates
SELECT role, count(*) FROM public.profiles GROUP BY role ORDER BY role;

-- 12) Function dependency snapshot (transfer package)
SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public','inventory_transfer_internal')
  AND (
      p.proname LIKE '%inventory%transfer%'
      OR p.proname LIKE '%inventory%item%'
      OR p.proname IN ('open_origins','apply_move_qty','lock_bin','assert_staff','assert_admin',
                       'blocking_successor','process_transfer','item_snapshot','team_root')
  )
ORDER BY n.nspname, p.proname;
