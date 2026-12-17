// npm exec --yes --package=embedded-postgres@17.12.0-beta.19 -- node --test tests/inventory-phase2-3.test.cjs
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, mkdtempSync } = require("node:fs");
const { delimiter, join } = require("node:path");
const { tmpdir } = require("node:os");
const { pathToFileURL } = require("node:url");
const { randomUUID } = require("node:crypto");
const { build } = require("esbuild");

const resolve = (name) => require.resolve(name, { paths: process.env.PATH.split(delimiter) });
let native;
try {
    native = resolve("embedded-postgres");
} catch (e) {
    if (e.code !== "MODULE_NOT_FOUND") throw e;
}
let db, cluster;
async function isolatedDatabase() {
    if (!native) {
        const { PGlite } = require(resolve("@electric-sql/pglite"));
        return new PGlite();
    }
    const { default: EmbeddedPostgres } = await import(pathToFileURL(native).href);
    const port = await new Promise((ok, fail) => {
        const server = require("node:net").createServer().once("error", fail);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close(() => ok(port));
        });
    });
    cluster = new EmbeddedPostgres({
        databaseDir: mkdtempSync(join(tmpdir(), "rtb-p23-")),
        port,
        password: randomUUID(),
        persistent: false,
        authMethod: "scram-sha-256",
        initdbFlags: ["--encoding=UTF8", "--locale=C"],
        postgresFlags: ["-h", "127.0.0.1"],
        onLog() {},
        onError(e) {
            if (/FATAL|PANIC/.test(String(e))) console.error(e);
        },
    });
    await cluster.initialise();
    await cluster.start();
    const connection = cluster.getPgClient("postgres", "127.0.0.1");
    await connection.connect();
    return {
        exec: (sql) => connection.query(sql),
        query: (sql, params) => connection.query(sql, params),
        close: async () => {
            await connection.end();
            await cluster.stop();
        },
    };
}
const [author, staff, admin] = [randomUUID(), randomUUID(), randomUUID()];
const factory = randomUUID();
const shelfA = randomUUID();
const shelfB = randomUUID();
const shelfC = randomUUID();
const teamA = randomUUID();
const teamABox1 = randomUUID();
const teamABox2 = randomUUID();
const teamB = randomUUID();
const teamBBox = randomUUID();

const rows = async (sql, params) => (await db.query(sql, params)).rows;
const scalar = async (sql, params) => Object.values((await rows(sql, params))[0])[0];
const files = new Set();
let api;
let userId;

const as = async (id) => {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${id}'`);
    userId = id;
};

const client = {
    auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
    from(table) {
        assert.equal(table, "inventory_items");
        return {
            select() {
                return {
                    async order() {
                        const data = await rows(`select i.*,
                            (select json_agg(s.*) from (select st.*,row_to_json(l) inventory_locations
                                from inventory_stocks st left join inventory_locations l on st.location_id=l.id
                                where st.item_id=i.id) s) inventory_stocks,
                            (select row_to_json(c) from inventory_categories c where c.id=i.category_id) inventory_categories
                            from inventory_items i order by i.updated_at desc`);
                        return { data, error: null };
                    },
                    eq(_k, id) {
                        return {
                            async single() {
                                const data = (
                                    await rows(
                                        `select i.*,
                    (select json_agg(s.*) from (select st.*, row_to_json(l) inventory_locations
                     from inventory_stocks st left join inventory_locations l on l.id=st.location_id
                     where st.item_id=i.id order by st.id) s) inventory_stocks,
                    (select json_agg(p.*) from inventory_item_photos p where p.item_id=i.id) inventory_item_photos,
                    (select row_to_json(c) from inventory_categories c where c.id=i.category_id) inventory_categories
                    from inventory_items i where i.id=$1`,
                                        [id]
                                    )
                                )[0];
                                if (data) data.revision = Number(data.revision);
                                return { data, error: null };
                            },
                        };
                    },
                };
            },
        };
    },
    async rpc(name, params) {
        const args = Object.keys(params)
            .map((k, i) => `${k} => $${i + 1}`)
            .join(",");
        const values = Object.values(params).map((v) => (v && typeof v === "object" ? JSON.stringify(v) : v));
        try {
            return {
                data: await scalar(`select public.${name}(${args})`, values),
                error: null,
            };
        } catch (error) {
            return { error, data: null };
        }
    },
};

