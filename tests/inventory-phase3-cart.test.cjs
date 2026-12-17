// node --test tests/inventory-phase3-cart.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { readFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const { join } = require("node:path");

async function loadModule() {
    const entry = join(process.cwd(), "src/pages/Materials/inventory/transfer/transferEndpoints.ts");
    const result = await build({
        entryPoints: [entry],
        bundle: true,
        platform: "node",
        format: "cjs",
        write: false,
        plugins: [
            {
                name: "stub-api",
                setup(b) {
                    b.onResolve({ filter: /inventoryApi$/ }, () => ({
                        path: "inventoryApi-stub",
                        namespace: "stub",
                    }));
                    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
                        contents: `
              module.exports = {
                inventorySiteLabel: (s) => (s === "factory" ? "공장" : "작업팀"),
                inventoryLocationTeamRoot: (locations, id) => {
                  if (!id) return null;
                  const byId = new Map(locations.map((l) => [l.id, l]));
                  let cur = byId.get(id);
                  if (!cur || cur.site !== "workteam") return null;
                  while (cur.parentId) {
                    const p = byId.get(cur.parentId);
                    if (!p || p.site !== "workteam") break;
                    cur = p;
                  }
                  return cur.id;
                },
              };
            `,
                        loader: "js",
                    }));
                },
            },
        ],
    });
    const mod = { exports: {} };
    // eslint-disable-next-line no-new-func
    new Function("module", "exports", "require", result.outputFiles[0].text)(mod, mod.exports, require);
    return mod.exports;
}

test("endpoint options include factory all, unlocated, and tree paths", async () => {
    const api = await loadModule();
    const factory = "f1";
    const shelf = "s1";
    const team = "t1";
    const box = "b1";
    const locations = [
        { id: factory, parentId: null, name: "공장", site: "factory", kind: "zone", sortOrder: 0 },
        { id: shelf, parentId: factory, name: "A-01-01", site: "factory", kind: "shelf", sortOrder: 0 },
        { id: team, parentId: null, name: "안재훈 팀", site: "workteam", kind: "zone", sortOrder: 0 },
        { id: box, parentId: team, name: "공구함1", site: "workteam", kind: "shelf", sortOrder: 0 },
    ];
    const options = api.buildTransferEndpointOptions(locations);
    assert.ok(options.some((o) => o.value === "factory_all" && !o.asDestination));
    assert.ok(options.some((o) => o.value === "unlocated" && o.asDestination));
    assert.ok(options.some((o) => o.label.includes("A-01-01")));
    assert.ok(options.some((o) => o.label === "안재훈 팀"));
    assert.ok(options.some((o) => o.label.includes("공구함1")));
});

test("stockMatchesFromEndpoint respects factory all and team scope", async () => {
    const api = await loadModule();
    const team = "t1";
    const box = "b1";
    const locations = [
        { id: team, parentId: null, name: "안재훈 팀", site: "workteam", kind: "zone", sortOrder: 0 },
        { id: box, parentId: team, name: "공구함1", site: "workteam", kind: "shelf", sortOrder: 0 },
        { id: "s1", parentId: null, name: "A", site: "factory", kind: "shelf", sortOrder: 0 },
    ];
    const factoryStock = {
        id: "1",
        locationId: "s1",
        locationSite: "factory",
        slotCode: "",
        quantity: 3,
    };
    const teamStock = {
        id: "2",
        locationId: box,
        locationSite: "workteam",
        slotCode: "",
        quantity: 2,
    };
    assert.equal(
        api.stockMatchesFromEndpoint(factoryStock, "factory", { kind: "factory_all" }, locations),
        true
    );
    assert.equal(
        api.stockMatchesFromEndpoint(teamStock, "factory", { kind: "factory_all" }, locations),
        false
    );
    assert.equal(
        api.stockMatchesFromEndpoint(teamStock, "factory", { kind: "team_scope", teamId: team }, locations),
        true
    );
});

test("resolveDestination rejects factory_all", async () => {
    const api = await loadModule();
    assert.equal(api.resolveDestination({ kind: "factory_all" }), null);
    assert.deepEqual(api.resolveDestination({ kind: "unlocated" }), {
        locationId: null,
        scope: "unlocated",
    });
});

test("cart line key uses item and stock not item alone", () => {
    const guide = readFileSync("inventory-phase3-api-guide.md", "utf8");
    assert.match(guide, /fromStockId/);
    assert.match(guide, /itemId/);
    const hook = readFileSync(
        "src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts",
        "utf8"
    );
    assert.match(hook, /\$\{itemId\}\|\$\{fromStockId\}/);
});

test("phase3 transfer source files exist", () => {
    for (const f of [
        "src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts",
        "src/pages/Materials/inventory/transfer/InventoryTransferBar.tsx",
        "src/pages/Materials/inventory/transfer/InventoryTransferCart.tsx",
        "src/pages/Materials/inventory/transfer/InventoryTransferCartItem.tsx",
        "src/pages/Materials/inventory/transfer/InventoryTransferConfirmModal.tsx",
        "src/pages/Materials/MaterialStatusPage.tsx",
    ]) {
        assert.ok(readFileSync(f, "utf8").length > 100, f);
    }
});

void pathToFileURL;
