/**
 * Phase3 fix: 실제 MaterialStatusPage(+fixture) Playwright 캡처
 * viewport 1920×1080, deviceScaleFactor 1, PNG
 *
 * 사용: node scripts/phase3-fix-capture.mjs
 * 사전: npm run dev (또는 CAPTURE_BASE_URL)
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUT = join(ROOT, "inventory-phase3-fix-screenshots");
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

const NAMES = [
    "01-PC-기본화면.png",
    "02-PC-위치이동활성화-빈장바구니.png",
    "03-PC-출발지도착지선택.png",
    "04-PC-공구다중선택.png",
    "05-PC-장바구니수량변경.png",
    "06-PC-이동확인모달.png",
    "07-PC-이동완료알림.png",
    "08-PC-재고부족오류.png",
];

function pngSize(buf) {
    if (buf[0] !== 0x89 || buf.toString("ascii", 1, 4) !== "PNG") {
        throw new Error("not png");
    }
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function sha256(buf) {
    return createHash("sha256").update(buf).digest("hex");
}

async function ensurePlaywright() {
    return import("playwright");
}

async function launchBrowser(chromium) {
    const channels = [undefined, "msedge", "chrome"];
    let lastErr;
    for (const channel of channels) {
        try {
            return await chromium.launch({
                headless: true,
                ...(channel ? { channel } : {}),
            });
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr ?? new Error("failed to launch browser");
}

async function waitReady(page) {
    await page.waitForSelector('[data-testid="inventory-transfer-bar"]', { timeout: 60000 });
    await page.waitForFunction(() => {
        const t = document.body?.innerText || "";
        return (
            t.includes("공구") &&
            !t.includes("미리보기") &&
            !t.includes("필터 영역 생략") &&
            !t.includes("mock DB 미연결")
        );
    });
}

async function shot(page, name, assertFn) {
    await page.waitForTimeout(350);
    if (assertFn) await assertFn(page);
    const path = join(OUT, name);
    await page.screenshot({ path, fullPage: false, type: "png" });
    const buf = await readFile(path);
    const { width, height } = pngSize(buf);
    const hash = sha256(buf);
    console.log(`${name} ${width}x${height} sha256=${hash.slice(0, 16)}…`);
    if (width !== 1920 || height !== 1080) {
        throw new Error(`${name} unexpected size ${width}x${height}`);
    }
    return { name, width, height, hash, path };
}

async function setEndpoints(page) {
    const cart = page.locator('[data-testid="inventory-transfer-cart"]');
    await cart.locator("select").nth(0).selectOption(IDS.shelf);
    await cart.locator("select").nth(1).selectOption(IDS.team);
    await page.waitForTimeout(200);
}

async function selectItem(page, itemId) {
    const el = page.locator(`[data-inventory-item-id="${itemId}"]`).first();
    await el.scrollIntoViewIfNeeded();
    await el.click();
    await page.waitForTimeout(250);
}

async function main() {
    await mkdir(OUT, { recursive: true });
    const { chromium } = await ensurePlaywright();
    const browser = await launchBrowser(chromium);
    const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const meta = [];

    try {
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);

        // 01 기본 (OFF)
        meta.push(
            await shot(page, NAMES[0], async (p) => {
                const on = await p.getByRole("switch", { name: "자재 위치이동" }).getAttribute("aria-checked");
                if (on !== "false") throw new Error("expected transfer OFF");
                if (await p.locator('[data-testid="inventory-transfer-cart"]').count()) {
                    throw new Error("cart should be hidden");
                }
            })
        );

        // 02 ON 빈 장바구니
        await page.getByRole("switch", { name: "자재 위치이동" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-cart"]');
        meta.push(
            await shot(page, NAMES[1], async (p) => {
                const text = await p.locator('[data-testid="inventory-transfer-cart"]').innerText();
                if (!text.includes("이동할 공구")) throw new Error("empty cart copy missing");
            })
        );

        // 03 출발/도착
        await setEndpoints(page);
        meta.push(
            await shot(page, NAMES[2], async (p) => {
                const text = await p.locator('[data-testid="inventory-transfer-cart"]').innerText();
                if (!text.includes("A-01-01") || !text.includes("안재훈")) {
                    throw new Error("endpoints not visible");
                }
            })
        );

        // 04 다중 선택 (각 1)
        await selectItem(page, IDS.torque);
        await selectItem(page, IDS.sp17);
        await selectItem(page, IDS.sp24);
        await page.waitForFunction(() => {
            const cart = document.querySelector('[data-testid="inventory-transfer-cart"]');
            return cart && (cart.textContent || "").includes("3품목");
        });
        meta.push(await shot(page, NAMES[3]));

        // 05 스패너 17mm → 2
        const sp17Input = page.locator(
            `[data-cart-line-stock="${IDS.stockSp17}"] input`
        ).first();
        await sp17Input.click({ clickCount: 3 });
        await sp17Input.fill("2");
        await page.waitForFunction(
            (stockId) => {
                const row = document.querySelector(`[data-cart-line-stock="${stockId}"]`);
                const cart = document.querySelector('[data-testid="inventory-transfer-cart"]');
                return (
                    !!row &&
                    (row.querySelector("input")?.value === "2") &&
                    !!cart &&
                    (cart.textContent || "").includes("총 4 EA")
                );
            },
            IDS.stockSp17
        );
        meta.push(await shot(page, NAMES[4]));

        // 06 확인 모달
        await page
            .locator('[data-testid="inventory-transfer-cart"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page.waitForSelector('[data-testid="inventory-transfer-confirm-modal"]');
        await page.waitForTimeout(200);
        meta.push(
            await shot(page, NAMES[5], async (p) => {
                const box = await p.locator('[data-base-modal="true"]').boundingBox();
                if (!box) throw new Error("modal not visible");
                const panel = await p
                    .locator('[data-testid="inventory-transfer-confirm-modal"]')
                    .boundingBox();
                if (!panel) throw new Error("modal body missing");
                if (panel.y < 0 || panel.y + panel.height > 1080) {
                    throw new Error("modal clipped");
                }
            })
        );

        // 07 성공 알림
        await page
            .locator('[data-base-modal="true"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForFunction(
            () => (document.body?.innerText || "").includes("위치이동이 완료"),
            null,
            { timeout: 15000 }
        );
        meta.push(await shot(page, NAMES[6]));

        // 08 재고 부족 오류 — 페이지 재진입으로 토스트 초기화
        await page.goto(URL, { waitUntil: "networkidle", timeout: 90000 });
        await waitReady(page);
        await page.evaluate((stockId) => {
            if (!window.__RTB_INVENTORY_RPC_MOCK__) window.__RTB_INVENTORY_RPC_MOCK__ = {};
            window.__RTB_INVENTORY_RPC_MOCK__.failStockId = stockId;
        }, IDS.stockTorque);

        await page.getByRole("switch", { name: "자재 위치이동" }).click();
        await page.waitForSelector('[data-testid="inventory-transfer-cart"]');
        await setEndpoints(page);
        await selectItem(page, IDS.torque);
        await selectItem(page, IDS.sp17);
        await selectItem(page, IDS.sp24);
        await page.waitForTimeout(400);
        const sp17Again = page.locator(`[data-cart-line-stock="${IDS.stockSp17}"] input`).first();
        await sp17Again.click({ clickCount: 3 });
        await sp17Again.fill("2");
        await page
            .locator('[data-testid="inventory-transfer-cart"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForSelector('[data-base-modal="true"]');
        await page
            .locator('[data-base-modal="true"]')
            .getByRole("button", { name: "이동 확정" })
            .click();
        await page.waitForFunction(
            (stockId) => {
                const row = document.querySelector(`[data-cart-line-stock="${stockId}"]`);
                const modal = document.querySelector('[data-base-modal="true"]');
                return (
                    !modal &&
                    !!row &&
                    (row.textContent || "").includes("부족") &&
                    row.className.includes("red")
                );
            },
            IDS.stockTorque,
            { timeout: 15000 }
        );
        meta.push(
            await shot(page, NAMES[7], async (p) => {
                const errRows = await p.locator("[data-cart-line-stock].border-red-300").count();
                if (errRows !== 1) throw new Error(`expected 1 error row, got ${errRows}`);
            })
        );

        // 해상도별 1장 (장바구니 ON)
        const extra = [
            { w: 1536, h: 864, name: "extra-1536x864-cart-on.png" },
            { w: 1366, h: 768, name: "extra-1366x768-cart-on.png" },
            { w: 1280, h: 720, name: "extra-1280x720-cart-on.png" },
        ];
        for (const e of extra) {
            await page.setViewportSize({ width: e.w, height: e.h });
            await page.waitForTimeout(300);
            const cart = page.locator('[data-testid="inventory-transfer-cart"]');
            if (!(await cart.count())) {
                await page.getByRole("switch", { name: "자재 위치이동" }).click();
                await page.waitForSelector('[data-testid="inventory-transfer-cart"]');
            }
            await cart.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
            const btn = cart.getByRole("button", { name: "이동 확정" });
            await btn.scrollIntoViewIfNeeded();
            const box = await btn.boundingBox();
            if (!box) {
                console.warn(`WARN: confirm button missing at ${e.w}x${e.h}`);
            } else if (box.y < 0 || box.y + box.height > e.h + 4) {
                console.warn(
                    `WARN: confirm button y=${Math.round(box.y)} h=${Math.round(box.height)} at ${e.w}x${e.h}`
                );
            } else {
                console.log(`OK confirm button in view at ${e.w}x${e.h}`);
            }
            const path = join(OUT, e.name);
            await page.screenshot({ path, fullPage: false, type: "png" });
            const buf = await readFile(path);
            const size = pngSize(buf);
            const hash = sha256(buf);
            meta.push({ name: e.name, width: size.width, height: size.height, hash, path });
            console.log(`${e.name} ${size.width}x${size.height}`);
        }

        // contact sheet
        await page.setViewportSize({ width: 1920, height: 1080 });
        const imgs = [];
        for (const n of NAMES) {
            const b64 = (await readFile(join(OUT, n))).toString("base64");
            imgs.push({ n, b64 });
        }
        await page.setContent(`<!doctype html><html><body style="margin:0;background:#111;color:#fff;font-family:sans-serif">
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:12px;box-sizing:border-box;width:1920px;height:1080px">
        ${imgs
            .map(
                (i) => `<div style="display:flex;flex-direction:column;gap:4px;min-height:0">
            <div style="font-size:12px;opacity:.85">${i.n}</div>
            <img src="data:image/png;base64,${i.b64}" style="width:100%;height:auto;object-fit:contain;background:#000;border:1px solid #333"/>
          </div>`
            )
            .join("")}
      </div></body></html>`);
        await page.waitForTimeout(200);
        const csPath = join(OUT, "contact-sheet.png");
        await page.screenshot({ path: csPath, fullPage: false, type: "png" });
        const csBuf = await readFile(csPath);
        meta.push({
            name: "contact-sheet.png",
            ...pngSize(csBuf),
            hash: sha256(csBuf),
            path: csPath,
        });

        // duplicate check
        const hashes = new Map();
        const dups = [];
        for (const m of meta.filter((x) => NAMES.includes(x.name))) {
            if (hashes.has(m.hash)) dups.push([hashes.get(m.hash), m.name]);
            else hashes.set(m.hash, m.name);
        }
        if (dups.length) {
            throw new Error(`duplicate screenshots: ${JSON.stringify(dups)}`);
        }

        await writeFile(join(OUT, "capture-meta.json"), JSON.stringify({ meta, dups }, null, 2));
        console.log("OK capture complete, unique hashes:", hashes.size);
    } finally {
        await browser.close();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