async function boot() {
    db = await isolatedDatabase();
    console.log("isolated database:", native ? "native" : "PGlite", await scalar("show server_version"));
    const result = await build({
        entryPoints: ["src/lib/inventoryApi.ts"],
        bundle: true,
        platform: "node",
        format: "cjs",
        write: false,
        plugins: [
            {
                name: "isolate",
                setup(b) {
                    b.onResolve({ filter: /^\.\/(supabase|fileStorage|workLogApi)$/ }, (a) => ({
                        path: a.path,
                        external: true,
                    }));
                },
            },
        ],
    });
    const mod = { exports: {} };
    const adapters = {
        "./supabase": { supabase: client },
        "./workLogApi": { compressReceiptImage: async (f) => f },
        "./fileStorage": {
            createSignedUrls: async (_, paths) => paths.map((p) => `mock:${p}`),
            uploadFile: async (_, path) => files.add(path),
            removeFiles: async (_, paths) => paths.forEach((path) => files.delete(path)),
        },
    };
    new Function("module", "exports", "require", result.outputFiles[0].text)(
        mod,
        mod.exports,
        (id) => adapters[id]
    );
    api = mod.exports;

    await db.exec(`create role anon; create role authenticated nologin nosuperuser noinherit nobypassrls;
        create role service_role; create schema auth; create table auth.users(id uuid primary key);
        create function auth.uid() returns uuid stable language sql as $$
          select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
        create table public.profiles(id uuid primary key, role text, name text);
        grant usage on schema auth to authenticated; grant select on profiles to authenticated;
        insert into profiles values
          ('${author}','staff','Author'), ('${staff}','staff','Staff'), ('${admin}','admin','Admin');
        insert into auth.users select id from profiles;`);
    const migration = (f) => readFileSync(`supabase/migrations/${f}.sql`, "utf8");
    await db.exec(migration("20261026013818_inventory_status_phase1").split("-- Storage bucket")[0]);
    for (const f of [
        "20261026015413_inventory_masters_write_authenticated",
        "20261026042121_inventory_categories_hierarchy",
        "20261027010728_inventory_tool_categories_phase4_schema",
        "20261028235425_inventory_category_form_fields",
        "20261029014500_inventory_items_form_metadata",
        "20261203090000_inventory_site_scope",
        "20261209020000_inventory_site_ulsan_to_workteam",
    ]) {
        await db.exec(migration(f));
    }
    // Match the number and placement of existing bins, not real items or quantities.
    await db.exec(`with seed as (
        insert into inventory_items(name,site,created_by)
        select 'legacy-'||n,'factory','${author}' from generate_series(1,109) n returning id
    ) insert into inventory_stocks(item_id,quantity) select id,7 from seed`);
    const baseline = await rows("select id,item_id,location_id,slot_code,quantity from inventory_stocks order by id");
    const { bundle } = require("../scripts/inventory-final-sql.cjs");
    const sql = readFileSync("supabase/inventory-final-cutover.sql", "utf8").replace(/\r\n/g, "\n");
    assert.equal(sql, bundle());
    await assert.rejects(db.exec(sql), /검증 플래그/);
    await db.exec("rollback; set rtb.inventory_cutover_verified = 'yes'");
    await assert.rejects(db.exec(sql.replace(/COMMIT;\s*$/, "select 1/0; COMMIT;")), /division by zero/);
    await db.exec("rollback");
    assert.equal(await scalar("select to_regclass('public.inventory_transfers') is null"), true);
    assert.equal(await scalar("select has_table_privilege('authenticated','inventory_stocks','UPDATE')"), true);
    await db.exec(sql);
    assert.deepEqual(await rows("select id,item_id,location_id,slot_code,quantity from inventory_stocks order by id"), baseline);
    assert.equal(await scalar("select has_table_privilege('authenticated','inventory_stocks','UPDATE')"), false);
    await assert.rejects(db.exec(sql), /신규 설치 조건/);
    await db.exec("rollback; reset rtb.inventory_cutover_verified");
    console.log("fresh bundle: approval, injected rollback, commit, duplicate install rejection OK");
    await db.exec(`insert into inventory_locations(id,name,site,kind) values
        ('${factory}','공장','factory','zone'),
        ('${shelfA}','A-01-01','factory','shelf'),
        ('${shelfB}','A-01-02','factory','shelf'),
        ('${shelfC}','A-01-03','factory','shelf'),
        ('${teamA}','안재훈 팀','workteam','zone'),
        ('${teamABox1}','공구함1','workteam','shelf'),
        ('${teamABox2}','공구함2','workteam','shelf'),
        ('${teamB}','온권태 팀','workteam','zone'),
        ('${teamBBox}','트럭','workteam','shelf');
        update inventory_locations set parent_id='${factory}' where id in ('${shelfA}','${shelfB}','${shelfC}');
        update inventory_locations set parent_id='${teamA}' where id in ('${teamABox1}','${teamABox2}');
        update inventory_locations set parent_id='${teamB}' where id='${teamBBox}';`);
    await as(author);
}

before(boot);
after(async () => db?.close());

async function seedItem(name, locationId, qty, unit = "EA") {
    await as(author);
    const id = await api.createInventoryItem({
        name,
        site: "factory",
        unit,
        locationId,
        quantity: qty,
    });
    return api.fetchInventoryItemDetail(id, { categories: [] });
}

