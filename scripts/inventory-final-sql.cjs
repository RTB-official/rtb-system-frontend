// Generate a review artifact only. This script never connects to a database.
const { readFileSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");

const sources = [
    "migrations/20261217113942_inventory_transfers_phase1.sql",
    "phase2-1/inventory_item_writes.sql",
    "phase2-2/inventory_transfer_rpc.sql",
    "phase2-3/inventory_transfer_reversal.sql",
    "phase2-3/post_cutover_permissions.sql",
];

function bundle() {
    const bodies = sources.map((file) => {
        const sql = readFileSync(resolve(__dirname, "../supabase", file), "utf8").replace(/\r\n/g, "\n");
        if (sql.match(/^(BEGIN|COMMIT|ROLLBACK);$/gm)?.join("") !== "BEGIN;COMMIT;") {
            throw new Error(`Unexpected transaction boundary: ${file}`);
        }
        return `-- ${file}\n${sql.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "").trim()}`;
    });
    return `-- REVIEW ONLY: fresh installation, PostgreSQL 17, run once in a dedicated session.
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

${bodies.join("\n\n")}

NOTIFY pgrst, 'reload schema';
COMMIT;
`;
}
module.exports = { bundle, sources };
if (require.main === module) {
    writeFileSync(resolve(__dirname, "../supabase/inventory-final-cutover.sql"), bundle());
}
