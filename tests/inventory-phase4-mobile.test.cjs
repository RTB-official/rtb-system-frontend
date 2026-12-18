/**
 * Phase4: 모바일 장바구니·잔여 보완·fixture
 * node --test tests/inventory-phase4-mobile.test.cjs
 */
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { readFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");

async function loadCartUtils() {
    const entry = join(
        process.cwd(),
        "src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts"
    );
    const result = await build({
        entryPoints: [entry],
        bundle: true,
        platform: "node",
        format: "cjs",
        write: false,
        plugins: [
            {
                name: "stub",
                setup(b) {
                    b.onResolve({ filter: /^react$/ }, () => ({
                        path: "react-stub",
                        namespace: "stub",
                    }));
                    b.onResolve({ filter: /inventoryApi$/ }, () => ({
                        path: "api-stub",
                        namespace: "stub",
                    }));
                    b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
                        if (args.path === "react-stub") {
                            return {
                                contents: `
                  function useState(i){ return [typeof i==='function'?i():i, ()=>{}]; }
                  function useRef(v){ return { current: v }; }
                  function useCallback(fn){ return fn; }
                  function useMemo(fn){ return fn(); }
                  module.exports = { useState, useRef, useCallback, useMemo };
                `,
                                loader: "js",
                            };
                        }
                        return {
                            contents: `
                module.exports = {
                  inventorySiteLabel: (s) => (s === "factory" ? "공장" : "작업팀"),
                  inventoryLocationTeamRoot: () => null,
                  inventoryStockRef: (s) => ({ revision: s.revision ?? 1 }),
                  inferInventoryTransferType: () => "outbound",
                  confirmInventoryTransfer: async () => { throw new Error("blocked"); },
                  returnInventoryTransfer: async () => { throw new Error("blocked"); },
                  fetchInventoryItemDetail: async () => { throw new Error("blocked"); },
                };
              `,
                            loader: "js",
                        };
                    });
                },
            },
        ],
    });
    const mod = { exports: {} };
    // eslint-disable-next-line no-new-func
    new Function("module", "exports", "require", result.outputFiles[0].text)(
        mod,
        mod.exports,
        require
    );
    return mod.exports;
}

describe("phase4 source files (string contract)", () => {
    test("모바일 패널·FAB·revision UI 파일 존재", () => {
        for (const f of [
            "src/pages/Materials/inventory/transfer/InventoryTransferMobilePanel.tsx",
            "src/pages/Materials/inventory/transfer/InventoryTransferBar.tsx",
            "src/pages/Materials/inventory/transfer/InventoryTransferCartItem.tsx",
            "src/pages/Materials/MaterialStatusPage.tsx",
        ]) {
            assert.ok(existsSync(f), f);
            assert.ok(readFileSync(f, "utf8").length > 100);
        }
        const page = readFileSync("src/pages/Materials/MaterialStatusPage.tsx", "utf8");
        assert.match(page, /InventoryTransferMobilePanel/);
        assert.match(page, /inventory-transfer-fab/);
        assert.match(page, /useIsMobile/);
        assert.match(page, /acceptPendingRevision/);
        assert.match(page, /resultAmbiguous/);
        assert.match(page, /setClearConfirmOpen/);

        const panel = readFileSync(
            "src/pages/Materials/inventory/transfer/InventoryTransferMobilePanel.tsx",
            "utf8"
        );
        assert.match(panel, /92dvh|100dvh/);
        assert.match(panel, /safe-area/);
        assert.match(panel, /createPortal/);
        assert.match(panel, /inventory-transfer-sheet-handle/);

        const item = readFileSync(
            "src/pages/Materials/inventory/transfer/InventoryTransferCartItem.tsx",
            "utf8"
        );
        assert.match(item, /최신 재고 적용/);
        assert.match(item, /pendingRevision/);
    });
});

describe("fixture density", () => {
    test("fixture 30개 이상·복수 카테고리", async () => {
        const entry = join(
            process.cwd(),
            "src/pages/Materials/inventory/transfer/inventoryTransferFixture.ts"
        );
        const result = await build({
            entryPoints: [entry],
            bundle: true,
            platform: "node",
            format: "cjs",
            define: { "import.meta.env.DEV": "true" },
            write: false,
        });
        const mod = { exports: {} };
        // eslint-disable-next-line no-new-func
        new Function("module", "exports", "require", result.outputFiles[0].text)(
            mod,
            mod.exports,
            require
        );
        const fixture = mod.exports.buildInventoryTransferFixture();
        assert.ok(fixture.items.length >= 30, `items=${fixture.items.length}`);
        const cats = new Set(fixture.categories.map((c) => c.name));
        assert.ok(cats.has("공구"));
        assert.ok(cats.has("자재"));
        assert.ok(cats.has("안전보호구"));
        assert.ok(fixture.items.some((i) => i.id === "fix-item-torque"));
        assert.ok(fixture.items.some((i) => i.stocks.length > 1));
    });
});

describe("summarizeCart badge semantics", () => {
    test("배지용 itemCount는 unique itemId", async () => {
        const api = await loadCartUtils();
        const summary = api.summarizeCart([
            {
                itemId: "a",
                fromStockId: "1",
                unit: "EA",
                quantity: 1,
                fromLocationId: "L1",
                fromSlotCode: "",
            },
            {
                itemId: "a",
                fromStockId: "2",
                unit: "EA",
                quantity: 2,
                fromLocationId: "L2",
                fromSlotCode: "",
            },
            {
                itemId: "b",
                fromStockId: "3",
                unit: "EA",
                quantity: 1,
                fromLocationId: "L1",
                fromSlotCode: "",
            },
        ]);
        assert.equal(summary.itemCount, 2);
        assert.equal(summary.lineCount, 3);
    });
});