function locations() {
    return [
        { id: factory, parentId: null, name: "공장", kind: "zone", sortOrder: 0, site: "factory" },
        { id: shelfA, parentId: factory, name: "A-01-01", kind: "shelf", sortOrder: 0, site: "factory" },
        { id: shelfB, parentId: factory, name: "A-01-02", kind: "shelf", sortOrder: 0, site: "factory" },
        { id: shelfC, parentId: factory, name: "A-01-03", kind: "shelf", sortOrder: 0, site: "factory" },
        { id: teamA, parentId: null, name: "안재훈 팀", kind: "zone", sortOrder: 0, site: "workteam" },
        { id: teamABox1, parentId: teamA, name: "공구함1", kind: "shelf", sortOrder: 0, site: "workteam" },
        { id: teamABox2, parentId: teamA, name: "공구함2", kind: "shelf", sortOrder: 0, site: "workteam" },
        { id: teamB, parentId: null, name: "온권태 팀", kind: "zone", sortOrder: 0, site: "workteam" },
        { id: teamBBox, parentId: teamB, name: "트럭", kind: "shelf", sortOrder: 0, site: "workteam" },
    ];
}

const detail = (id) => api.fetchInventoryItemDetail(id, { categories: [] });
const qty = async (id, loc, slot = "") =>
    Number(
        await scalar(
            `select coalesce(sum(quantity),0) from inventory_stocks
     where item_id=$1 and location_id is not distinct from $2 and slot_code=$3`,
            [id, loc, slot]
        )
    );
async function inspect(sql, params) {
    const restore = userId;
    await db.exec("reset role");
    try {
        return await rows(sql, params);
    } finally {
        await as(restore);
    }
}
const lines = (result) =>
    inspect(
        `select d.*,h.transfer_type,h.purpose,h.reversed_transfer_id,h.memo,h.transfer_no
    from inventory_transfer_items d
    join inventory_transfers h on h.id=d.transfer_id where transfer_id=$1 order by line_no`,
        [result.transferId]
    );
async function balance(id, location, origin, slot = "") {
    const team = api.inventoryLocationTeamRoot(locations(), location);
    const [row] = await inspect(
        `select remaining from inventory_transfer_internal.open_origins($1,$2,$3,$4)
        where origin_id=$5`,
        [id, team, location, slot, origin]
    );
    return Number(row?.remaining ?? 0);
}
async function stock(id, from, slot = "") {
    const s = (await detail(id)).stocks.find((s) => s.locationId === from && s.slotCode === slot);
    assert.ok(s, `missing stock at ${from}/${slot}`);
    return s;
}
async function move(id, from, to, quantity, slot = "") {
    return api.confirmInventoryStockLocationMove({
        source: await stock(id, from, slot),
        itemId: id,
        itemSite: "factory",
        targetLocationId: to,
        targetSite: locations().find((l) => l.id === to)?.site ?? "factory",
        quantity,
        locations: locations(),
    });
}
function reverse(transferId, reason = "운영 취소", requestId = randomUUID()) {
    return api.reverseInventoryTransfer({ requestId, transferId, reason });
}
const company = async (id) => Number(await scalar(`select coalesce(sum(quantity),0) from inventory_stocks where item_id=$1`, [id]));
const siteQty = async (id, site) =>
    Number(
        await scalar(
            `select coalesce(sum(s.quantity),0) from inventory_stocks s
             left join inventory_locations l on l.id=s.location_id
             join inventory_items i on i.id=s.item_id
             where s.item_id=$1 and case when s.location_id is null then i.site else l.site end=$2`,
            [id, site]
        )
    );

test("final: 109 legacy unlocated bins, dispatch, partial return to NULL, LIFO restoration", async () => {
    assert.equal(Number(await scalar(`select count(*) from inventory_stocks
        where location_id is null and revision=0 and quantity=7`)), 109);
    const id = await scalar("select id from inventory_items where name='legacy-1'");
    const sent = await move(id, null, teamABox1, 3);
    const ret = await move(id, teamABox1, null, 1);
    assert.equal(await qty(id, null), 5);
    await as(admin);
    await assert.rejects(reverse(sent.transferId), /후속 전표/);
    await reverse(ret.transferId);
    await reverse(sent.transferId);
    assert.equal(await qty(id, null), 7);
    assert.equal((await detail(id)).stocks.length, 1);
});

// —— 01 정상 반출 전표 취소
test("01 reverse dispatch restores factory", async () => {
    const { id } = await seedItem("반출취소", shelfA, 5);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 3);
    assert.equal(await qty(id, teamABox1), 3);
    await as(admin);
    const rev = await reverse(sent.transferId);
    const [r] = await lines(rev);
    assert.equal(r.purpose, "reversal");
    assert.equal(r.reversed_transfer_id, sent.transferId);
    assert.equal(r.transfer_type, "inbound");
    assert.equal(await qty(id, shelfA), 5);
    assert.equal(await qty(id, teamABox1), 0);
    assert.equal(await company(id), 5);
});

// —— 02·03 부분/전량 반납 전표 취소
test("02,03 reverse partial and full return", async () => {
    const { id } = await seedItem("반납취소", shelfA, 10);
    await as(staff);
    const [dispatch] = await lines(await move(id, shelfA, teamABox1, 10));
    const partial = await move(id, teamABox1, shelfB, 4);
    assert.equal((await lines(partial))[0].purpose, "return");
    assert.equal(await balance(id, teamABox1, dispatch.id), 6);
    await as(admin);
    await reverse(partial.transferId, "부분반납 취소");
    assert.equal(await qty(id, teamABox1), 10);
    assert.equal(await qty(id, shelfB), 0);
    assert.equal(await balance(id, teamABox1, dispatch.id), 10);

    await as(staff);
    const full = await move(id, teamABox1, shelfA, 10);
    await as(admin);
    await reverse(full.transferId, "전량반납 취소");
    assert.equal(await qty(id, teamABox1), 10);
    assert.equal(await balance(id, teamABox1, dispatch.id), 10);
});

