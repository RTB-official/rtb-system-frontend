// Called only by the ephemeral native PG suite. No remote DB or PostgREST.
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { chromium } = require("playwright");

module.exports = async ({ cluster, api, seedItem, shelfA, shelfB, teamA, qty, company, inspect }) => {
    const origin = process.env.CAPTURE_BASE_URL || "http://localhost:5196";
    assert.match(origin, /^http:\/\/localhost:\d+$/);
    const profile = mkdtempSync(join(tmpdir(), "rtb-inventory-browser-"));
    const blocker = cluster.getPgClient("postgres", "127.0.0.1");
    await blocker.connect();
    let context, page, item, firstQuery;
    const calls = [], results = [], errors = [];
    async function start(width) {
        context = await chromium.launchPersistentContext(profile, {
            channel: process.env.RTB_BROWSER_CHANNEL || "msedge",
            viewport:{width,height:844}, hasTouch:true, headless:true,
        });
        await context.route("**/*", route => new URL(route.request().url()).origin === origin
            ? route.continue() : route.abort());
        page = context.pages()[0];
        page.setDefaultTimeout(9000);
        page.on("pageerror", error => errors.push(error.message));
        await page.exposeFunction("localConfirm", async payload => {
            // Translate only synthetic fixture keys. Keep browser requestId, revision,
            // quantities, memo, route type, scopes and slots unchanged.
            calls.push(payload);
            const ids = new Map([
                ["fix-item-torque",item.id], ["fix-stock-torque",item.stocks[0].id],
                ["fix-shelf-a01",shelfA], ["fix-shelf-b02",shelfB], ["fix-team-ahn",teamA],
            ]);
            const input = JSON.parse(JSON.stringify(payload), (_, v) => ids.get(v) ?? v);
            const query = api.confirmInventoryTransfer(input);
            if (!firstQuery) firstQuery = query;
            const result = await query;
            results.push(result);
            return result;
        });
        await page.goto(`${origin}/dev/inventory-transfer-preview/factory`);
        await page.waitForSelector(
            '[data-testid="inventory-transfer-fab"], [data-testid="inventory-transfer-cart"]'
        );
        await page.evaluate(revision => {
            window.__RTB_INVENTORY_FIXTURE__.items.find(i => i.id === "fix-item-torque").stocks[0].revision = revision;
            window.__RTB_INVENTORY_RPC_MOCK__.confirm = payload => window.localConfirm(payload);
        }, item.stocks[0].revision);
    }
    const itemCard = () => page.locator('[data-inventory-item-id="fix-item-torque"]').first();
    const panel = () => page.getByTestId("inventory-transfer-mobile-panel");
    const cart = () => page.getByTestId("inventory-transfer-cart");
    const fab = () => page.getByTestId("inventory-transfer-fab");
    const send = async root => {
        await root.getByRole("button", { name:"이동 확정" }).click();
        await page.locator('[data-base-modal="true"]').getByRole("button", { name:"이동 확정" }).click();
    };
    const check = async (target, before) => {
        await page.getByText(/위치이동이 완료/).first().waitFor();
        assert.equal(calls.length, before+2);
        assert.deepEqual(calls[before], calls[before+1]);
        assert.equal(results[before].replayed, false);
        assert.equal(results[before+1].replayed, true);
        assert.equal(results[before].transferId, results[before+1].transferId);
        assert.equal(await qty(item.id, target), 1);
        assert.equal(await company(item.id), 3);
        assert.equal((await inspect("select id from inventory_transfers where request_id=$1", [calls[before].requestId])).length, 1);
        assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k=>k.includes("rtb.inv.transfer"))), false);
    };
    try {
        item = await seedItem("종료 복구", shelfA, 3);
        await start(390);
        console.log("persistent browser", await page.evaluate(() => navigator.userAgent));
        await fab().waitFor({ state: "visible" });
        await fab().click();
        await panel().locator("select").first().selectOption("location:fix-shelf-a01");
        await panel().getByLabel("닫기").click();
        await page.waitForFunction(() => {
            const el = document.querySelector('[data-testid="inventory-transfer-mobile-panel"]');
            return !el || el.getAttribute("aria-hidden") === "true";
        });
        const card = itemCard();
        const check = card.getByRole("button", { name: /이동 선택/ });
        if (await check.count()) await check.click();
        else await card.click();
        await fab().click();
        await panel().locator("select").nth(1).selectOption("team:fix-team-ahn");
        await panel().getByPlaceholder("이동 메모 (선택)").fill("응답 전 종료");
        await blocker.query("begin");
        await blocker.query("select id from inventory_items where id=$1 for update", [item.id]);
        await send(panel());
        const until = Date.now()+5000;
        while (!(await blocker.query(`select pid from pg_stat_activity
            where pg_backend_pid()=any(pg_blocking_pids(pid))`)).rowCount) {
            if (Date.now() > until) throw new Error("RPC did not reach PostgreSQL item lock");
        }
        assert.equal(calls.length, 1);
        assert.equal(results.length, 0);
        await context.close();
        await blocker.query("commit");
        await firstQuery;
        await start(1280);
        await cart().getByTestId("inventory-transfer-ambiguous-banner").waitFor();
        assert.equal(await cart().getByPlaceholder("이동 메모 (선택)").inputValue(), "응답 전 종료");
        assert.ok(await cart().getByPlaceholder("이동 메모 (선택)").isDisabled());
        await send(cart());
        await check(teamA, 0);
        console.log("browser closed while blocked, PG commit, restart → replay only");

        item = await seedItem("단건 응답유실", shelfA, 3);
        await page.evaluate(revision => {
            window.__RTB_INVENTORY_FIXTURE__.items.find(i => i.id === "fix-item-torque").stocks[0].revision = revision;
            window.__RTB_INVENTORY_RPC_MOCK__.confirm = async payload => {
                await window.localConfirm(payload);
                throw new Error("connection closed after commit");
            };
        }, item.stocks[0].revision);
        await itemCard().click();
        await page.locator("[data-location-badge]").first().click();
        const popover = page.locator("[data-location-move-panel]");
        await popover.getByText("B-02-03", {exact:true}).click();
        await popover.getByRole("button", {name:"적용"}).click();
        await cart().getByTestId("inventory-transfer-ambiguous-banner").waitFor();
        assert.equal(await qty(item.id, shelfB), 1);
        await page.reload();
        await page.waitForSelector(
            '[data-testid="inventory-transfer-fab"], [data-testid="inventory-transfer-cart"]'
        );
        await page.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__.confirm = payload => window.localConfirm(payload);
        });
        await send(cart());
        await check(shelfB, 2);
        console.log("single move PG commit, lost response, reload → replay only");
        assert.deepEqual(errors, []);
    } finally {
        await blocker.query("rollback").catch(() => {});
        await blocker.end();
        await context?.close();
        rmSync(profile, { recursive:true, force:true, maxRetries:3 });
    }
};
