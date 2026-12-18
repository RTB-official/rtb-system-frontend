/**
 * Phase4 fix: Playwright 실제 브라우저 동작 검증 + 소스 계약
 * node --test tests/inventory-phase4-fix-behavior.test.cjs
 *
 * 구분:
 * - string-contract: 소스 문자열 검사
 * - unit: durable ambiguous store
 * - behavior: Playwright 실제 동작 (CAPTURE_BASE_URL 또는 localhost:5173)
 */
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");

const BASE = process.env.CAPTURE_BASE_URL || "http://localhost:5173";
assert.match(BASE, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const URL = `${BASE}/dev/inventory-transfer-preview/factory`;

const IDS = {
    shelf: "location:fix-shelf-a01",
    team: "team:fix-team-ahn",
    torque: "fix-item-torque",
    sp17: "fix-item-spanner17",
    stockSp17: "fix-stock-sp17",
    stockTorque: "fix-stock-torque",
};

async function launchBrowser(chromium) {
    for (const channel of [undefined, "msedge", "chrome"]) {
        try {
            return await chromium.launch({
                headless: true,
                ...(channel ? { channel } : {}),
            });
        } catch {
            /* try next */
        }
    }
    throw new Error("browser launch failed");
}

async function waitReady(page) {
    await page.waitForFunction(() => (document.body?.innerText || "").includes("공구"), null, {
        timeout: 60000,
    });
    await page.waitForSelector(
        '[data-testid="inventory-transfer-fab"], [data-testid="inventory-transfer-cart"]',
        { timeout: 60000 }
    );
}

async function newContext(browser, options) {
    const context = await browser.newContext(options);
    await context.route("**/*", route =>
        new globalThis.URL(route.request().url()).origin === BASE ? route.continue() : route.abort()
    );
    return context;
}

async function selectItem(page, itemId) {
    const el = page.locator(`[data-inventory-item-id="${itemId}"]`).first();
    await el.scrollIntoViewIfNeeded();
    const check = el.getByRole("button", { name: /이동 선택/ });
    if (await check.count()) await check.click();
    else await el.click();
    await page.waitForTimeout(180);
}

async function enableTransfer(page) {
    // 위치이동 상시 ON — FAB(모바일) 또는 PC 카트 대기
    await page.waitForSelector(
        '[data-testid="inventory-transfer-fab"], [data-testid="inventory-transfer-cart"]',
        { timeout: 30000 }
    );
}

async function openPanel(page) {
    await page.getByTestId("inventory-transfer-fab").click();
    await page.waitForSelector('[data-testid="inventory-transfer-mobile-panel"][aria-hidden="false"]');
}

async function setFrom(page, value = IDS.shelf) {
    const cart = page.getByTestId("inventory-transfer-cart");
    if (await cart.count()) {
        await cart.locator("select").first().selectOption(value);
        return;
    }
    await openPanel(page);
    const panel = page.getByTestId("inventory-transfer-mobile-panel");
    await panel.locator("select").first().selectOption(value);
    await panel.getByLabel("닫기").click();
    await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="inventory-transfer-mobile-panel"]');
        return !el || el.getAttribute("aria-hidden") === "true";
    });
}

async function setTo(page) {
    const panel = page.getByTestId("inventory-transfer-mobile-panel");
    if ((await panel.getAttribute("aria-hidden")) !== "false") {
        await openPanel(page);
    }
    await panel.locator("select").nth(1).selectOption(IDS.team);
}

describe("phase4-fix string-contract (소스 검사)", () => {
    test("저장소·잠금·복구·history 배선 존재", () => {
        assert.ok(existsSync("src/pages/Materials/inventory/transfer/transferAmbiguousStore.ts"));
        const hook = readFileSync(
            "src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts",
            "utf8"
        );
        assert.match(hook, /guardAmbiguousMutation/);
        assert.doesNotMatch(hook, /confirmAbandonAmbiguous/);
        assert.match(hook, /writeAmbiguousSnapshot/);
        assert.match(hook, /readAmbiguousSnapshot/);
        assert.match(hook, /결과 미확인 상태에서는 최초 요청과 동일한 내용으로만/);
        assert.match(hook, /persistenceKey/);

        const panel = readFileSync(
            "src/pages/Materials/inventory/transfer/InventoryTransferMobilePanel.tsx",
            "utf8"
        );
        assert.match(panel, /pushedRef/);
        assert.match(panel, /rtbTransferCart/);
        assert.match(panel, /confirmOpenRef/);
        assert.match(panel, /popOwnedHistory/);

        const page = readFileSync("src/pages/Materials/MaterialStatusPage.tsx", "utf8");
        assert.match(page, /abandonConfirmOpen/);
        assert.match(page, /결과 미확인 요청 복구/);
        assert.match(page, /persistenceKey/);
        assert.match(page, /onDismissConfirm/);
    });
});