// —— 04·05·06·07 이동 유형별 취소
test("04,05,06,07 reverse team transfer, team relocation, factory relocation, slot move", async () => {
    const { id } = await seedItem("유형취소", shelfA, 12);
    await as(staff);
    const [origin] = await lines(await move(id, shelfA, teamABox1, 12));
    const teamXfer = await move(id, teamABox1, teamBBox, 3);
    await as(admin);
    await reverse(teamXfer.transferId);
    assert.equal(await qty(id, teamABox1), 12);
    assert.equal(await balance(id, teamABox1, origin.id), 12);

    await as(staff);
    const inner = await move(id, teamABox1, teamABox2, 4);
    await as(admin);
    await reverse(inner.transferId);
    assert.equal(await qty(id, teamABox1), 12);

    const { id: id2 } = await seedItem("공장이동취소", shelfA, 6);
    await as(staff);
    const reloc = await move(id2, shelfA, shelfB, 6);
    await as(admin);
    await reverse(reloc.transferId);
    assert.equal(await qty(id2, shelfA), 6);
    assert.equal(await qty(id2, shelfB), 0);

    await as(staff);
    const slotMove = await api.confirmInventoryTransfer({
        requestId: randomUUID(),
        transferType: "team_relocation",
        fromScope: "location",
        fromLocationId: teamABox1,
        toScope: "location",
        toLocationId: teamABox1,
        lines: [
            {
                fromStockId: (await stock(id, teamABox1)).id,
                itemId: id,
                expectedRevision: (await stock(id, teamABox1)).revision,
                fromLocationId: teamABox1,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "S|1",
                quantity: 2,
            },
        ],
    });
    assert.equal(await qty(id, teamABox1, "S|1"), 2);
    await as(admin);
    await reverse(slotMove.transferId);
    assert.equal(await qty(id, teamABox1), 12);
    assert.equal(await qty(id, teamABox1, "S|1"), 0);
});

// —— 08 다중 품목 일괄 취소
test("08 reverse multi-item batch", async () => {
    const a = await seedItem("일괄A", shelfA, 3);
    const b = await seedItem("일괄B", shelfB, 5);
    await as(staff);
    const batch = await api.confirmInventoryTransfer({
        requestId: randomUUID(),
        transferType: "dispatch",
        fromScope: "site",
        toScope: "location",
        toLocationId: teamABox1,
        lines: [
            {
                fromStockId: a.stocks[0].id,
                itemId: a.id,
                expectedRevision: a.stocks[0].revision,
                fromLocationId: shelfA,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 2,
            },
            {
                fromStockId: b.stocks[0].id,
                itemId: b.id,
                expectedRevision: b.stocks[0].revision,
                fromLocationId: shelfB,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 3,
            },
        ],
    });
    await as(admin);
    await reverse(batch.transferId);
    assert.equal(await qty(a.id, shelfA), 3);
    assert.equal(await qty(b.id, shelfB), 5);
    assert.equal(await qty(a.id, teamABox1), 0);
});

// —— 09 다중 출발지 원위치 복원
test("09 reverse multi-source restores each origin", async () => {
    const { id } = await seedItem("다출발", shelfA, 4);
    await db.exec("reset role");
    await db.query(
        `insert into inventory_stocks(item_id,location_id,slot_code,quantity) values ($1,$2,'',6)`,
        [id, shelfB]
    );
    await as(staff);
    const sa = await stock(id, shelfA);
    const sb = await stock(id, shelfB);
    const sent = await api.confirmInventoryTransfer({
        requestId: randomUUID(),
        transferType: "dispatch",
        fromScope: "site",
        toScope: "location",
        toLocationId: teamABox1,
        lines: [
            {
                fromStockId: sa.id,
                itemId: id,
                expectedRevision: sa.revision,
                fromLocationId: shelfA,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 4,
            },
            {
                fromStockId: sb.id,
                itemId: id,
                expectedRevision: sb.revision,
                fromLocationId: shelfB,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 6,
            },
        ],
    });
    assert.equal(await qty(id, teamABox1), 10);
    await as(admin);
    await reverse(sent.transferId);
    assert.equal(await qty(id, shelfA), 4);
    assert.equal(await qty(id, shelfB), 6);
    assert.equal(await qty(id, teamABox1), 0);
});

// —— 10 도착지 합산 후 취소
test("10 reverse after destination merge", async () => {
    const { id } = await seedItem("합산취소", shelfA, 5);
    await as(staff);
    await move(id, shelfA, shelfB, 2);
    const second = await move(id, shelfA, shelfB, 3);
    assert.equal(await qty(id, shelfB), 5);
    await as(admin);
    await reverse(second.transferId);
    assert.equal(await qty(id, shelfB), 2);
    assert.equal(await qty(id, shelfA), 3);
});

