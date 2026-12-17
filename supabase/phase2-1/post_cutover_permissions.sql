-- Review template ONLY. The 2-1 invoker functions still need these grants.
-- In 2-2 replace all affected writes (including registration/adjustment), verify
-- authenticated role tests and expire legacy clients before enabling this transaction.
BEGIN;
DO $$
BEGIN
    IF current_setting('rtb.inventory_cutover_verified', true) IS DISTINCT FROM 'yes'
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                      AND proname = 'confirm_inventory_transfer') THEN
        RAISE EXCEPTION '2-2 전환 검증 전에는 실행할 수 없습니다.';
    END IF;
END;
$$;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES
    ON public.inventory_stocks FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.inventory_items,
    public.inventory_locations, public.inventory_item_photos FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)
    FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
    IF has_any_column_privilege('authenticated', 'public.inventory_stocks', 'INSERT,UPDATE,REFERENCES')
       OR has_table_privilege('authenticated', 'public.inventory_stocks', 'DELETE,TRIGGER,TRUNCATE') THEN
        RAISE EXCEPTION '상속 또는 컬럼별 권한을 재검토하세요.';
    END IF;
END;
$$;
COMMIT;