describe("phase4-fix unit (ambiguous store)", () => {
    test("user/site 키 분리 및 읽기/쓰기/삭제", async () => {
        const entry = join(
            process.cwd(),
            "src/pages/Materials/inventory/transfer/transferAmbiguousStore.ts"
        );
        const result = await build({
            entryPoints: [entry],
            bundle: true,
            platform: "node",
            format: "cjs",
            write: false,
            external: [],
            plugins: [
                {
                    name: "stub-cart-type",
                    setup(b) {
                        b.onResolve({ filter: /useInventoryTransferCart$/ }, () => ({
                            path: "cart-stub",
                            namespace: "stub",
                        }));
                        b.onResolve({ filter: /transferEndpoints$/ }, () => ({
                            path: "ep-stub",
                            namespace: "stub",
                        }));
                        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
                            contents: "module.exports = {};",
                            loader: "js",
                        }));
                    },
                },
            ],
        });
        const store = { memory: Object.create(null) };
        globalThis.sessionStorage = { getItem: () => null, removeItem() {} };
        globalThis.localStorage = {
            getItem(k) {
                return store.memory[k] ?? null;
            },
            setItem(k, v) {
                store.memory[k] = String(v);
            },
            removeItem(k) {
                delete store.memory[k];
            },
        };
        const mod = { exports: {} };
        // eslint-disable-next-line no-new-func
        new Function("module", "exports", "require", result.outputFiles[0].text)(
            mod,
            mod.exports,
            require
        );
        const api = mod.exports;
        const snap = {
            requestId: "rid-1",
            fingerprint: "fp-1",
            userKey: "u1",
            siteKey: "factory",
            lockedAt: new Date().toISOString(),
            from: { kind: "location", locationId: "a" },
            to: { kind: "team", teamRootId: "b" },
            toSlotCode: "",
            memo: "m",
            lines: [{ key: "k", quantity: 1 }],
        };
        api.writeAmbiguousSnapshot(snap);
        assert.ok(api.readAmbiguousSnapshot("u1", "factory"));
        assert.equal(api.readAmbiguousSnapshot("u2", "factory"), null);
        assert.equal(api.readAmbiguousSnapshot("u1", "field"), null);
        api.clearAmbiguousSnapshot("u1", "factory", "other");
        assert.equal(api.readAmbiguousSnapshot("u1", "factory").requestId, snap.requestId);
        api.clearAmbiguousSnapshot("u1", "factory", snap.requestId);
        assert.equal(api.readAmbiguousSnapshot("u1", "factory"), null);
        delete globalThis.sessionStorage;
        delete globalThis.localStorage;
    });
});