// —— 11 출발 재고 행이 사라진 뒤 취소 (도착 칸 기준)
test("11 reverse when original from_stock row relocated away", async () => {
    const { id } = await seedItem("행소멸", shelfA, 4);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 4);
    // full move relocates row: original shelfA stock id may now live at team
    assert.equal(await qty(id, shelfA), 0);
    await as(admin);
    await reverse(sent.transferId);
    assert.equal(await qty(id, shelfA), 4);
    assert.equal(await qty(id, teamABox1), 0);
});

// —— 12·13 재취소·역전표 재취소 거부
test("12,13 reject re-reverse and reverse-of-reversal", async () => {
    const { id } = await seedItem("재취소", shelfA, 3);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 3);
    await as(admin);
    const rev = await reverse(sent.transferId);
    await assert.rejects(reverse(sent.transferId, "다시"), /이미 취소/);
    await assert.rejects(reverse(rev.transferId, "역전표"), /역전표/);
});

// —— 14·15·16 권한·사유
test("14,15,16 staff denied, admin ok, empty reason denied", async () => {
    const { id } = await seedItem("권한취소", shelfA, 2);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 2);
    await assert.rejects(reverse(sent.transferId), /관리자|권한/);
    await as(admin);
    await assert.rejects(reverse(sent.transferId, "   "), /사유/);
    const ok = await reverse(sent.transferId, "관리자 승인 취소");
    assert.equal(ok.replayed, false);
    assert.equal(await qty(id, shelfA), 2);
});

// —— 17 후속 이동 시 원전표 차단
test("17 block original while successor exists", async () => {
    const { id } = await seedItem("후속차단", shelfA, 8);
    await as(staff);
    const dispatch = await move(id, shelfA, teamABox1, 8);
    const next = await move(id, teamABox1, teamBBox, 3);
    await as(admin);
    await assert.rejects(reverse(dispatch.transferId), /후속 전표/);
    await reverse(next.transferId);
    await reverse(dispatch.transferId);
    assert.equal(await qty(id, shelfA), 8);
});

// —— 18 반납 완료분 중복 복원 차단 (후속 반납 존재)
test("18 block dispatch reverse while return exists", async () => {
    const { id } = await seedItem("중복복원", shelfA, 5);
    await as(staff);
    const dispatch = await move(id, shelfA, teamABox1, 5);
    await move(id, teamABox1, shelfB, 2);
    await as(admin);
    await assert.rejects(reverse(dispatch.transferId), /후속 전표/);
});

// —— 19 원래 위치 삭제 시 차단
test("19 block when original location deleted", async () => {
    const loc = randomUUID();
    await db.exec("reset role");
    await db.query(`insert into inventory_locations(id,name,site,parent_id) values($1,'임시','factory',$2)`, [
        loc,
        factory,
    ]);
    const { id } = await seedItem("위치삭제", loc, 3);
    await as(staff);
    const sent = await move(id, loc, shelfB, 3);
    await db.exec("reset role");
    await db.query(`delete from inventory_locations where id=$1`, [loc]);
    await as(admin);
    await assert.rejects(reverse(sent.transferId), /위치|삭제/);
});

// —— 20 동일 요청 재시도
test("20 reverse request replay", async () => {
    const { id } = await seedItem("멱등취소", shelfA, 2);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 2);
    await as(admin);
    const requestId = randomUUID();
    const first = await reverse(sent.transferId, "멱등", requestId);
    const again = await reverse(sent.transferId, "멱등", requestId);
    assert.equal(again.replayed, true);
    assert.equal(again.transferId, first.transferId);
    await assert.rejects(reverse(sent.transferId, "다른 사유", requestId), /중복/);
    assert.equal(await qty(id, shelfA), 2);
});

