// npm exec --yes --package=@electric-sql/pglite@0.3.14 -- node --test tests/inventory-phase2-1.test.cjs
// Never loads the application client, credentials, .env or a remote database.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { delimiter } = require("node:path");
const { randomUUID } = require("node:crypto");
const { PGlite } = require(require.resolve("@electric-sql/pglite", { paths: process.env.PATH.split(delimiter) }));
const { build } = require("esbuild");
const db = new PGlite();
const [author, staff, admin, factory, team, category] = Array.from({ length: 6 }, () => randomUUID());
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const scalar = async (sql, params) => Object.values((await rows(sql, params))[0])[0];
const as = async id => {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${id}'`);
    userId = id;
};
const stocks = id => rows("select * from inventory_stocks where item_id=$1 order by id", [id]);
const detail = id => api.fetchInventoryItemDetail(id, { categories: [] });
const file = name => new File(["test"], name, { type: "image/jpeg" });
const files = new Set();
const calls = [];
const legacyTotals = [];
let api, userId, failCleanup = false;

// Replace only transport and external file services; the real inventoryApi.ts executes.
const client = {
    auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
    from(table) {
        assert.equal(table, "inventory_items");
        return { select(fields) {
            assert.match(fields, /revision,[\s\S]+inventory_stocks\s*\(\s*revision,/);
            return { eq(key, id) {
                assert.equal(key, "id");
                return { async single() {
                    const data = (await rows(`select i.*,
                        (select json_agg(s.*) from (select st.*,row_to_json(l) inventory_locations
                         from inventory_stocks st left join inventory_locations l on l.id=st.location_id
                         where st.item_id=i.id order by st.id) s) inventory_stocks,
                        (select json_agg(p.*) from inventory_item_photos p where p.item_id=i.id) inventory_item_photos,
                        (select row_to_json(c) from inventory_categories c where c.id=i.category_id) inventory_categories
                        from inventory_items i where i.id=$1`, [id]))[0];
                    return { data, error: null };
                } };
            } };
        } };
    },
    async rpc(name, params) {
        assert.match(name, /^inventory_[a-z_]+$/);
        calls.push({ name, params });
        const args = Object.keys(params).map((k, i) => `${k} => $${i + 1}`).join(",");
        const values = Object.values(params).map(v => v && typeof v === "object" ? JSON.stringify(v) : v);
        try {
            return { data: await scalar(`select public.${name}(${args})`, values), error: null };
        } catch (error) {
            return { error, data: null };
        }
    },
};

before(async () => {
    const result = await build({
        entryPoints: ["src/lib/inventoryApi.ts"], bundle: true, platform: "node", format: "cjs", write: false,
        plugins: [{ name: "isolate", setup(b) {
            b.onResolve({ filter: /^\.\/(supabase|fileStorage|workLogApi)$/ }, a => ({ path: a.path, external: true }));
        } }],
    });
    const mod = { exports: {} };
    const adapters = {
        "./supabase": { supabase: client },
        "./workLogApi": { compressReceiptImage: async f => f },
        "./fileStorage": {
            createSignedUrls: async (_, paths) => paths.map(p => `mock:${p}`),
            uploadFile: async (_, path, f) => {
                if (f.name === "bad.jpg") throw Error("upload failed");
                files.add(path);
            },
            removeFiles: async (_, paths) => {
                if (failCleanup) throw Error("cleanup failed");
                paths.forEach(p => files.delete(p));
            },
        },
    };
    new Function("module", "exports", "require", result.outputFiles[0].text)(mod, mod.exports, id => adapters[id]);
    api = mod.exports;
    await db.exec(`create role anon; create role authenticated nologin nosuperuser noinherit nobypassrls;
        create role service_role; create schema auth; create table auth.users(id uuid primary key);
        create function auth.uid() returns uuid stable language sql as $$
          select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
        create table public.profiles(id uuid primary key,role text);
        grant usage on schema auth to authenticated; grant select on profiles to authenticated;
        insert into profiles values ('${author}','staff'),('${staff}','staff'),('${admin}','admin');
        insert into auth.users select id from profiles;`);
    const migration = f => readFileSync(`supabase/migrations/${f}.sql`, "utf8");
    await db.exec(migration("20261026013818_inventory_status_phase1").split("-- Storage bucket")[0]);
    for (const f of ["20261026015413_inventory_masters_write_authenticated",
        "20261026042121_inventory_categories_hierarchy", "20261027010728_inventory_tool_categories_phase4_schema",
        "20261029014500_inventory_items_form_metadata", "20261203090000_inventory_site_scope",
        "20261209020000_inventory_site_ulsan_to_workteam", "20261217113942_inventory_transfers_phase1"]) {
        await db.exec(migration(f));
    }
    await db.exec(`insert into inventory_locations(id,name,site) values
        ('${factory}','factory A','factory'),('${team}','test team','workteam');
        insert into inventory_categories(id,name) values ('${category}','test category');`);
    // SQL-only baseline, before installing 2-1. Reproduce the old keepIds deletion and stale update.
    for (const editor of [author, staff, admin]) {
        const id = randomUUID(), original = randomUUID();
        await as(author);
        await db.exec(`insert into inventory_items(id, name, created_by) values ('${id}', 'legacy', auth.uid());
            insert into inventory_stocks(id,item_id,location_id,quantity) values ('${original}','${id}','${factory}',10);
            update inventory_stocks set quantity=7 where id='${original}';
            insert into inventory_stocks(item_id,location_id,quantity) values ('${id}','${team}',3);`);
        await as(editor);
        await db.exec(`delete from inventory_stocks where item_id='${id}' and id<>'${original}';
            update inventory_stocks set quantity=10 where id='${original}';`);
        legacyTotals.push((await stocks(id)).map(s => Number(s.quantity)).sort((a,b) => b-a));
    }
    await db.exec("reset role");
    await db.exec(readFileSync("supabase/phase2-1/inventory_item_writes.sql", "utf8"));
    console.log("Isolated PostgreSQL", await scalar("show server_version"));
    await as(author);
});
after(async () => db.close());

async function create(quantity = 10, extra = {}) {
    await as(author);
    return api.createInventoryItem({ name: "렌치", site: "factory", locationId: factory, quantity, ...extra });
}
const drafts = d => d.stocks.map(s => ({ id: s.id, quantity: String(s.quantity),
    site: s.locationSite ?? d.site, locationId: s.locationId ?? "", slotCode: s.slotCode }));
const save = (d, fields, form = drafts(d), removed = []) => api.saveInventoryItemEdits(d,
    api.buildInventoryInfoPatch(d, { ...d, ...fields }), api.buildInventoryStockChanges(d, form, removed), []);
const move = (d, qty) => api.editInventoryStocks(d.id, [{
    op: "move", ...api.inventoryStockRef(d.stocks[0]), location_id: team, site: "workteam", slot_code: "", quantity: qty,
}]);

test("SQL baseline: stale full-list sync loses move for author/admin and inflates staff total to 13", () => {
    assert.deepEqual(legacyTotals, [[10], [10, 3], [10]]);
});

for (const [role, id] of Object.entries({ author, staff, admin })) {
    test(`API: ${role} stale note preserves 7/3, no stock payload or DML`, async () => {
        const item = await create();
        await as(id);
        const old = await detail(item);
        assert.equal(old.totalQuantity, 10);
        await as(id === staff ? author : staff);
        await move(await detail(item), 3);
        const split = await stocks(item);
        assert.equal(split.length, 2);
        assert.equal(Number(split.find(r => r.location_id === team).quantity), 3);
        assert.equal(Number(split.find(r => r.location_id === factory).quantity), 7);
        await as(id);
        const start = calls.length;
        await save(old, { note: role });
        assert.deepEqual(calls.slice(start), [{ name: "inventory_update_item_info",
            params: { p_item_id: item, p_revision: old.revision, p_patch: { note: role } } }]);
        assert.deepEqual(await stocks(item), split);
        assert.equal((await detail(item)).note, role);
    });
}

test("API: registration, unlocated stock, per-field patches and metadata preservation", async () => {
    const id = await create(10, { locationId: null });
    const before = await stocks(id);
    assert.equal(before[0].location_id, null);
    await db.query(`update inventory_items set metadata='{"custom":{"keep":1},"fieldValues":{"hidden":42}}' where id=$1`, [id]);
    for (const [key, value] of Object.entries({ name: "스패너", spec: "17 mm", note: "test", minQuantity: 3, categoryId: category })) {
        await save(await detail(id), { [key]: value });
        assert.equal((await detail(id))[key], value);
        assert.deepEqual(await stocks(id), before);
    }
    const d = await detail(id);
    await save(d, { formData: { ...d.formData, manufacturer: "RTB", modelName: "Z",
        fieldValues: { date: "2026-12-17" }, activeButtonIds: ["button"] } });
    const meta = await scalar("select metadata from inventory_items where id=$1", [id]);
    assert.deepEqual(meta, { custom: { keep: 1 }, fieldValues: { hidden: 42, date: "2026-12-17" },
        manufacturer: "RTB", modelName: "Z", activeButtonIds: ["button"] });
    for (const field of ["site", "unit", "created_by", "created_at", "stocks", "revision"]) {
        await assert.rejects(api.updateInventoryItemInfo(id, (await detail(id)).revision, { [field]: "x" }), /허용되지/);
    }
    assert.deepEqual(await stocks(id), before);
});

test("API + SQL: existing rows start at 0; legacy item update invalidates open info version", async () => {
    const id = await scalar("select id from inventory_items where name='legacy' limit 1");
    const d = await detail(id);
    assert.equal(d.revision, 0);
    const before = await stocks(id);
    await as(staff);
    await db.query("update inventory_items set note='new', updated_at='2000-01-01', revision=0 where id=$1", [id]);
    await as(author);
    await assert.rejects(save(d, { note: "old" }), /정보가 변경/);
    assert.equal((await detail(id)).note, "new");
    assert.deepEqual(await stocks(id), before);
});

test("API: distinct slots, single edit, full relocation, merge and stale mixed rollback", async () => {
    const id = await create(0, { stocks: ["A", "B"].map(slotCode => ({ locationId: factory, slotCode, quantity: 5 })) });
    let d = await detail(id);
    const before = await stocks(id);
    await save(d, { note: "two slots" });
    assert.deepEqual(await stocks(id), before);
    d = await detail(id);
    const form = drafts(d);
    form[0].quantity = "6";
    await save(d, {}, form);
    assert.equal(calls.at(-1).params.p_changes.length, 1);
    assert.equal((await detail(id)).totalQuantity, 11);
    d = await detail(id);
    await as(staff);
    await move(d, 6);
    const afterMove = await stocks(id);
    await as(author);
    await save(d, { note: "moved" });
    assert.deepEqual(await stocks(id), afterMove);
    const stale = await detail(id);
    const source = stale.stocks.find(s => s.locationId === factory);
    await as(staff);
    await move({ ...stale, stocks: [source] }, 5);
    await as(author);
    const edited = drafts(stale);
    edited.find(s => s.id === source.id).quantity = "9";
    await assert.rejects(save(stale, { note: "must roll back" }, edited), /재고|다시 열어/);
    const now = await detail(id);
    assert.equal(now.note, "moved");
    assert.equal(now.totalQuantity, 11);
    assert.equal(now.stocks.find(s => s.locationId === team).quantity, 11);
});

test("API: full 10 move, stale info CAS, positive deletion guard and deleted item", async () => {
    const id = await create();
    const old = await detail(id);
    await as(staff);
    await move(old, 10);
    const before = await stocks(id);
    await as(author);
    await save(old, { note: "full" });
    assert.deepEqual(await stocks(id), before);
    assert.equal(before[0].location_id, team);
    await as(staff);
    await assert.rejects(save(old, { note: "lost" }), /정보가 변경/);
    assert.equal((await detail(id)).note, "full");
    await as(author);
    await assert.rejects(api.deleteInventoryItem(id, (await detail(id)).revision), /재고가 남아/);
    await assert.rejects(api.editInventoryStocks(id, [{ op: "remove", ...api.inventoryStockRef((await detail(id)).stocks[0]) }]), /수량이 남/);
    const zero = await create(0);
    const opened = await detail(zero);
    await as(admin);
    await api.deleteInventoryItem(zero, opened.revision);
    await as(author);
    await assert.rejects(save(opened, { name: "gone" }), /삭제된/);
});

test("API: RLS zero-row delete and missing table grant, info works without stock DML grants", async () => {
    const id = await create(0);
    const d = await detail(id);
    await as(staff);
    await assert.rejects(api.deleteInventoryItem(id, d.revision), /권한/);
    await assert.rejects(api.editInventoryStocks(id, [{ op: "remove", ...api.inventoryStockRef(d.stocks[0]) }]), /권한/);
    await db.exec("reset role; revoke insert, update, delete on inventory_stocks from authenticated; set role authenticated");
    try {
        const form = drafts(d);
        form[0].quantity = "3";
        await assert.rejects(save(d, {}, form), /권한/);
        await save(d, { note: "info only" });
    } finally {
        await db.exec("reset role; grant insert, update, delete on inventory_stocks to authenticated; set role authenticated");
    }
    assert.equal((await detail(id)).totalQuantity, 0);
});

test("API: photo only, staged file failures, rollback, cleanup warning and atomic creation", async () => {
    const id = await create();
    const d = await detail(id);
    const before = await stocks(id);
    await assert.rejects(api.updateInventoryItemInfo(id, d.revision, { note: "failed" },
        [file("a.jpg"), file("bad.jpg")]), /upload failed/);
    assert.equal(files.size, 0);
    assert.equal((await detail(id)).note, "");
    await api.updateInventoryItemInfo(id, d.revision, {}, [file("ok.jpg")]);
    await assert.rejects(api.updateInventoryItemInfo(id, d.revision, {}, [file("stale.jpg")]), /정보가 변경/);
    assert.equal(files.size, 1);
    const photo = await detail(id);
    const patch = { remove_photos: [photo.photos[0].id] };
    await as(staff);
    await assert.rejects(api.updateInventoryItemInfo(id, photo.revision, patch), /권한/);
    assert.equal(files.size, 1);
    await as(author);
    failCleanup = true;
    try {
        assert.match(await api.updateInventoryItemInfo(id, photo.revision, patch), /DB 반영은 완료/);
    } finally { failCleanup = false; }
    assert.equal((await detail(id)).photos.length, 0);
    assert.deepEqual(await stocks(id), before);
    const count = await scalar("select count(*) from inventory_items");
    await assert.rejects(create(-1, { photos: [file("new.jpg")] }), /수량/);
    await assert.rejects(create(1, { photos: [file("bad.jpg")] }), /upload failed/);
    assert.equal(await scalar("select count(*) from inventory_items"), count);
    assert.equal(files.size, 1);
});

test("API + SQL: subtree guard, stock row removal and location delete", async () => {
    const parent = randomUUID(), child = randomUUID();
    await db.exec(`insert into inventory_locations(id,parent_id,name,site) values
        ('${parent}',null,'parent','factory'),('${child}','${parent}','child','factory')`);
    const id = await create(1, { locationId: child });
    await assert.rejects(api.deleteInventoryLocation(parent), /재고가 남아/);
    assert.equal(Number(await scalar("select count(*) from inventory_locations where id in ($1,$2)", [parent, child])), 2);
    await assert.rejects(db.query("delete from inventory_locations where id=$1", [parent]), /재고가 남아/);
    const d = await detail(id);
    await save(d, { note: "adjust" }, [{ ...drafts(d)[0], quantity: "0" },
        { locationId: "", site: "factory", slotCode: "", quantity: "2" }]);
    const updated = await detail(id);
    const kept = drafts(updated).filter(s => !s.locationId);
    assert.throws(() => save(updated, {}, kept), /누락/);
    await save(updated, {}, kept, [updated.stocks.find(s => s.locationId === child).id]);
    await api.deleteInventoryLocation(parent);
    assert.equal((await detail(id)).totalQuantity, 2);
    assert.equal((await stocks(id)).length, 1);
});

test("SQL fixture + API: outstanding dispatch protects item and team with zero stock", async () => {
    const location = randomUUID();
    const id = await create(1);
    const stock = (await stocks(id))[0];
    await db.exec(`reset role;
        insert into inventory_locations(id,name,site) values ('${location}','open team','workteam');
        with h as (insert into inventory_transfers(request_id,request_hash,transfer_type,from_site,to_site,
          from_scope,to_scope,from_label,to_label,line_count,created_by_name)
          values(gen_random_uuid(),decode(repeat('01',32),'hex'),'dispatch','factory','workteam',
          'site','site','factory','team',1,'tester') returning id)
        insert into inventory_transfer_items(transfer_id,line_no,item_id,from_stock_id,from_location_id,
          to_location_id,to_team_id,from_path,to_path,quantity,item_name,item_spec,unit,item_snapshot)
          select id,1,'${id}','${stock.id}','${factory}','${location}','${location}','A','B',1,'tool','','EA',
          '{"raw_spec":"","metadata":{},"fields":[],"button_groups":[]}' from h;
        update inventory_stocks set quantity=0 where item_id='${id}'; set role authenticated;`);
    await assert.rejects(api.deleteInventoryItem(id, (await detail(id)).revision), /미반납/);
    await assert.rejects(api.deleteInventoryLocation(location), /미반납/);
});

test("SQL: permission template refuses premature cutover", async () => {
    await db.exec("reset role");
    await assert.rejects(db.exec(readFileSync("supabase/phase2-1/post_cutover_permissions.sql", "utf8")), /2-2 전환/);
    await db.exec("rollback");
});