describe("phase4-fix behavior (Playwright)", () => {
    let browser;
    let chromium;

    before(async () => {
        ({ chromium } = await import("playwright"));
        browser = await launchBrowser(chromium);
        console.log("Playwright Chromium:", browser.version());
        // smoke: server up
        const ctx = await newContext(browser);
        const page = await ctx.newPage();
        try {
            const res = await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 15000 });
            assert.ok(res && res.ok(), `preview route not reachable: ${URL}`);
        } finally {
            await ctx.close();
        }
    });

    after(async () => {
        if (browser) await browser.close();
    });

    test("장바구니 열기/닫기 5회 — history 항목 1개만 유지", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);

        const original = await page.evaluate(() => {
            history.replaceState({ ...history.state, sentinel: "keep" }, "");
            const push = history.pushState.bind(history);
            window.cartPushes = 0;
            history.pushState = (...args) => {
                if (args[0]?.rtbTransferCart) window.cartPushes++;
                return push(...args);
            };
            return history.state;
        });
        for (let i = 0; i < 5; i++) {
            await openPanel(page);
            const flag = await page.evaluate(
                () => !!(history.state && history.state.rtbTransferCart)
            );
            assert.equal(flag, true, `open ${i} flag`);
            assert.equal(await page.evaluate(() => window.cartPushes), i+1);
            const panel = page.getByTestId("inventory-transfer-mobile-panel");
            if (i === 1) {
                await page.getByLabel("장바구니 닫기", {exact:true}).tap({ position:{x:4,y:300} });
            } else if (i === 3) {
                await page.goBack();
            } else {
                await panel.getByLabel("닫기").click();
            }
            await page.waitForFunction(
                () => {
                    const el = document.querySelector(
                        '[data-testid="inventory-transfer-mobile-panel"]'
                    );
                    return !el || el.getAttribute("aria-hidden") === "true";
                }
            );
            await page.waitForFunction(() => !history.state?.rtbTransferCart);
            assert.deepEqual(await page.evaluate(() => history.state), original);
            assert.equal(page.url(), URL);
        }
        // 선택 유지
        const badge = await page.getByTestId("inventory-transfer-fab").textContent();
        assert.match(badge || "", /1/);
        await ctx.close();
    });

    test("수량 변경 10회 후 뒤로가기 — 패널만 닫히고 선택 유지", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.sp17);
        await openPanel(page);
        await setTo(page);

        const input = page.locator(`[data-cart-line-stock="${IDS.stockSp17}"] input`).first();
        const openedLength = await page.evaluate(() => history.length);
        for (let i = 1; i <= 10; i++) {
            const q = String((i % 6) + 1);
            await input.click({ clickCount: 3 });
            await input.fill(q);
            assert.equal(await input.inputValue(), q);
        }
        const histBefore = await page.evaluate(() => history.length);
        assert.equal(histBefore, openedLength);
        await page.goBack();
        await page.waitForFunction(() => {
            const el = document.querySelector('[data-testid="inventory-transfer-mobile-panel"]');
            return !el || el.getAttribute("aria-hidden") === "true";
        });
        const histAfter = await page.evaluate(() => history.length);
        assert.ok(histAfter <= histBefore);
        await openPanel(page);
        assert.equal(await input.inputValue(), "5");
        await page.goBack();
        const badge = await page.getByTestId("inventory-transfer-fab").textContent();
        assert.match(badge || "", /1/);
        await ctx.close();
    });

    test("이동 확정 연속 터치 — requestId 1회만", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate(() => {
            window.__RTB_CONFIRM_CALLS__ = [];
            const prev = window.__RTB_INVENTORY_RPC_MOCK__ || {};
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...prev,
                confirm: async (payload) => {
                    window.__RTB_CONFIRM_CALLS__.push(payload?.requestId || payload?.p_request_id);
                    await new Promise((r) => setTimeout(r, 400));
                    return {
                        transferId: "fix-transfer-ok",
                        transferNo: "TR-DUP-001",
                        confirmedAt: new Date().toISOString(),
                        lineCount: 1,
                        affectedItemIds: [],
                        replayed: false,
                    };
                },
            };
        });
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);
        await openPanel(page);
        await setTo(page);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        const button = page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" });
        await button.tap({trial:true});
        const rect = await button.boundingBox();
        for (let i = 0; i < 3; ++i) {
            await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
        }
        await page.waitForFunction(() => (document.body?.innerText || "").includes("위치이동이 완료"));
        const calls = await page.evaluate(() => window.__RTB_CONFIRM_CALLS__);
        assert.equal(calls.length, 1, `expected 1 call, got ${JSON.stringify(calls)}`);
        assert.ok(calls[0], "requestId missing");
        await ctx.close();
    });

    test("응답 유실 → ambiguous 잠금 → 수량변경 차단 → 동일 재시도 → 새로고침 복구", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate(() => {
            window.__RTB_CONFIRM_CALLS__ = [];
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                networkAmbiguous: true,
            };
        });
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);
        await openPanel(page);
        await setTo(page);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-ambiguous-banner"]');

        // 수량 변경 시도 — input disabled
        const qty = page.locator(`[data-cart-line-stock="${IDS.stockTorque}"] input`).first();
        assert.equal(await qty.isDisabled(), true);

        // 브라우저 재시작 복구 저장소
        const stored = await page.evaluate(() => {
            const keys = Object.keys(localStorage).filter((k) =>
                k.includes("rtb.inv.transfer.ambiguous")
            );
            return keys.map((k) => ({ k, v: localStorage.getItem(k) }));
        });
        assert.ok(stored.length >= 1);
        const snap = JSON.parse(stored[0].v);
        assert.ok(snap.requestId);
        assert.ok(snap.fingerprint);

        // 새로고침 복구 후 동일 requestId로 재시도
        await page.reload({ waitUntil: "networkidle" });
        await waitReady(page);
        await page.waitForFunction(() =>
            (document.body?.innerText || "").includes("결과가 확인되지 않은")
        );
        const restoredSnap = await page.evaluate(() => {
            const keys = Object.keys(localStorage).filter((k) =>
                k.includes("rtb.inv.transfer.ambiguous")
            );
            if (!keys.length) return null;
            return JSON.parse(localStorage.getItem(keys[0]));
        });
        assert.ok(restoredSnap);
        assert.equal(restoredSnap.requestId, snap.requestId);
        await page.evaluate((expectedId) => {
            window.__RTB_CONFIRM_CALLS__ = [];
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                networkAmbiguous: false,
                confirm: async (payload) => {
                    window.__RTB_CONFIRM_CALLS__.push(payload.requestId);
                    return {
                        transferId: "fix-retry",
                        transferNo: "TR-RETRY",
                        confirmedAt: new Date().toISOString(),
                        lineCount: 1,
                        affectedItemIds: [],
                        replayed: true,
                    };
                },
            };
            void expectedId;
        }, snap.requestId);
        await page.waitForSelector('[data-testid="inventory-transfer-fab"]');
        await openPanel(page);
        await page.waitForSelector('[data-testid="inventory-transfer-ambiguous-banner"]');
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForFunction(() => (document.body?.innerText || "").includes("위치이동이 완료"));
        const calls = await page.evaluate(() => window.__RTB_CONFIRM_CALLS__);
        assert.equal(calls.length, 1);
        assert.equal(calls[0], snap.requestId);
        const cleared = await page.evaluate(() =>
            Object.keys(localStorage).every((k) => !k.includes("rtb.inv.transfer.ambiguous"))
        );
        assert.equal(cleared, true);
        await ctx.close();
    });

    test("결과 미확인에서 fingerprint 변경 재요청 차단", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                networkAmbiguous: true,
            };
        });
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);
        await openPanel(page);
        await setTo(page);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-ambiguous-banner"]');

        // 강제 fingerprint 변조 후 submit 시도 → 신규 UUID 경로 차단 메시지
        await page.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__.networkAmbiguous = false;
            window.calls = 0;
            window.__RTB_INVENTORY_RPC_MOCK__.confirm = async () => { window.calls++; };
            const keys = Object.keys(localStorage).filter((k) =>
                k.includes("rtb.inv.transfer.ambiguous")
            );
            const raw = localStorage.getItem(keys[0]);
            const snap = JSON.parse(raw);
            snap.fingerprint = "tampered-fingerprint";
            localStorage.setItem(keys[0], JSON.stringify(snap));
        });
        await page.getByTestId("inventory-transfer-mobile-panel").getByRole("button", { name:"이동 확정" }).tap();
        await page.locator('[data-base-modal="true"]').getByRole("button", {name:"이동 확정"}).tap();
        await page.getByText(/최초 요청과 동일한 내용/).waitFor();
        assert.equal(await page.evaluate(() => window.calls), 0);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "취소" })
            .click();
        await page.waitForFunction(() =>
            (document.body?.innerText || "").includes("결과 미확인 요청 복구")
        );
        // 유지
        await page.getByRole("button", { name: "유지" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-ambiguous-banner"]');
        await ctx.close();
    });

    test("최신 재고 적용 후 이동", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);
        await openPanel(page);
        await setTo(page);
        await page.evaluate((stockId) => {
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                revisionBumpStockId: stockId,
                confirm: async () => {
                    throw Object.assign(new Error("재고가 변경되었습니다"), { code:"IV002" });
                },
            };
        }, IDS.stockTorque);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForFunction(() => (document.body?.innerText || "").includes("최신 재고 적용"));
        await page.getByRole("button", { name: "최신 재고 적용" }).click();
        await page.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__.revisionBumpStockId = undefined;
            window.__RTB_INVENTORY_RPC_MOCK__.confirm = async () => ({
                transferId: "fix-rev-ok",
                transferNo: "TR-REV",
                confirmedAt: new Date().toISOString(),
                lineCount: 1,
                affectedItemIds: [],
                replayed: false,
            });
        });
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForFunction(() => (document.body?.innerText || "").includes("위치이동이 완료"));
        await ctx.close();
    });

    test("확인 모달 열린 상태에서 뒤로가기 — 모달만 닫힘", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);
        await openPanel(page);
        await setTo(page);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.goBack();
        await page.waitForFunction(() => !document.querySelector('[data-base-modal="true"]'));
        const panelOpen = await page.evaluate(() => {
            const el = document.querySelector('[data-testid="inventory-transfer-mobile-panel"]');
            return el && el.getAttribute("aria-hidden") === "false";
        });
        assert.equal(panelOpen, true);
        await page.goBack();
        await page.waitForFunction(() => !history.state?.rtbTransferCart);
        await openPanel(page);
        await page.getByTestId("inventory-transfer-mobile-panel").getByRole("button", {name:"취소"}).tap();
        await page.waitForFunction(() => {
            const el = document.querySelector('[data-testid="inventory-transfer-mobile-panel"]');
            return !el || el.getAttribute("aria-hidden") === "true";
        });
        assert.ok(await page.getByTestId("inventory-transfer-fab").count() > 0);
        await ctx.close();
    });

    test("PC: 장바구니 교환·취소, 저장 실패와 다른 탭 동시 제출은 RPC 전에 중지", async t => {
        const ctx = await newContext(browser, {viewport:{width:1440,height:900}});
        t.after(() => ctx.close());
        const page = await ctx.newPage();
        await page.goto(URL);
        await waitReady(page);
        await enableTransfer(page);
        const cart = page.getByTestId("inventory-transfer-cart");
        await cart.locator("select").first().selectOption(IDS.shelf);
        await cart.locator("select").last().selectOption("location:fix-shelf-b02");
        await selectItem(page, IDS.torque);
        await selectItem(page, IDS.sp17);
        const modal = page.locator('[data-base-modal="true"]');
        const swap = cart.getByLabel("출발지와 도착지 바꾸기");
        await swap.click();
        await modal.getByRole("button", {name:"취소"}).click();
        assert.equal(await cart.locator("[data-cart-line-stock]").count(), 2);
        await swap.click();
        await modal.getByRole("button", {name:"계속"}).click();
        assert.equal(await cart.locator("[data-cart-line-stock]").count(), 0);
        assert.equal(await cart.locator("select").last().inputValue(), IDS.shelf);
        await swap.click();
        await selectItem(page, IDS.torque);
        await page.evaluate(() => {
            window.calls = [];
            const real = window.__RTB_INVENTORY_RPC_MOCK__.confirm;
            window.__RTB_INVENTORY_RPC_MOCK__.confirm = async payload => {
                window.calls.push(payload);
                return real(payload);
            };
            window.originalSet = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k.includes("rtb.inv.transfer")) throw new DOMException("quota","QuotaExceededError");
                return window.originalSet.call(this,k,v);
            };
        });
        const send = async () => {
            await cart.getByRole("button",{name:"이동 확정"}).click();
            await modal.getByRole("button",{name:"이동 확정"}).click();
            await modal.waitFor({state:"detached"});
        };
        await send();
        await page.getByText(/저장소 또는 브라우저 잠금/).waitFor();
        await page.evaluate(() => { Storage.prototype.setItem = window.originalSet; });
        const other = await ctx.newPage();
        await other.goto(URL);
        await waitReady(other);
        await other.evaluate(() => new Promise(ready => {
            navigator.locks.request("rtb.inv.transfer.ambiguous.v1:dev-preview:factory",
                () => new Promise(release => {window.release = release; ready();}));
        }));
        await send();
        await page.getByText(/다른 탭에서 위치이동/).waitFor();
        assert.equal(await page.evaluate(() => window.calls.length), 0);
        await other.close();
        await send();
        await page.getByText(/위치이동이 완료/).waitFor();
        assert.equal(await page.evaluate(() => window.calls.length), 1);
    });

    test("360/390/430/768 viewport 및 모바일↔PC 전환", async () => {
        const ctx = await newContext(browser, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const page = await ctx.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await enableTransfer(page);
        await setFrom(page);
        await selectItem(page, IDS.torque);

        for (const w of [360, 390, 430]) {
            await page.setViewportSize({ width: w, height: 800 });
            await page.waitForTimeout(200);
            await page.waitForSelector('[data-testid="inventory-transfer-fab"]');
            assert.equal(await page.getByTestId("inventory-transfer-cart").count(), 0);
        }

        // 열린 상태에서 가로 회전 및 PC breakpoint
        await openPanel(page);
        await page.setViewportSize({width:740,height:360});
        await page.getByTestId("inventory-transfer-mobile-panel").getByLabel("닫기").waitFor();
        assert.ok(await page.evaluate(() => history.state?.rtbTransferCart));
        await page.setViewportSize({ width: 768, height: 900 });
        await page.waitForFunction(() => !history.state?.rtbTransferCart);
        await page.waitForSelector('[data-testid="inventory-transfer-cart"]');
        assert.equal(await page.getByTestId("inventory-transfer-fab").count(), 0);
        // 선택 유지
        const cartText = await page.getByTestId("inventory-transfer-cart").textContent();
        assert.match(cartText || "", /토크렌치/);

        // 다시 모바일
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(400);
        await page.waitForSelector('[data-testid="inventory-transfer-fab"]');
        const badge = await page.getByTestId("inventory-transfer-fab").textContent();
        assert.match(badge || "", /1/);
        await ctx.close();
    });
});