// —— 21·22·23 동시성 (native only)
test(
    "21,22,23 concurrent reverse races",
    { skip: native ? false : "PGlite 단일 연결", timeout: 30000 },
    async () => {
        const clients = [0, 1].map(() => cluster.getPgClient("postgres", "127.0.0.1"));
        const [one, two] = clients;
        await Promise.all(
            clients.map(async (c) => {
                await c.connect();
                await c.query(
                    `set role authenticated; set request.jwt.claim.sub='${admin}'; set statement_timeout='8s'`
                );
            })
        );
        assert.notEqual(one.processID, two.processID);
        async function race(a, b) {
            await one.query("begin");
            const first = (await one.query(a.text, a.values)).rows[0]?.result;
            const waiting = two.query(b.text, b.values).then(
                (r) => ({ result: r.rows[0]?.result }),
                (error) => ({ error })
            );
            let blocked = false;
            try {
                const end = Date.now() + 4000;
                while (Date.now() < end) {
                    blocked = await scalar("select $1::int=any(pg_blocking_pids($2::int))", [
                        one.processID,
                        two.processID,
                    ]);
                    if (blocked) break;
                }
            } finally {
                await one.query("commit");
            }
            const second = await waiting;
            assert.ok(blocked, "second backend never waited");
            return [first, second];
        }
        try {
            // 21 same request_id replay under lock + different request_id conflict
            const { id } = await seedItem("동시취소", shelfA, 4);
            await as(staff);
            const sent = await move(id, shelfA, teamABox1, 4);
            const rid = randomUUID();
            const revSql = (requestId) => ({
                text: "select reverse_inventory_transfer($1,$2,$3) as result",
                values: [requestId, sent.transferId, "동시"],
            });
            const [ok, replay] = await race(revSql(rid), revSql(rid));
            assert.equal(ok.transfer_id, replay.result.transfer_id);
            assert.equal(replay.result.replayed, true);
            assert.equal(await qty(id, shelfA), 4);
            await as(admin);
            await assert.rejects(reverse(sent.transferId, "다른요청"), /이미 취소/);

            // 22 return vs reverse of dispatch — share item locks
            const { id: id2 } = await seedItem("반납경합", shelfA, 6);
            await as(staff);
            const d2 = await move(id2, shelfA, teamABox1, 6);
            const s = await stock(id2, teamABox1);
            const ret = {
                text: "select return_inventory_transfer($1,$2,$3::jsonb) as result",
                values: [
                    randomUUID(),
                    shelfA,
                    JSON.stringify([
                        {
                            from_stock_id: s.id,
                            item_id: id2,
                            expected_revision: s.revision,
                            from_location_id: teamABox1,
                            from_slot_code: "",
                            quantity: 2,
                            to_slot_code: "",
                        },
                    ]),
                ],
            };
            await one.query(`set request.jwt.claim.sub='${staff}'`);
            await two.query(`set request.jwt.claim.sub='${admin}'`);
            const [, rOther] = await race(ret, {
                text: "select reverse_inventory_transfer($1,$2,$3) as result",
                values: [randomUUID(), d2.transferId, "경합취소"],
            });
            assert.match(rOther.error?.message ?? "", /후속 전표/);
            assert.equal(await qty(id2, teamABox1), 4);
            assert.equal(await company(id2), 6);
            // clean: reverse remaining open slips LIFO so company stays consistent for next cases
            await as(admin);
            const open = await inspect(
                `select h.id from inventory_transfers h
                 where h.purpose<>'reversal'
                   and not exists (select 1 from inventory_transfers r where r.reversed_transfer_id=h.id)
                   and exists (select 1 from inventory_transfer_items d where d.transfer_id=h.id and d.item_id=$1)
                 order by h.confirmed_at desc, h.id desc`,
                [id2]
            );
            for (const row of open) {
                await reverse(row.id, "정리");
            }

            // 23 team transfer vs reverse dispatch
            const { id: id3 } = await seedItem("팀경합", shelfA, 5);
            await as(staff);
            const d3 = await move(id3, shelfA, teamABox1, 5);
            const st = await stock(id3, teamABox1);
            const xfer = {
                text: "select confirm_inventory_transfer($1,'team_transfer','location',$2,'location',$3,$4::jsonb) as result",
                values: [
                    randomUUID(),
                    teamABox1,
                    teamBBox,
                    JSON.stringify([
                        {
                            from_stock_id: st.id,
                            item_id: id3,
                            expected_revision: st.revision,
                            from_location_id: teamABox1,
                            from_slot_code: "",
                            to_location_id: teamBBox,
                            to_slot_code: "",
                            quantity: 2,
                        },
                    ]),
                ],
            };
            await one.query(`set request.jwt.claim.sub='${staff}'`);
            await two.query(`set request.jwt.claim.sub='${admin}'`);
            const [, competing] = await race(xfer, {
                text: "select reverse_inventory_transfer($1,$2,$3) as result",
                values: [randomUUID(), d3.transferId, "경합"],
            });
            assert.equal(await company(id3), 5);
            assert.match(competing.error?.message ?? "", /후속 전표/);
            assert.equal(await qty(id3, teamBBox), 2);
        } finally {
            await one.query("rollback").catch(() => {});
            await Promise.all(clients.map((c) => c.end()));
        }
    }
);

// —— 24 역전표 상세 후 강제 오류 롤백
test("24 rollback after reverse lines on injected fault", async () => {
    const { id } = await seedItem("롤백취소", shelfA, 3);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 3);
    await db.exec("reset role");
    await db.exec(`
        create or replace function inject_failure() returns trigger language plpgsql as $$
        begin raise exception 'injected' using errcode='P0001'; end; $$;
        create trigger inject after insert on inventory_transfer_items
        for each row when (new.reversed_line_id is not null)
        execute function inject_failure();`);
    await as(admin);
    try {
        await assert.rejects(reverse(sent.transferId, "롤백"), /injected/);
        assert.equal(await qty(id, teamABox1), 3);
        assert.equal(await qty(id, shelfA), 0);
        const cnt = Number(
            (
                await inspect(`select count(*)::text as c from inventory_transfers where reversed_transfer_id=$1`, [
                    sent.transferId,
                ])
            )[0].c
        );
        assert.equal(cnt, 0);
    } finally {
        await db.exec("reset role; drop trigger if exists inject on inventory_transfer_items; drop function if exists inject_failure()");
        await as(admin);
    }
});

