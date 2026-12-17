// npm exec --yes --package=@electric-sql/pglite@0.3.14 -- node --test tests/inventory-phase2-2.test.cjs
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
// npm exec --yes --package=embedded-postgres@17.12.0-beta.19 -- node --test tests/inventory-phase2-2.test.cjs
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
    // Never accept an existing database URL. Bind a fresh local cluster only.
    const { default: EmbeddedPostgres } = await import(pathToFileURL(native).href);
    const port = await new Promise((ok, fail) => {
        const server = require("node:net").createServer().once("error", fail);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close(() => ok(port));
        });
    });
    cluster = new EmbeddedPostgres({
        databaseDir: mkdtempSync(join(tmpdir(), "rtb-test-")),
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
                                // pg returns bigint as text; PostgREST JSON uses numbers.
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
        "20261029014500_inventory_items_form_metadata",
        "20261203090000_inventory_site_scope",
        "20261209020000_inventory_site_ulsan_to_workteam",
        "20261217113942_inventory_transfers_phase1",
    ]) {
        await db.exec(migration(f));
    }
    await db.exec(readFileSync("supabase/phase2-1/inventory_item_writes.sql", "utf8"));
    await db.exec(readFileSync("supabase/phase2-2/inventory_transfer_rpc.sql", "utf8"));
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
    const d = await api.fetchInventoryItemDetail(id, { categories: [] });
    return d;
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
        `select d.*,h.transfer_type,h.purpose from inventory_transfer_items d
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
function line(id, s, to, quantity, slot = "", origin) {
    return {
        itemId: id,
        fromStockId: s.id,
        expectedRevision: s.revision,
        fromLocationId: s.locationId,
        fromSlotCode: s.slotCode,
        toLocationId: to,
        toSlotCode: slot,
        quantity,
        originalLineId: origin,
    };
}
function batch(type, to, lines, requestId = randomUUID()) {
    return api.confirmInventoryTransfer({
        requestId,
        transferType: type,
        fromScope: "site",
        toScope: "location",
        toLocationId: to,
        lines,
    });
}

test("01,13,14 multi-shelf dispatch", async () => {
    const a = await seedItem("토크렌치", shelfA, 3);
    const b = await seedItem("스패너17", shelfB, 9);
    const c = await seedItem("스패너24", shelfC, 13);
    await as(staff);
    const result = await api.confirmInventoryTransfer({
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
                quantity: 1,
            },
            {
                fromStockId: b.stocks[0].id,
                itemId: b.id,
                expectedRevision: b.stocks[0].revision,
                fromLocationId: shelfB,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 2,
            },
            {
                fromStockId: c.stocks[0].id,
                itemId: c.id,
                expectedRevision: c.stocks[0].revision,
                fromLocationId: shelfC,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 1,
            },
        ],
    });
    assert.equal(result.lineCount, 3);
    assert.equal(result.replayed, false);
    assert.match(result.transferNo, /^TR-\d{8}-\d+$/);
    assert.equal(Number(await scalar("select sum(quantity) from inventory_stocks where item_id=$1", [a.id])), 3);
    assert.equal(
        Number(
            await scalar("select quantity from inventory_stocks where item_id=$1 and location_id=$2", [
                a.id,
                shelfA,
            ])
        ),
        2
    );
    assert.equal(
        Number(
            await scalar("select quantity from inventory_stocks where item_id=$1 and location_id=$2", [
                a.id,
                teamABox1,
            ])
        ),
        1
    );
    for (const [item, shelf, left, sent] of [
        [a, shelfA, 2, 1],
        [b, shelfB, 7, 2],
        [c, shelfC, 12, 1],
    ]) {
        assert.equal(await qty(item.id, shelf), left);
        assert.equal(await qty(item.id, teamABox1), sent);
        assert.equal((await detail(item.id)).totalQuantity, left + sent);
    }
    assert.equal((await lines(result)).length, 3);
});

test("05,07,09-12 factory relocation and merge", async () => {
    const item = await seedItem("렌치", shelfA, 5);
    await as(staff);
    await api.confirmInventoryStockLocationMove({
        itemId: item.id,
        source: item.stocks[0],
        targetLocationId: shelfB,
        targetSite: "factory",
        quantity: 2,
        locations: locations(),
    });
    let d = await api.fetchInventoryItemDetail(item.id, { categories: [] });
    assert.equal(d.stocks.find((s) => s.locationId === shelfA).quantity, 3);
    assert.equal(d.stocks.find((s) => s.locationId === shelfB).quantity, 2);
    const src = d.stocks.find((s) => s.locationId === shelfB);
    await assert.rejects(
        () =>
            api.confirmInventoryStockLocationMove({
                itemId: item.id,
                source: src,
                targetLocationId: shelfB,
                targetSite: "factory",
                quantity: 1,
                locations: locations(),
            }),
        /같은 위치/
    );
    await api.confirmInventoryStockLocationMove({
        itemId: item.id,
        source: d.stocks.find((s) => s.locationId === shelfA),
        targetLocationId: shelfB,
        targetSite: "factory",
        quantity: 3,
        locations: locations(),
    });
    d = await api.fetchInventoryItemDetail(item.id, { categories: [] });
    assert.equal(d.stocks.find((s) => s.locationId === shelfB).quantity, 5);
    assert.equal(d.stocks.length, 1);
});

test("20,21 replay and conflict", async () => {
    const item = await seedItem("미지정툴", null, 4);
    await as(staff);
    const stock = item.stocks[0];
    const requestId = randomUUID();
    const payload = {
        requestId,
        transferType: "dispatch",
        fromScope: "unlocated",
        toScope: "location",
        toLocationId: teamABox1,
        lines: [
            {
                fromStockId: stock.id,
                itemId: item.id,
                expectedRevision: stock.revision,
                fromLocationId: null,
                fromSlotCode: "",
                toLocationId: teamABox1,
                toSlotCode: "",
                quantity: 2,
            },
        ],
    };
    const first = await api.confirmInventoryTransfer(payload);
    const second = await api.confirmInventoryTransfer(payload);
    assert.equal(second.replayed, true);
    assert.equal(second.transferId, first.transferId);
    assert.equal(await qty(item.id, teamABox1), 2);
    await as(admin);
    await assert.rejects(api.confirmInventoryTransfer(payload), /중복 요청/);
    await as(staff);
    assert.equal(
        Number(await scalar("select sum(quantity) from inventory_stocks where item_id=$1", [item.id])),
        4
    );
    await assert.rejects(
        () =>
            api.confirmInventoryTransfer({
                ...payload,
                memo: "different",
            }),
        /중복 요청/
    );
    const fresh = await api.fetchInventoryItemDetail(item.id, { categories: [] });
    const left = fresh.stocks.find((s) => !s.locationId);
    await assert.rejects(
        () =>
            api.confirmInventoryTransfer({
                requestId: randomUUID(),
                transferType: "dispatch",
                fromScope: "unlocated",
                toScope: "location",
                toLocationId: teamABox1,
                lines: [
                    {
                        fromStockId: left.id,
                        itemId: item.id,
                        expectedRevision: left.revision,
                        fromLocationId: null,
                        fromSlotCode: "",
                        toLocationId: teamABox1,
                        toSlotCode: "",
                        quantity: 99,
                    },
                ],
            }),
        /부족/
    );
    await assert.rejects(
        () =>
            api.confirmInventoryTransfer({
                requestId: randomUUID(),
                transferType: "dispatch",
                fromScope: "unlocated",
                toScope: "location",
                toLocationId: teamABox1,
                lines: [
                    {
                        fromStockId: left.id,
                        itemId: item.id,
                        expectedRevision: left.revision,
                        fromLocationId: null,
                        fromSlotCode: "",
                        toLocationId: teamABox1,
                        toSlotCode: "",
                        quantity: 0,
                    },
                ],
            }),
        /수량/
    );
});

test("22,25 stale revision and inbound bypass", async () => {
    const item = await seedItem("추적툴", shelfA, 5);
    await as(staff);
    await api.confirmInventoryStockLocationMove({
        itemId: item.id,
        source: item.stocks[0],
        targetLocationId: teamABox1,
        targetSite: "workteam",
        quantity: 5,
        locations: locations(),
    });
    let d = await api.fetchInventoryItemDetail(item.id, { categories: [] });
    const atBox = d.stocks.find((s) => s.locationId === teamABox1);
    await assert.rejects(
        () =>
            api.confirmInventoryTransfer({
                requestId: randomUUID(),
                transferType: "inbound",
                fromScope: "location",
                fromLocationId: teamABox1,
                toScope: "location",
                toLocationId: shelfA,
                lines: [
                    {
                        fromStockId: atBox.id,
                        itemId: item.id,
                        expectedRevision: atBox.revision,
                        fromLocationId: teamABox1,
                        fromSlotCode: "",
                        toLocationId: shelfA,
                        toSlotCode: "",
                        quantity: 1,
                    },
                ],
            }),
        /반납 전표/
    );
    const moved = await api.confirmInventoryStockLocationMove({
        itemId: item.id,
        source: atBox,
        targetLocationId: teamBBox,
        targetSite: "workteam",
        quantity: 2,
        locations: locations(),
    });
    assert.ok((await lines(moved))[0].original_line_id);
    d = await api.fetchInventoryItemDetail(item.id, { categories: [] });
    await assert.rejects(
        () =>
            api.confirmInventoryStockLocationMove({
                itemId: item.id,
                source: { ...d.stocks.find((s) => s.locationId === teamABox1), revision: -1 },
                targetLocationId: teamABox2,
                targetSite: "workteam",
                quantity: 1,
                locations: locations(),
            }),
        /재고가 변경|다시 열어/
    );
});

test("02,19 explicit return and EA decimal", async () => {
    const item = await seedItem("반납툴", shelfA, 3);
    await as(staff);
    await api.confirmInventoryStockLocationMove({
        itemId: item.id,
        source: item.stocks[0],
        targetLocationId: teamABox1,
        targetSite: "workteam",
        quantity: 3,
        locations: locations(),
    });
    await db.exec("reset role");
    const origin = (
        await rows(
            `select d.id from inventory_transfer_items d
             join inventory_transfers h on h.id=d.transfer_id
             where d.item_id=$1 and h.transfer_type='dispatch'`,
            [item.id]
        )
    )[0].id;
    await as(staff);
    const d = await api.fetchInventoryItemDetail(item.id, { categories: [] });
    const stock = d.stocks.find((s) => s.locationId === teamABox1);
    await assert.rejects(
        () =>
            api.returnInventoryTransfer({
                requestId: randomUUID(),
                toLocationId: shelfA,
                lines: [
                    {
                        originalLineId: origin,
                        fromStockId: stock.id,
                        expectedRevision: stock.revision,
                        quantity: 1.5,
                    },
                ],
            }),
        /정수/
    );
    const requestId = randomUUID();
    const ret = await api.returnInventoryTransfer({
        requestId,
        toLocationId: shelfA,
        lines: [
            {
                originalLineId: origin,
                fromStockId: stock.id,
                expectedRevision: stock.revision,
                quantity: 2,
            },
        ],
    });
    assert.equal(ret.lineCount, 1);
    const replay = await api.returnInventoryTransfer({
        requestId,
        toLocationId: shelfA,
        lines: [{ originalLineId: origin, fromStockId: stock.id, expectedRevision: stock.revision, quantity: 2 }],
    });
    assert.equal(replay.replayed, true);
    assert.equal(replay.transferId, ret.transferId);
    assert.equal((await lines(ret))[0].purpose, "return");
    assert.equal(
        Number(
            await scalar("select quantity from inventory_stocks where item_id=$1 and location_id=$2", [
                item.id,
                shelfA,
            ])
        ),
        2
    );
    assert.equal(
        Number(
            await scalar("select quantity from inventory_stocks where item_id=$1 and location_id=$2", [
                item.id,
                teamABox1,
            ])
        ),
        1
    );
});

test("03,04,06,26 bin ledger, slot, re-entry and repeated returns", async () => {
    const { id } = await seedItem("분산 추적", shelfA, 10);
    const origin = (await lines(await move(id, shelfA, teamABox1, 10)))[0].id;
    const check = async (a, b, c, slot = 0) => {
        for (const [loc, key, n] of [
            [teamABox1, "", a],
            [teamBBox, "", b],
            [teamABox2, "", c],
            [teamABox1, "S", slot],
        ]) {
            assert.equal(await qty(id, loc, key), n);
            assert.equal(await balance(id, loc, origin, key), n);
        }
        assert.equal((await detail(id)).totalQuantity, 10);
    };
    const [sent] = await lines(await move(id, teamABox1, teamBBox, 3));
    assert.equal(sent.original_line_id, origin);
    assert.equal(sent.transfer_type, "team_transfer");
    assert.equal(sent.from_team_id, teamA);
    assert.equal(sent.to_team_id, teamB);
    await check(7, 3, 0);
    const [ret] = await lines(await move(id, teamBBox, shelfA, 2));
    assert.equal(ret.purpose, "return");
    assert.equal(ret.original_line_id, origin);
    await check(7, 1, 0);
    assert.equal(await qty(id, shelfA), 2);
    const [internal] = await lines(await move(id, teamABox1, teamABox2, 4));
    assert.equal(internal.transfer_type, "team_relocation");
    assert.equal(internal.original_line_id, origin);
    await check(3, 1, 4);
    await move(id, teamABox2, teamABox1, 2);
    await check(5, 1, 2);
    const src = await stock(id, teamABox1);
    await batch("team_relocation", teamABox1, [line(id, src, teamABox1, 2, " S ")]);
    await check(3, 1, 2, 2);
    await move(id, teamABox1, teamABox1, 2, "S");
    await move(id, teamBBox, teamABox1, 1);
    await check(6, 0, 2);
    await move(id, teamABox2, shelfA, 1);
    await move(id, teamABox2, shelfA, 1);
    await check(6, 0, 0);
    assert.equal(await qty(id, shelfA), 4);
});

test("08 unlocated via popover API and retry", async () => {
    const item = await seedItem("미지정 화면", null, 4);
    const source = item.stocks[0];
    assert.equal(source.locationSite, null);
    const input = {
        itemId: item.id,
        itemSite: item.site,
        source,
        requestId: randomUUID(),
        targetLocationId: teamABox1,
        targetSite: "workteam",
        quantity: 3,
        locations: locations(),
    };
    const first = await api.confirmInventoryStockLocationMove(input);
    const second = await api.confirmInventoryStockLocationMove(input);
    assert.equal(second.transferId, first.transferId);
    assert.equal(second.replayed, true);
    assert.equal(await qty(item.id, null), 1);
    assert.equal(await qty(item.id, teamABox1), 3);
    await move(item.id, teamABox1, null, 3);
    assert.equal(await qty(item.id, null), 4);
});

test("15,16,17 aggregate, insufficient batch and fault after slip", async () => {
    const a = await seedItem("일괄1", shelfA, 5);
    const b = await seedItem("일괄2", shelfB, 4);
    const before = await inspect("select * from inventory_stocks where item_id in ($1,$2) order by id", [
        a.id,
        b.id,
    ]);
    const l = line(a.id, a.stocks[0], teamABox1, 3);
    const m = line(b.id, b.stocks[0], teamABox1, 2);
    const unchanged = async () => {
        assert.deepEqual(
            await inspect("select * from inventory_stocks where item_id in ($1,$2) order by id", [a.id, b.id]),
            before
        );
        assert.equal(
            (await inspect("select id from inventory_transfer_items where item_id in ($1,$2)", [a.id, b.id]))
                .length,
            0
        );
    };
    await assert.rejects(batch("dispatch", teamABox1, [l, l]), /부족/);
    await unchanged();
    await assert.rejects(batch("dispatch", teamABox1, [l, { ...m, quantity: 5 }]), /부족/);
    await unchanged();
    const requestId = randomUUID();
    await db.exec(`reset role;
        create function inject_failure() returns trigger language plpgsql as $$
        begin
            if (select count(*) from public.inventory_transfer_items d join public.inventory_transfers h on h.id=d.transfer_id
                where h.request_id='${requestId}')=2 and
                (select count(*) from public.inventory_stocks where location_id='${teamABox1}' and item_id in ('${a.id}','${b.id}'))=2
            then raise exception '주입: 두번째 목적지 기록'; end if;
            return new;
        end $$;
        create trigger inject after insert on inventory_stocks for each row execute function inject_failure();`);
    await as(staff);
    try {
        await assert.rejects(batch("dispatch", teamABox1, [l, m], requestId), /주입: 두번째/);
        await unchanged();
        assert.deepEqual(await inspect("select id from inventory_transfers where request_id=$1", [requestId]), []);
    } finally {
        await db.exec("reset role; drop trigger inject on inventory_stocks; drop function inject_failure()");
        await as(staff);
    }
});

test("18 finite quantities and exact decimal", async () => {
    const item = await seedItem("소수", shelfA, 2, "m");
    const run = (q) => batch("relocation", shelfB, [line(item.id, item.stocks[0], shelfB, q)]);
    for (const q of [-1, 0, "NaN", "Infinity", "-Infinity", null]) await assert.rejects(run(q), /수량/);
    assert.equal(await qty(item.id, shelfA), 2);
    await run("0.1234567890123456789");
    assert.equal(
        await scalar("select quantity::text from inventory_stocks where item_id=$1 and location_id=$2", [
            item.id,
            shelfB,
        ]),
        "0.1234567890123456789"
    );
});

test("23 scoped query before status, search and counts", async () => {
    const id = await api.createInventoryItem({
        name: "분산렌치",
        site: "factory",
        minQuantity: 3,
        stocks: [
            { locationId: shelfA, quantity: 10, slotCode: "" },
            { locationId: null, quantity: 0, slotCode: "" },
            { site: "workteam", locationId: teamBBox, quantity: 0, slotCode: "" },
        ],
    });
    const list = async (filters) =>
        (await api.fetchInventoryItems(filters, { categories: [], locations: locations() })).filter(
            (x) => x.id === id
        );
    assert.deepEqual(await list({ site: "workteam" }), []);
    await move(id, shelfA, teamABox1, 3);
    await move(id, teamABox1, teamBBox, 1);
    for (const [filters, expected, count] of [
        [{}, 10, 3],
        [{ site: "factory" }, 7, 1],
        [{ site: "workteam", status: "low" }, 3, 2],
        [{ locationId: teamA }, 2, 1],
        [{ site: "workteam", locationId: teamB }, 1, 1],
    ]) {
        const found = await list(filters);
        assert.equal(found.length, 1);
        assert.equal(found[0].totalQuantity, expected);
        assert.equal(found[0].stocks.length, count);
        assert.equal(found[0].hasUnlocated, false);
        assert.equal(found[0].site, "factory");
        assert.equal(
            api.expandInventoryItemsByStock(found).reduce((n, s) => n + s.quantity, 0),
            expected
        );
    }
    assert.deepEqual(await list({ site: "factory", search: "공구함1" }), []);
    assert.equal((await list({ site: "workteam", search: "ㅂㅅㄹㅊ" })).length, 1);
    assert.equal((await detail(id)).hasUnlocated, false);
    await move(id, shelfA, teamABox1, 7);
    assert.deepEqual(await list({ site: "factory" }), []);
});

test("24 FIFO split, reservations, explicit origin and over-return", async () => {
    const { id } = await seedItem("혼합", shelfA, 10);
    const first = (await lines(await move(id, shelfA, teamABox1, 3)))[0].id;
    const second = (await lines(await move(id, shelfA, teamABox1, 7)))[0].id;
    const s = await stock(id, teamABox1);
    const take = (n, origin) => line(id, s, teamBBox, n, "", origin);
    const ret = (lines) => api.returnInventoryTransfer({ requestId: randomUUID(), toLocationId: shelfA, lines });
    await assert.rejects(batch("team_transfer", teamBBox, [take(2, first), take(2, first)]), /원반출 잔량/);
    await assert.rejects(ret([take(2, first), take(2, first)]), /원반출 잔량/);
    assert.equal(await balance(id, teamABox1, first), 3);
    const split = await lines(await batch("team_transfer", teamBBox, [take(2), take(2)]));
    assert.deepEqual(
        split.map((x) => [x.original_line_id, Number(x.quantity)]),
        [
            [first, 2],
            [first, 1],
            [second, 1],
        ]
    );
    const inB = await stock(id, teamBBox);
    await assert.rejects(ret([line(id, inB, shelfA, 2, "", second)]), /원반출 잔량/);
    await assert.rejects(
        batch("team_transfer", teamABox1, [line(id, inB, teamABox1, 2, "", second)]),
        /원반출 잔량/
    );
    const returned = await lines(await move(id, teamBBox, shelfA, 4));
    assert.deepEqual(
        returned.map((x) => [x.purpose, x.original_line_id, Number(x.quantity)]),
        [
            ["return", first, 3],
            ["return", second, 1],
        ]
    );
    assert.equal(await balance(id, teamBBox, second), 0);
    assert.equal(await balance(id, teamABox1, second), 6);
    assert.equal(await qty(id, shelfA), 4);
});

test("FIFO tie uses origin UUID; explicit reservations take priority", async () => {
    const { id, stocks } = await seedItem("동일시각", shelfA, 8);
    const draw = line(id, stocks[0], teamABox1, 4);
    const dispatch = await batch("dispatch", teamABox1, [draw, draw]);
    const [first, second] = (await lines(dispatch)).map((x) => x.id).sort();
    const s = await stock(id, teamABox1);
    const result = await batch("team_transfer", teamBBox, [
        line(id, s, teamBBox, 4),
        line(id, s, teamBBox, 3, "X", first),
    ]);
    const allocated = await lines(result);
    assert.deepEqual(
        allocated.map((x) => [x.to_slot_code, x.original_line_id, Number(x.quantity)]),
        [
            ["X", first, 3],
            ["", first, 1],
            ["", second, 3],
        ]
    );
    assert.equal(await balance(id, teamABox1, second), 1);
    assert.equal(await balance(id, teamBBox, first, "X"), 3);
});

test("return rejects changed total after mutation", async () => {
    const { id } = await seedItem("반납 총량", shelfA, 5);
    const [origin] = await lines(await move(id, shelfA, teamABox1, 3));
    await db.exec(`reset role;
        create function corrupt_return() returns trigger language plpgsql as $$
        begin new.quantity := new.quantity+1; return new; end $$;
        create trigger corrupt before update on inventory_stocks for each row
            when (new.item_id='${id}' and new.location_id='${shelfA}') execute function corrupt_return();`);
    await as(staff);
    try {
        await assert.rejects(move(id, teamABox1, shelfA, 2), /회사 전체 재고/);
        assert.equal(await qty(id, shelfA), 2);
        assert.equal(await qty(id, teamABox1), 3);
        assert.equal(await balance(id, teamABox1, origin.id), 3);
        assert.deepEqual(
            await inspect("select id from inventory_transfer_items where original_line_id=$1", [origin.id]),
            []
        );
    } finally {
        await db.exec("reset role; drop trigger corrupt on inventory_stocks; drop function corrupt_return()");
        await as(staff);
    }
});

test("mixed direct and tracked stock cannot bypass return", async () => {
    const id = await api.createInventoryItem({
        name: "직접등록 혼합",
        site: "factory",
        stocks: [
            { locationId: shelfA, quantity: 3, slotCode: "" },
            { locationId: teamABox1, site: "workteam", quantity: 5, slotCode: "" },
        ],
    });
    const [origin] = await lines(await move(id, shelfA, teamABox1, 3));
    await assert.rejects(move(id, teamABox1, shelfA, 4), /원반출 잔량/);
    assert.equal(await qty(id, teamABox1), 8);
    const [tracked] = await lines(await move(id, teamABox1, shelfA, 3));
    assert.equal(tracked.original_line_id, origin.id);
    const [direct] = await lines(await move(id, teamABox1, shelfA, 5));
    assert.equal(direct.purpose, "move");
    assert.equal(direct.original_line_id, null);
    assert.equal(await qty(id, shelfA), 8);
});

const cutover = readFileSync("supabase/phase2-2/post_cutover_permissions.sql", "utf8");
async function applyCutover() {
    await db.exec("reset role");
    await db.exec("select set_config('rtb.inventory_cutover_verified','yes',false)");
    await db.exec(cutover);
    await as(author);
}

test("cutover rejects missing approval and missing RPC grant", async () => {
    await db.exec("reset role");
    await assert.rejects(db.exec(cutover), /검증 플래그/);
    await db.exec("rollback");
    await db.exec("select set_config('rtb.inventory_cutover_verified','yes',false)");
    await db.exec(
        "revoke execute on function public.inventory_update_item_info(uuid,bigint,jsonb) from authenticated"
    );
    await assert.rejects(db.exec(cutover), /실행 권한 검증/);
    await db.exec("rollback");
    await db.exec(
        "grant execute on function public.inventory_update_item_info(uuid,bigint,jsonb) to authenticated"
    );
    await as(author);
    assert.equal(await scalar("select has_table_privilege(current_user,'inventory_stocks','UPDATE')"), true);
});

test("28-30 stale info, blocked edit, cutover registration", async () => {
    const item = await seedItem("보존툴", shelfA, 10);
    await as(staff);
    await api.confirmInventoryStockLocationMove({
        itemId: item.id,
        source: item.stocks[0],
        targetLocationId: teamABox1,
        targetSite: "workteam",
        quantity: 3,
        locations: locations(),
    });
    const stale = item;
    await as(author);
    const before = await rows("select * from inventory_stocks where item_id=$1 order by id", [item.id]);
    await api.updateInventoryItemInfo(item.id, stale.revision, { note: "ok" });
    assert.equal((await detail(item.id)).note, "ok");
    assert.equal(await qty(item.id, shelfA), 7);
    assert.equal(await qty(item.id, teamABox1), 3);
    assert.equal((await detail(item.id)).totalQuantity, 10);
    assert.deepEqual(await rows("select * from inventory_stocks where item_id=$1 order by id", [item.id]), before);
    await assert.rejects(
        () =>
            api.editInventoryStocks(item.id, [
                {
                    op: "move",
                    ...api.inventoryStockRef(stale.stocks[0]),
                    site: "workteam",
                    location_id: teamABox2,
                    slot_code: "",
                    quantity: 1,
                },
            ]),
        /이동전표/
    );
    await applyCutover();
    const created = await api.createInventoryItem({
        name: "컷오버등록",
        site: "factory",
        locationId: shelfA,
        quantity: 1,
    });
    assert.ok(created);
    const createdDetail = await api.fetchInventoryItemDetail(created, { categories: [] });
    assert.equal(createdDetail.totalQuantity, 1);
    await assert.rejects(
        () =>
            api.editInventoryStocks(created, [
                {
                    op: "set",
                    id: createdDetail.stocks[0].id,
                    revision: createdDetail.stocks[0].revision,
                    site: "factory",
                    location_id: shelfA,
                    slot_code: "",
                    quantity: 2,
                },
            ]),
        /권한|실행|function/i
    );
});

test("27,33 cutover direct DML denied, lifecycle and photos", async () => {
    await applyCutover();
    assert.equal(await scalar("select has_table_privilege(current_user,'inventory_stocks','UPDATE')"), false);
    const photo = new File(["test"], "tool.jpg", { type: "image/jpeg" });
    const id = await api.createInventoryItem({
        name: "컷오버 반출",
        site: "factory",
        locationId: null,
        quantity: 4,
        photos: [photo],
    });
    const before = await detail(id);
    assert.equal(before.totalQuantity, 4);
    assert.equal(before.photos.length, 1);
    assert.ok(files.has(before.photos[0].storagePath));
    for (const sql of [
        "update inventory_stocks set quantity=100 where item_id=$1",
        "insert into inventory_stocks(item_id,slot_code) values($1,'X')",
        "delete from inventory_stocks where item_id=$1",
    ])
        await assert.rejects(db.query(sql, [id]), { code: "42501" });
    await as(staff);
    const [dispatch] = await lines(await move(id, null, teamABox1, 4));
    assert.equal(dispatch.transfer_type, "dispatch");
    assert.equal(await qty(id, teamABox1), 4);
    const [ret] = await lines(await move(id, teamABox1, shelfA, 2));
    assert.equal(ret.purpose, "return");
    assert.equal(ret.original_line_id, dispatch.id);
    assert.equal(await qty(id, shelfA), 2);
    assert.equal(await qty(id, teamABox1), 2);
    await as(author);
    await api.saveInventoryItemEdits(before, { note: "수정", remove_photos: [before.photos[0].id] }, [], [photo]);
    const updated = await detail(id);
    assert.equal(updated.note, "수정");
    assert.equal(updated.photos.length, 1);
    assert.ok(files.has(updated.photos[0].storagePath));
    assert.ok(!files.has(before.photos[0].storagePath));
    assert.equal(updated.totalQuantity, 4);
    await assert.rejects(api.deleteInventoryItem(id, updated.revision), /재고/);
    await assert.rejects(api.deleteInventoryLocation(teamA), /재고/);
    const empty = await seedItem("삭제", null, 0);
    await api.deleteInventoryItem(empty.id, empty.revision);
    assert.deepEqual(await rows("select id from inventory_items where id=$1", [empty.id]), []);
    const vacant = randomUUID();
    await db.query("insert into inventory_locations(id,name,site) values($1,'빈 선반','factory')", [vacant]);
    await api.deleteInventoryLocation(vacant);
    assert.deepEqual(await rows("select id from inventory_locations where id=$1", [vacant]), []);
    await db.exec("set request.jwt.claim.sub = ''");
    await assert.rejects(api.createInventoryItem({ name: "미인증", site: "factory", quantity: 1 }), /권한/);
    await assert.rejects(move(id, shelfA, teamABox1, 1), /권한/);
    const outsider = randomUUID();
    await db.exec(`reset role; insert into auth.users values('${outsider}');
        insert into profiles values('${outsider}','visitor','Visitor')`);
    await as(outsider);
    await assert.rejects(api.createInventoryItem({ name: "외부", site: "factory", quantity: 1 }), /권한/);
    await assert.rejects(move(id, shelfA, teamABox1, 1), /권한/);
    await as(admin);
    assert.equal((await lines(await move(id, shelfA, teamABox1, 1)))[0].transfer_type, "dispatch");
});

test("31 immutable history, incomplete commit, constraints and reversal exclusion", async () => {
    const { id } = await seedItem("역전표", shelfA, 5);
    const origin = (await lines(await move(id, shelfA, teamABox1, 5)))[0].id;
    const forward = await move(id, teamABox1, teamBBox, 2);
    const from = await stock(id, teamBBox);
    assert.equal(await balance(id, teamBBox, origin), 2);
    await db.exec("reset role");
    try {
        await assert.rejects(
            db.query("update inventory_transfers set memo='bad' where id=$1", [forward.transferId]),
            { code: "55000" }
        );
        await assert.rejects(
            db.query("delete from inventory_transfer_items where transfer_id=$1", [forward.transferId]),
            { code: "55000" }
        );
        await assert.rejects(db.query("update inventory_stocks set quantity='NaN' where item_id=$1", [id]), {
            code: "23514",
        });
        await assert.rejects(db.query("update inventory_stocks set slot_code=' X' where item_id=$1", [id]), {
            code: "23514",
        });
        await assert.rejects(db.query("insert into inventory_stocks(item_id) values ($1),($1)", [id]), {
            code: "23505",
        });
        const header = `insert into inventory_transfers(request_id,request_hash,transfer_type,purpose,from_site,to_site,
            from_scope,to_scope,from_location_id,to_location_id,from_label,to_label,line_count,created_by,created_by_name,reversed_transfer_id)
            select gen_random_uuid(),request_hash,'team_transfer','reversal',to_site,from_site,to_scope,from_scope,
                to_location_id,from_location_id,to_label,from_label,line_count,auth.uid(),'fixture',id
            from inventory_transfers where id=$1 returning id`;
        await db.exec("begin");
        await db.query(header, [forward.transferId]);
        await assert.rejects(db.exec("commit"), { code: "23514" });
        await db.exec("begin");
        const reverseId = await scalar(header, [forward.transferId]);
        await db.query(
            `insert into inventory_transfer_items(transfer_id,line_no,item_id,from_stock_id,
            from_location_id,to_location_id,from_team_id,to_team_id,from_path,to_path,from_slot_code,to_slot_code,
            quantity,item_name,item_spec,unit,item_snapshot,original_line_id,reversed_line_id)
            select $1,line_no,item_id,$2,to_location_id,from_location_id,to_team_id,from_team_id,to_path,from_path,
                to_slot_code,from_slot_code,quantity,item_name,item_spec,unit,item_snapshot,original_line_id,id
            from inventory_transfer_items where transfer_id=$3`,
            [reverseId, from.id, forward.transferId]
        );
        await db.query(`select inventory_transfer_internal.apply_move_qty($1,$2,$3,'',2)`, [
            from.id,
            id,
            teamABox1,
        ]);
        await db.exec("commit");
    } catch (e) {
        await db.exec("rollback");
        throw e;
    } finally {
        await as(author);
    }
    assert.equal(await balance(id, teamABox1, origin), 5);
    assert.equal(await balance(id, teamBBox, origin), 0);
    assert.equal(await qty(id, teamABox1), 5);
});

test("snapshot inherited config and UI label survive deletion", async () => {
    const parentFields = [
        { id: "size", label: "크기", unit: "mm" },
        { id: "hidden", label: "숨김" },
        { id: "expiry", label: "검사일", kind: "date", dday: true, ddayWarnDays: 14 },
    ];
    const parentGroups = [
        {
            id: "g",
            name: "형식",
            selection: "multiple",
            buttons: [
                { id: "a", label: "롱" },
                { id: "b", label: "숏" },
            ],
        },
        { id: "unused", name: "제외", buttons: [{ id: "x", label: "제외" }] },
    ];
    const categories = [];
    for (let depth = 1; depth <= 5; depth++) {
        const category = {
            id: randomUUID(),
            parentId: categories.at(-1)?.id ?? null,
            name: `분류${depth}`,
            systemKey: null,
            formFields:
                depth === 4
                    ? parentFields
                    : depth === 5
                      ? [{ id: "weight", label: "중량", unit: "kg" }]
                      : [{ id: "bad", label: "무시" }],
            formButtonGroups: depth === 4 ? parentGroups : [],
            disabledInheritedFieldIds: depth === 5 ? ["hidden"] : [],
            disabledInheritedButtonGroupIds: depth === 5 ? ["unused"] : [],
        };
        categories.push(category);
        await db.query("insert into inventory_categories(id,parent_id,name,metadata) values($1,$2,$3,$4)", [
            category.id,
            category.parentId,
            category.name,
            JSON.stringify(category),
        ]);
    }
    const leaf = categories.at(-1);
    const formData = {
        fieldValues: { size: " 17 ", weight: "2", hidden: "X", expiry: "2026-01-01", bad: "bad" },
        activeButtonIds: ["b", "x", "a"],
    };
    const expected = api.buildInventoryItemSpecLabel(formData, leaf, categories, "raw");
    assert.equal(expected, "17 mm · 2 kg · 롱 · 숏");
    const id = await api.createInventoryItem({
        name: "스냅샷",
        site: "factory",
        categoryId: leaf.id,
        formData,
        spec: "raw",
        locationId: shelfA,
        quantity: 2,
    });
    const sent = await move(id, shelfA, teamABox1, 2);
    await db.query("update inventory_categories set metadata='{}' where id=$1", [leaf.parentId]);
    await db.query("delete from inventory_categories where id=$1", [leaf.id]);
    assert.deepEqual(await rows("select id from inventory_categories where id=$1", [leaf.id]), []);
    const [d] = await lines(sent);
    assert.equal(d.item_spec, expected);
    assert.equal(d.item_snapshot.display_spec, expected);
    assert.equal(d.item_snapshot.raw_spec, "raw");
    assert.deepEqual(d.item_snapshot.metadata, formData);
    assert.deepEqual(
        d.item_snapshot.fields.map((f) => f.id),
        ["default-quantity", "size", "expiry", "weight"]
    );
    assert.equal(d.item_snapshot.fields[2].ddayWarnDays, 14);
    assert.deepEqual(d.item_snapshot.button_groups, [parentGroups[0]]);
    const [r] = await lines(await move(id, teamABox1, shelfA, 1));
    assert.equal(r.item_spec, "raw");
});

test(
    "34 independent sessions: replay, stale source, new destination, opposite moves, return, delete",
    { skip: native ? false : "PGlite 단일 연결", timeout: 30000 },
    async () => {
        const clients = [0, 1].map(() => cluster.getPgClient("postgres", "127.0.0.1"));
        const [one, two] = clients;
        await Promise.all(
            clients.map(async (c) => {
                await c.connect();
                await c.query(
                    `set role authenticated; set request.jwt.claim.sub='${staff}'; set statement_timeout='8s'`
                );
            })
        );
        assert.notEqual(one.processID, two.processID);
        console.log("independent PostgreSQL backends", one.processID, two.processID);
        // Keep the first transaction open until PostgreSQL itself reports the other waiting.
        async function race(a, b, expectedError) {
            await one.query("begin");
            const first = (await one.query(a)).rows[0]?.result;
            const waiting = two.query(b).then(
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
            assert.ok(blocked, "second backend never waited for first");
            if (expectedError) assert.equal(second.error?.code, expectedError);
            else if (second.error) throw second.error;
            return [first, second.result];
        }
        async function request(id, from, to, quantity, type = "relocation") {
            const s = await stock(id, from);
            const json = JSON.stringify([
                {
                    item_id: id,
                    from_stock_id: s.id,
                    expected_revision: s.revision,
                    from_location_id: from,
                    from_slot_code: "",
                    to_location_id: to,
                    to_slot_code: "",
                    quantity,
                },
            ]);
            return type === "return"
                ? {
                      text: "select return_inventory_transfer($1,$2,$3::jsonb) as result",
                      values: [randomUUID(), to, json],
                  }
                : {
                      text: "select confirm_inventory_transfer($1,$2,'location',$3,'location',$4,$5::jsonb) as result",
                      values: [randomUUID(), type, from, to, json],
                  };
        }
        try {
            const { id } = await seedItem("동시 요청", shelfA, 12);
            const send = await request(id, shelfA, teamABox1, 4, "dispatch");
            const [first, replay] = await race(send, send);
            assert.equal(first.transfer_id, replay.transfer_id);
            assert.equal(replay.replayed, true);
            assert.equal(await qty(id, teamABox1), 4);
            const ret = await request(id, teamABox1, shelfA, 1, "return");
            const [r, again] = await race(ret, ret);
            assert.equal(again.replayed, true);
            assert.equal(again.transfer_id, r.transfer_id);
            assert.equal(await qty(id, teamABox1), 3);
            await race(await request(id, shelfA, shelfB, 3), await request(id, shelfA, shelfC, 3), "IV002");
            assert.equal(await qty(id, shelfA), 6);
            assert.equal(await qty(id, shelfC), 0);
            await race(await request(id, shelfA, shelfC, 1), await request(id, shelfB, shelfC, 1));
            assert.equal(await qty(id, shelfC), 2);
            assert.equal(
                Number(
                    await scalar("select count(*) from inventory_stocks where item_id=$1 and location_id=$2", [
                        id,
                        shelfC,
                    ])
                ),
                1
            );
            await race(await request(id, shelfA, shelfB, 1), await request(id, shelfB, shelfA, 1), "IV002");
            assert.equal(await qty(id, shelfA), 4);
            assert.equal(await qty(id, shelfB), 3);
            const loc = randomUUID();
            await db.query("insert into inventory_locations(id,name,site) values($1,'삭제경합','factory')", [loc]);
            await race(
                await request(id, shelfB, loc, 1),
                { text: "select inventory_delete_location_tree($1)", values: [loc] },
                "23514"
            );
            assert.equal(await qty(id, loc), 1);
            assert.equal((await detail(id)).totalQuantity, 12);
        } finally {
            await one.query("rollback");
            await Promise.all(clients.map((c) => c.end()));
        }
    }
);

test("35 deferred check_complete commits under authenticated", async () => {
    await as(staff);
    const item = await seedItem("완료검사", shelfA, 1);
    await as(staff);
    await db.exec("begin");
    try {
        await db.query(
            `select public.confirm_inventory_transfer($1,'dispatch','location',$2,'location',$3,$4::jsonb,'')`,
            [
                randomUUID(),
                shelfA,
                teamABox1,
                JSON.stringify([
                    {
                        from_stock_id: item.stocks[0].id,
                        item_id: item.id,
                        expected_revision: item.stocks[0].revision,
                        from_location_id: shelfA,
                        from_slot_code: "",
                        to_location_id: teamABox1,
                        to_slot_code: "",
                        quantity: 1,
                    },
                ]),
            ]
        );
        assert.equal(await scalar("select current_user"), "authenticated");
        await db.exec("commit");
        assert.equal(await qty(item.id, teamABox1), 1);
    } catch (e) {
        await db.exec("rollback");
        throw e;
    }
});
