/**
 * Phase3 fix: 장바구니 상태·이벤트 검증 (mock, 실 DB 쓰기 없음)
 * node --test tests/inventory-phase3-fix-cart.test.cjs
 *
 * 결과 구분: pass / fail / skip(미실행)
 */
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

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
                name: "stub-react-and-api",
                setup(b) {
                    b.onResolve({ filter: /^react$/ }, () => ({
                        path: "react-stub",
                        namespace: "stub",
                    }));
                    b.onResolve({ filter: /inventoryApi$/ }, () => ({
                        path: "inventoryApi-stub",
                        namespace: "stub",
                    }));
                    b.onResolve({ filter: /^\.\/transferEndpoints$/ }, () => ({
                        path: join(
                            process.cwd(),
                            "src/pages/Materials/inventory/transfer/transferEndpoints.ts"
                        ),
                    }));
                    b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
                        if (args.path === "react-stub") {
                            return {
                                contents: `
                  function useState(init){ return [typeof init==='function'?init():init, ()=>{}]; }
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
                  inventoryStockRef: (s) => ({ revision: s.revision ?? 1 }),
                  inferInventoryTransferType: () => "outbound",
                  confirmInventoryTransfer: async () => { throw new Error("real rpc blocked"); },
                  returnInventoryTransfer: async () => { throw new Error("real rpc blocked"); },
                  fetchInventoryItemDetail: async () => { throw new Error("real detail blocked"); },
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

async function loadEndpoints() {
    const entry = join(
        process.cwd(),
        "src/pages/Materials/inventory/transfer/transferEndpoints.ts"
    );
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
    new Function("module", "exports", "require", result.outputFiles[0].text)(
        mod,
        mod.exports,
        require
    );
    return mod.exports;
}

describe("summarizeCart / trimNum / qty draft", () => {
    test("unique itemId 품목 수 + 복수 위치 라벨", async () => {
        const api = await loadCartUtils();
        const lines = [
            {
                key: "a|s1",
                itemId: "a",
                fromStockId: "s1",
                unit: "EA",
                quantity: 2,
                fromLocationId: "L1",
                fromSlotCode: "",
            },
            {
                key: "a|s2",
                itemId: "a",
                fromStockId: "s2",
                unit: "EA",
                quantity: 3,
                fromLocationId: "L2",
                fromSlotCode: "",
            },
        ];
        const summary = api.summarizeCart(lines);
        assert.equal(summary.itemCount, 1);
        assert.equal(summary.locationCount, 2);
        assert.equal(summary.lineCount, 2);
        assert.match(summary.label, /1품목/);
        assert.match(summary.label, /2개 위치/);
        assert.match(summary.label, /5 EA/);
    });

    test("서로 다른 단위 각각 합산 + 소수점 정리", async () => {
        const api = await loadCartUtils();
        const lines = [
            {
                key: "a|s1",
                itemId: "a",
                fromStockId: "s1",
                unit: "EA",
                quantity: 1,
                fromLocationId: "L1",
                fromSlotCode: "",
            },
            {
                key: "b|s2",
                itemId: "b",
                fromStockId: "s2",
                unit: "kg",
                quantity: 0.1 + 0.2,
                fromLocationId: "L1",
                fromSlotCode: "",
            },
        ];
        const summary = api.summarizeCart(lines);
        assert.equal(summary.itemCount, 2);
        const kg = summary.byUnit.find((u) => u.unit === "kg");
        assert.ok(kg);
        assert.equal(api.trimNum(kg.quantity), "0.3");
        assert.doesNotMatch(summary.label, /0\.30000000000000004/);
    });

    test("trimNum 실제 정리", async () => {
        const api = await loadCartUtils();
        assert.equal(api.trimNum(0.1 + 0.2), "0.3");
        assert.equal(api.trimNum(1), "1");
        assert.equal(api.trimNum(1.5), "1.5");
    });

    test("EA 정수만, 소수 단위 draft 허용", async () => {
        const api = await loadCartUtils();
        assert.equal(api.parseQty("1.5", "EA"), null);
        assert.equal(api.parseQty("2", "EA"), 2);
        assert.equal(api.isQtyDraftAllowed("", "kg"), true);
        assert.equal(api.isQtyDraftAllowed("0.", "kg"), true);
        assert.equal(api.isQtyDraftAllowed("0.05", "kg"), true);
        assert.equal(api.parseQty("0.05", "kg"), 0.05);
        assert.equal(api.parseQty("0.", "kg"), null);
        assert.equal(api.isQtyDraftAllowed("1.5", "EA"), false);
    });
});

describe("request fingerprint", () => {
    test("동일 요청 fingerprint 동일, 수량 변경 시 다름", async () => {
        const api = await loadCartUtils();
        const base = {
            from: { kind: "location", locationId: "L1" },
            to: { kind: "location", locationId: "T1" },
            toSlotCode: "",
            memo: "",
            lines: [
                {
                    fromStockId: "s1",
                    itemId: "i1",
                    expectedRevision: 1,
                    quantity: 1,
                    fromLocationId: "L1",
                    fromSlotCode: "",
                },
            ],
        };
        const a = api.buildRequestFingerprint(base);
        const b = api.buildRequestFingerprint(base);
        assert.equal(a, b);
        const c = api.buildRequestFingerprint({
            ...base,
            lines: [{ ...base.lines[0], quantity: 2 }],
        });
        assert.notEqual(a, c);
        const d = api.buildRequestFingerprint({ ...base, memo: "x" });
        assert.notEqual(a, d);
    });
});

describe("factory_all vs unlocated", () => {
    test("공장 전체와 위치 미지정 필터 구분", async () => {
        const api = await loadEndpoints();
        const locations = [
            { id: "f", parentId: null, name: "공장", site: "factory", kind: "zone", sortOrder: 0 },
            { id: "s", parentId: "f", name: "A-01-01", site: "factory", kind: "shelf", sortOrder: 0 },
        ];
        const located = {
            id: "1",
            locationId: "s",
            locationSite: "factory",
            slotCode: "",
            quantity: 3,
        };
        const unlocated = {
            id: "2",
            locationId: null,
            locationSite: "factory",
            slotCode: "",
            quantity: 2,
        };
        assert.equal(
            api.stockMatchesFromEndpoint(located, "factory", { kind: "factory_all" }, locations),
            true
        );
        assert.equal(
            api.stockMatchesFromEndpoint(unlocated, "factory", { kind: "factory_all" }, locations),
            true
        );
        assert.equal(
            api.stockMatchesFromEndpoint(located, "factory", { kind: "unlocated" }, locations),
            false
        );
        assert.equal(
            api.stockMatchesFromEndpoint(unlocated, "factory", { kind: "unlocated" }, locations),
            true
        );
    });
});

describe("소스 가드 (동작 계약)", () => {
    test("swap 확인 문구·장바구니 초기화·fingerprint·submitLock 존재", () => {
        const fs = require("node:fs");
        const hook = fs.readFileSync(
            "src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts",
            "utf8"
        );
        assert.match(hook, /requestSwap/);
        assert.match(hook, /confirmSwap/);
        assert.match(hook, /buildRequestFingerprint/);
        assert.match(hook, /submitLock/);
        assert.match(hook, /ambiguousPending/);
        assert.match(hook, /pendingRevision/);
        assert.match(hook, /refreshLineErrors/);
        assert.match(hook, /generationRef/);
        assert.match(hook, /addingStockIds/);

        const page = fs.readFileSync("src/pages/Materials/MaterialStatusPage.tsx", "utf8");
        assert.match(page, /출발지와 도착지를 변경하면 선택한 품목이 초기화됩니다/);
        assert.match(page, /onSwapRequest/);
        assert.match(page, /readWindowFixture/);
        assert.match(page, /__RTB_INVENTORY_RPC_MOCK__/);
        assert.match(page, /toSlotCode/);
        assert.match(page, /목록 새로고침에 실패했습니다/);

        const preview = fs.readFileSync(
            "src/pages/Materials/inventory/transfer/InventoryTransferPreviewPage.tsx",
            "utf8"
        );
        assert.doesNotMatch(preview, /필터 영역 생략|mock DB 미연결|테스트용 화면 전환/);
        assert.match(preview, /MaterialStatusPage/);
        assert.match(preview, /__RTB_INVENTORY_FIXTURE__/);
    });
});

void pathToFileURL;
void describe;