// —— 25 공장·작업팀·전체 총량 + 시나리오 역순 취소
// 공장10→A10, A→B3, B→공장2, A→공구함2 4, 공구함2→공구함1 1
test("25 totals and LIFO reverse chain", async () => {
    const { id } = await seedItem("체인", shelfA, 10);
    await as(staff);
    const d = await move(id, shelfA, teamABox1, 10);
    const t = await move(id, teamABox1, teamBBox, 3);
    const r = await move(id, teamBBox, shelfA, 2);
    const m1 = await move(id, teamABox1, teamABox2, 4);
    const m2 = await move(id, teamABox2, teamABox1, 1);
    assert.equal(await qty(id, shelfA), 2);
    assert.equal(await qty(id, teamABox1), 4); // 7-4+1 after moves: start A10, -3 to B =7, -4 to box2=3, +1 from box2=4; B=1; box2=3
    assert.equal(await qty(id, teamABox2), 3);
    assert.equal(await qty(id, teamBBox), 1);
    assert.equal(await siteQty(id, "factory"), 2);
    assert.equal(await siteQty(id, "workteam"), 8);
    assert.equal(await company(id), 10);
    const [origin] = await lines(d);
    assert.equal(
        (await balance(id, teamABox1, origin.id)) +
            (await balance(id, teamABox2, origin.id)) +
            (await balance(id, teamBBox, origin.id)),
        8
    );

    await as(admin);
    await reverse(m2.transferId);
    await reverse(m1.transferId);
    await reverse(r.transferId);
    await reverse(t.transferId);
    await reverse(d.transferId);
    assert.equal(await qty(id, shelfA), 10);
    assert.equal(await company(id), 10);
    assert.equal(await siteQty(id, "workteam"), 0);
});

// —— 26 여러 원반출 혼합 FIFO 반납 및 취소
test("26 mixed origins FIFO return then reverse return", async () => {
    const { id } = await seedItem("혼합FIFO", shelfA, 10);
    await as(staff);
    const [o1] = await lines(await move(id, shelfA, teamABox1, 5));
    const [o2] = await lines(await move(id, shelfA, teamABox1, 5));
    assert.notEqual(o1.id, o2.id);
    assert.equal(await qty(id, teamABox1), 10);
    const ret = await move(id, teamABox1, shelfC, 4); // FIFO → o1
    const retLines = await lines(ret);
    assert.equal(retLines.length, 1);
    assert.equal(retLines[0].original_line_id, o1.id);
    assert.equal(await balance(id, teamABox1, o1.id), 1);
    assert.equal(await balance(id, teamABox1, o2.id), 5);
    await as(admin);
    await reverse(ret.transferId, "FIFO 반납 취소");
    assert.equal(await balance(id, teamABox1, o1.id), 5);
    assert.equal(await balance(id, teamABox1, o2.id), 5);
    assert.equal(await qty(id, teamABox1), 10);
    assert.equal(await qty(id, shelfC), 0);
});

// —— 27 0수량 재고와 동일 슬롯 복원
test("27 reverse onto existing zero-qty destination bin", async () => {
    const { id } = await seedItem("제로칸", shelfA, 2);
    await db.exec("reset role");
    await db.query(
        `insert into inventory_stocks(item_id,location_id,slot_code,quantity) values($1,$2,'',0)
         on conflict do nothing`,
        [id, shelfB]
    );
    // unique may already allow 0 row — if insert fails due to conflict with nothing, ensure 0 row exists
    const zero = await rows(
        `select id,quantity from inventory_stocks where item_id=$1 and location_id=$2 and slot_code=''`,
        [id, shelfB]
    );
    if (zero.length === 0) {
        await db.query(`insert into inventory_stocks(item_id,location_id,slot_code,quantity) values($1,$2,'',0)`, [
            id,
            shelfB,
        ]);
    } else if (Number(zero[0].quantity) !== 0) {
        // move all away first then leave 0 — skip if cannot
    }
    await as(staff);
    const sent = await move(id, shelfA, shelfB, 2);
    assert.equal(await qty(id, shelfB), 2);
    await as(admin);
    await reverse(sent.transferId);
    assert.equal(await qty(id, shelfA), 2);
    assert.equal(await company(id), 2);
});

// —— 28 권한 전환 후 전체 RPC
test("28 cutover then confirm/return/reverse still work", async () => {
    await db.exec("reset role");
    await db.exec(`set rtb.inventory_cutover_verified = 'yes'`);
    await db.exec(readFileSync("supabase/phase2-3/post_cutover_permissions.sql", "utf8"));
    await as(author);
    const { id } = await seedItem("컷오버후", shelfA, 4);
    await as(staff);
    const sent = await move(id, shelfA, teamABox1, 4);
    const ret = await move(id, teamABox1, shelfA, 1);
    assert.equal((await lines(ret))[0].purpose, "return");
    await as(admin);
    await reverse(ret.transferId);
    await reverse(sent.transferId);
    assert.equal(await qty(id, shelfA), 4);
    await as(staff);
    await assert.rejects(
        db.query(`insert into inventory_stocks(item_id,location_id,quantity) values($1,$2,1)`, [id, shelfB]),
        { code: "42501" }
    );
});

