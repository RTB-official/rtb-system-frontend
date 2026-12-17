/**
 * Phase4 fix: 발표용 재캡처 → inventory-phase4-fix-screenshots/
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUT = join(ROOT, "inventory-phase4-fix-screenshots");
const BASE = process.env.CAPTURE_BASE_URL || "http://localhost:5173";
const URL = `${BASE}/dev/inventory-transfer-preview/factory`;

const IDS = {
    shelf: "location:fix-shelf-a01",
    team: "team:fix-team-ahn",
    torque: "fix-item-torque",
    sp17: "fix-item-spanner17",
    sp24: "fix-item-spanner24",
    stockSp17: "fix-stock-sp17",
    stockTorque: "fix-stock-torque",
};

const MOBILE = [
    "01-Mobile-기본화면-OFF.png",
    "02-Mobile-위치이동-ON.png",
    "03-Mobile-출발지선택.png",
    "04-Mobile-다중선택-배지.png",
    "05-Mobile-장바구니패널.png",
    "06-Mobile-도착지선택.png",
    "07-Mobile-수량조절.png",
    "08-Mobile-이동확인.png",
    "09-Mobile-이동완료.png",
    "10-Mobile-재고부족오류.png",
    "11-Mobile-최신재고재확인.png",
    "12-Mobile-결과미확인잠금.png",
    "13-Mobile-장바구니취소확인.png",
];

const PC = [
    "PC-01-기본화면.png",
    "PC-02-위치이동ON.png",
    "PC-03-다중선택.png",
    "PC-04-확인모달.png",
    "PC-05-결과미확인잠금.png",
];

function pngSize(buf) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
function sha256(buf) {
    return createHash("sha256").update(buf).digest("hex");
}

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
    await page.waitForSelector('[data-testid="inventory-transfer-bar"]', { timeout: 60000 });
    await page.waitForFunction(() => (document.body?.innerText || "").includes("공구"));
}

async function shot(page, name, expectW, expectH) {
    await page.waitForTimeout(280);
    const path = join(OUT, name);
    await page.screenshot({ path, fullPage: false, type: "png" });
    const buf = await readFile(path);
    const { width, height } = pngSize(buf);
    const hash = sha256(buf);
    if (width !== expectW || height !== expectH) {
        throw new Error(`${name} size ${width}x${height}, expected ${expectW}x${expectH}`);
    }
    console.log(`${name} ${width}x${height} ${hash.slice(0, 16)}…`);
    return { name, width, height, hash };
}

async function selectItem(page, itemId) {
    const el = page.locator(`[data-inventory-item-id="${itemId}"]`).first();
    await el.scrollIntoViewIfNeeded();
    await el.click();
    await page.waitForTimeout(220);
}

async function setFromTo(page, scope, { from = true, to = true } = {}) {
    const root = page.locator(scope);
    const selects = root.locator("select");
    if (from) await selects.nth(0).selectOption(IDS.shelf);
    if (to) await selects.nth(1).selectOption(IDS.team);
    const changeBtn = page.getByRole("button", { name: "변경" });
    if (await changeBtn.count()) {
        const cancel = page.getByRole("button", { name: "취소" }).last();
        if (await cancel.isVisible().catch(() => false)) await cancel.click();
    }
}

async function contactSheet(page, names, outName, vw, vh) {
    const imgs = [];
    for (const n of names) {
        imgs.push({ n, b64: (await readFile(join(OUT, n))).toString("base64") });
    }
    const cols = 4;
    await page.setViewportSize({ width: vw, height: vh });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#111;color:#fff;font-family:sans-serif">
    <div style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:6px;padding:10px;box-sizing:border-box;width:${vw}px;height:${vh}px;overflow:hidden">
      ${imgs
          .map(
              (i) => `<div style="min-height:0;display:flex;flex-direction:column;gap:2px">
        <div style="font-size:10px;opacity:.8;white-space:nowrap;overflow:hidden">${i.n}</div>
        <img src="data:image/png;base64,${i.b64}" style="width:100%;height:auto;object-fit:contain;background:#000;border:1px solid #333"/>
      </div>`
          )
          .join("")}
    </div></body></html>`);
    await page.waitForTimeout(200);
    return shot(page, outName, vw, vh);
}

async function main() {
    await mkdir(OUT, { recursive: true });
    const { chromium } = await import("playwright");
    const browser = await launchBrowser(chromium);
    const meta = [];

    try {
        const mobile = await browser.newContext({
            viewport: { width: 390, height: 844 },
            deviceScaleFactor: 1,
            isMobile: true,
            hasTouch: true,
        });
        const page = await mobile.newPage();
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);

        meta.push(await shot(page, MOBILE[0], 390, 844));

        await page.getByRole("switch", { name: "자재 위치이동" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-fab"]');
        meta.push(await shot(page, MOBILE[1], 390, 844));

        await page
            .locator('[data-testid="inventory-transfer-bar"] select')
            .selectOption(IDS.shelf);
        await page.waitForTimeout(200);
        meta.push(await shot(page, MOBILE[2], 390, 844));

        await selectItem(page, IDS.torque);
        await selectItem(page, IDS.sp17);
        await selectItem(page, IDS.sp24);
        await page.waitForFunction(() => {
            const fab = document.querySelector('[data-testid="inventory-transfer-fab"]');
            return fab && (fab.textContent || "").includes("3");
        });
        meta.push(await shot(page, MOBILE[3], 390, 844));

        await page.getByTestId("inventory-transfer-fab").click();
        await page.waitForSelector('[data-testid="inventory-transfer-mobile-panel"]');
        meta.push(await shot(page, MOBILE[4], 390, 844));

        await setFromTo(page, '[data-testid="inventory-transfer-mobile-panel"]', {
            from: false,
            to: true,
        });
        meta.push(await shot(page, MOBILE[5], 390, 844));

        const sp17 = page.locator(`[data-cart-line-stock="${IDS.stockSp17}"] input`).first();
        await sp17.click({ clickCount: 3 });
        await sp17.fill("2");
        await page.waitForFunction(() =>
            (
                document.querySelector('[data-testid="inventory-transfer-mobile-panel"]')
                    ?.textContent || ""
            ).includes("총 4 EA")
        );
        meta.push(await shot(page, MOBILE[6], 390, 844));

        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        meta.push(await shot(page, MOBILE[7], 390, 844));

        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForFunction(() => (document.body?.innerText || "").includes("위치이동이 완료"));
        meta.push(await shot(page, MOBILE[8], 390, 844));

        // 10 재고 부족
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate((stockId) => {
            window.__RTB_INVENTORY_RPC_MOCK__ = window.__RTB_INVENTORY_RPC_MOCK__ || {};
            window.__RTB_INVENTORY_RPC_MOCK__.failStockId = stockId;
        }, IDS.stockTorque);
        await page.getByRole("switch", { name: "자재 위치이동" }).click();
        await page.locator('[data-testid="inventory-transfer-bar"] select').selectOption(IDS.shelf);
        await selectItem(page, IDS.torque);
        await selectItem(page, IDS.sp17);
        await page.getByTestId("inventory-transfer-fab").click();
        await setFromTo(page, '[data-testid="inventory-transfer-mobile-panel"]', {
            from: false,
            to: true,
        });
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForFunction(
            (id) => {
                const row = document.querySelector(`[data-cart-line-stock="${id}"]`);
                return row && (row.textContent || "").includes("부족");
            },
            IDS.stockTorque
        );
        meta.push(await shot(page, MOBILE[9], 390, 844));

        // 11 최신 재고
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                failStockId: undefined,
                revisionBumpStockId: undefined,
                networkAmbiguous: false,
            };
        });
        await page.getByRole("switch", { name: "자재 위치이동" }).click();
        await page.locator('[data-testid="inventory-transfer-bar"] select').selectOption(IDS.shelf);
        await selectItem(page, IDS.torque);
        await page.getByTestId("inventory-transfer-fab").click();
        await setFromTo(page, '[data-testid="inventory-transfer-mobile-panel"]', {
            from: false,
            to: true,
        });
        await page.evaluate((stockId) => {
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                revisionBumpStockId: stockId,
                confirm: async () => {
                    throw Object.assign(new Error("재고가 변경되었습니다"), { code: "IV002" });
                },
            };
        }, IDS.stockTorque);
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForFunction(() =>
            (document.body?.innerText || "").includes("최신 재고 적용")
        );
        meta.push(await shot(page, MOBILE[10], 390, 844));

        // 12 결과 미확인 잠금
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                networkAmbiguous: true,
            };
        });
        await page.getByRole("switch", { name: "자재 위치이동" }).click();
        await page.locator('[data-testid="inventory-transfer-bar"] select').selectOption(IDS.shelf);
        await selectItem(page, IDS.torque);
        await selectItem(page, IDS.sp17);
        await page.getByTestId("inventory-transfer-fab").click();
        await setFromTo(page, '[data-testid="inventory-transfer-mobile-panel"]', {
            from: false,
            to: true,
        });
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-ambiguous-banner"]');
        meta.push(await shot(page, MOBILE[11], 390, 844));

        // 13 취소 → abandon 확인
        await page
            .locator('[data-testid="inventory-transfer-mobile-panel"]')
            .getByRole("button", { name: "취소" })
            .click();
        await page.waitForFunction(() =>
            (document.body?.innerText || "").includes("결과 미확인 요청 복구")
        );
        meta.push(await shot(page, MOBILE[12], 390, 844));

        meta.push(await contactSheet(page, MOBILE, "contact-sheet-mobile.png", 1920, 1080));
        await mobile.close();

        // PC
        const desk = await browser.newContext({
            viewport: { width: 1920, height: 1080 },
            deviceScaleFactor: 1,
        });
        const dpage = await desk.newPage();
        await dpage.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(dpage);
        meta.push(await shot(dpage, PC[0], 1920, 1080));
        await dpage.getByRole("switch", { name: "자재 위치이동" }).click();
        await dpage.waitForSelector('[data-testid="inventory-transfer-cart"]');
        meta.push(await shot(dpage, PC[1], 1920, 1080));
        await setFromTo(dpage, '[data-testid="inventory-transfer-cart"]');
        await selectItem(dpage, IDS.torque);
        await selectItem(dpage, IDS.sp17);
        await selectItem(dpage, IDS.sp24);
        meta.push(await shot(dpage, PC[2], 1920, 1080));
        await dpage
            .locator('[data-testid="inventory-transfer-cart"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await dpage.waitForSelector('[data-base-modal="true"]');
        meta.push(await shot(dpage, PC[3], 1920, 1080));
        await dpage.locator('[data-base-modal="true"]').getByRole("button", { name: "취소" }).click();

        await dpage.evaluate(() => {
            window.__RTB_INVENTORY_RPC_MOCK__ = {
                ...(window.__RTB_INVENTORY_RPC_MOCK__ || {}),
                networkAmbiguous: true,
            };
        });
        await dpage
            .locator('[data-testid="inventory-transfer-cart"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await dpage.waitForSelector('[data-base-modal="true"]');
        await dpage.locator('[data-base-modal="true"]').getByRole("button", { name: "이동 확정" }).click();
        await dpage.waitForSelector('[data-testid="inventory-transfer-ambiguous-banner"]');
        meta.push(await shot(dpage, PC[4], 1920, 1080));

        meta.push(await contactSheet(dpage, PC, "contact-sheet-pc.png", 1920, 1080));
        await desk.close();

        const hashes = new Map();
        const dups = [];
        for (const m of meta) {
            if (hashes.has(m.hash)) dups.push([hashes.get(m.hash), m.name]);
            else hashes.set(m.hash, m.name);
        }
        if (dups.length) throw new Error(`duplicate: ${JSON.stringify(dups)}`);
        await writeFile(join(OUT, "capture-meta.json"), JSON.stringify({ meta, dups }, null, 2));
        console.log("OK phase4-fix capture", meta.length, "unique", hashes.size);
    } finally {
        await browser.close();
    }
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
