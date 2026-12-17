-- 2-2 cutover template. Do NOT run on production without staging verification.
-- Preconditions (all required):
--   1) 1.5 + 2-1 + phase2-2/inventory_transfer_rpc.sql applied
--   2) confirm/return/create/info/delete RPCs verified under authenticated
--   3) Legacy clients blocked or expired
--   4) SET rtb.inventory_cutover_verified = 'yes' in the same session
BEGIN;
DO $$
DECLARE
    signature text;
    fn regprocedure;
BEGIN
    IF current_setting('rtb.inventory_cutover_verified', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION '컷오버 검증 플래그가 없습니다.';
    END IF;
    FOREACH signature IN ARRAY ARRAY[
        'public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text)',
        'public.return_inventory_transfer(uuid,uuid,jsonb,text)',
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
                 AND prosecdef = (proname IN ('confirm_inventory_transfer','return_inventory_transfer','inventory_create_item'))
                 AND 'search_path=""'=ANY(proconfig)
           ) THEN
            RAISE EXCEPTION 'RPC 또는 실행 권한 검증 실패: %',signature;
        END IF;
    END LOOP;
    IF to_regprocedure('inventory_transfer_internal.apply_initial_stocks(uuid,jsonb)') IS NULL
       OR to_regprocedure('inventory_transfer_internal.process_transfer(boolean,uuid,text,text,uuid,text,uuid,jsonb,text)') IS NULL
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
-- confirm_inventory_transfer, return_inventory_transfer.

DO $$
BEGIN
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
COMMIT;