test("final: partial return merged into existing factory stock cannot be reversed after consumption", async () => {
    const { id } = await seedItem("반납 후 재출고", shelfA, 10);
    await move(id, shelfA, teamABox1, 4);
    const ret = await move(id, teamABox1, shelfA, 2);
    const next = await move(id, shelfA, shelfB, 1);
    await as(admin);
    await assert.rejects(reverse(ret.transferId), /후속 전표/);
    await reverse(next.transferId);
    await reverse(ret.transferId);
    assert.equal(await qty(id, teamABox1), 4);
    assert.equal(await company(id), 10);
});

test("final: deleting a zero bin location preserves an existing unlocated bin", async () => {
    const loc = randomUUID();
    const { id } = await seedItem("빈칸 삭제", null, 3);
    await db.exec("reset role");
    await db.query("insert into inventory_locations(id,name,site) values ($1,'빈칸','factory')", [loc]);
    await db.query("insert into inventory_stocks(item_id,location_id,quantity) values ($1,$2,0)", [id, loc]);
    await as(admin);
    await api.deleteInventoryLocation(loc);
    assert.equal(await qty(id, null), 3);
    assert.equal((await detail(id)).stocks.length, 1);
});

test("final: all seven RLS tables, immutable ledger, legacy writes off, info patch still works", async () => {
    const { id, revision } = await seedItem("호환성", shelfA, 3);
    assert.equal(Number(await scalar(`select count(*) from pg_class where relnamespace='public'::regnamespace
        and relrowsecurity and relname in ('inventory_categories','inventory_locations','inventory_items',
        'inventory_stocks','inventory_item_photos','inventory_transfers','inventory_transfer_items')`)), 7);
    for (const role of ["anon","authenticated"]) {
        assert.equal(await scalar(`select has_function_privilege($1::name,
            'public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)','EXECUTE')
            or has_any_column_privilege($1::name,'inventory_stocks','INSERT,UPDATE')
            or has_table_privilege($1::name,'inventory_stocks','DELETE,TRUNCATE')
            or has_table_privilege($1::name,'inventory_transfers','INSERT,UPDATE,DELETE')
            or has_table_privilege($1::name,'inventory_transfer_items','INSERT,UPDATE,DELETE')`, [role]), false);
    }
    await api.updateInventoryItemInfo(id, revision, {note:"최종 회귀"});
    assert.equal((await detail(id)).note, "최종 회귀");
    assert.equal(await company(id), 3);
});

test("final: return replay, hash conflict, company total and no dangling headers", async () => {
    const { id } = await seedItem("반납 멱등", shelfA, 5);
    await move(id, shelfA, teamABox1, 4);
    const source = await stock(id, teamABox1);
    const input = {
        requestId: randomUUID(), toLocationId: shelfA,
        lines: [{ fromStockId:source.id, expectedRevision:source.revision, quantity:2 }],
    };
    const first = await api.returnInventoryTransfer(input);
    const replay = await api.returnInventoryTransfer(input);
    assert.equal(replay.transferId, first.transferId);
    assert.equal(replay.replayed, true);
    for (const patch of [{quantity:1}, {toSlotCode:"other"}, {expectedRevision:99}]) {
        await assert.rejects(api.returnInventoryTransfer({
            ...input, lines:[{...input.lines[0], ...patch}],
        }), { code:"23505" });
    }
    assert.equal(await company(id), 5);
    assert.equal(await qty(id, teamABox1), 2);
    assert.deepEqual(await inspect(`select id from inventory_transfers h where
        octet_length(request_hash) <> 32 or line_count <>
        (select count(*) from inventory_transfer_items d where d.transfer_id=h.id)`), []);
});

test("final: missing transfer number after commit is not a success; exact replay restores it", async () => {
    const { id, stocks } = await seedItem("불완전 응답", shelfA, 4);
    const input = {
        requestId:randomUUID(), itemId:id, source:stocks[0], itemSite:"factory",
        targetLocationId:shelfB, targetSite:"factory", quantity:1, locations:locations(),
    };
    const original = client.rpc;
    try {
        client.rpc = async (...args) => {
            const reply = await original(...args);
            if (reply.data) delete reply.data.transfer_no;
            return reply;
        };
        await assert.rejects(api.confirmInventoryStockLocationMove(input), /불완전/);
    } finally {
        client.rpc = original;
    }
    const restored = await api.confirmInventoryStockLocationMove(input);
    assert.equal(restored.replayed, true);
    assert.match(restored.transferNo, /^TR-/);
    assert.equal(await qty(id,shelfB), 1);
});

if (process.env.RTB_FINAL_BROWSER === "1") {
    test("final: browser exit during PostgreSQL lock + lost response after commit", {timeout:90000}, async () => {
        assert.ok(cluster, "native PostgreSQL required");
        await require("./inventory-final-browser.cjs")({
            cluster, api, seedItem, shelfA, shelfB, teamA, qty, company, inspect,
        });
    });
}
