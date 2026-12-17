/**
 * DEV 캡처·테스트용 fixture. 운영 번들에서는 DEV 라우트에서만 주입.
 * 30개 이상 품목·복수 카테고리로 실제 목록 밀도에 가깝게 구성.
 */
import type {
    InventoryCategory,
    InventoryItemListRow,
    InventoryLocation,
    InventoryStock,
} from "../../../../lib/inventoryApi";

export const FIXTURE_IDS = {
    factory: "fix-factory-root",
    shelfA: "fix-shelf-a01",
    shelfB: "fix-shelf-b02",
    teamA: "fix-team-ahn",
    box1: "fix-box-1",
    torque: "fix-item-torque",
    spanner17: "fix-item-spanner17",
    spanner24: "fix-item-spanner24",
    unlocatedItem: "fix-item-unlocated",
    stockTorque: "fix-stock-torque",
    stockSp17: "fix-stock-sp17",
    stockSp24: "fix-stock-sp24",
    stockUnlocated: "fix-stock-unlocated",
} as const;

export type InventoryTransferFixture = {
    categories: InventoryCategory[];
    locations: InventoryLocation[];
    items: InventoryItemListRow[];
};

function cat(
    id: string,
    name: string,
    parentId: string | null,
    sortOrder: number
): InventoryCategory {
    return {
        id,
        parentId,
        name,
        sortOrder,
        isActive: true,
        formFields: [],
        formButtonGroups: [],
        formHashtags: [],
        disabledInheritedFieldIds: [],
        disabledInheritedButtonGroupIds: [],
        disabledInheritedHashtagIds: [],
        imagePath: null,
        imageUrl: null,
        systemKey: null,
    };
}

function stock(
    id: string,
    locationId: string | null,
    qty: number,
    revision = 1,
    locationSite: "factory" | "workteam" = "factory"
): InventoryStock {
    return {
        id,
        revision,
        locationId,
        locationName: null,
        locationSite,
        slotCode: "",
        quantity: qty,
    };
}

function thumb(hue: number, label: string): string {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="12" fill="hsl(${hue} 42% 42%)"/><text x="48" y="52" text-anchor="middle" fill="#fff" font-size="11" font-family="sans-serif">${label}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function buildInventoryTransferFixture(): InventoryTransferFixture {
    const categories: InventoryCategory[] = [
        cat("fix-cat-tool", "공구", null, 0),
        cat("fix-cat-material", "자재", null, 1),
        cat("fix-cat-safety", "안전보호구", null, 2),
        cat("fix-cat-special", "특수", null, 3),
        cat("fix-cat-equip", "장비", null, 4),
        cat("fix-cat-torque", "토크렌치", "fix-cat-tool", 0),
        cat("fix-cat-spanner", "스패너", "fix-cat-tool", 1),
        cat("fix-cat-socket", "소켓렌치", "fix-cat-tool", 2),
        cat("fix-cat-power", "전동공구", "fix-cat-tool", 3),
    ];

    const locations: InventoryLocation[] = [
        {
            id: FIXTURE_IDS.factory,
            parentId: null,
            name: "공장",
            kind: "zone",
            sortOrder: 0,
            site: "factory",
        },
        {
            id: FIXTURE_IDS.shelfA,
            parentId: FIXTURE_IDS.factory,
            name: "A-01-01",
            kind: "shelf",
            sortOrder: 0,
            site: "factory",
        },
        {
            id: FIXTURE_IDS.shelfB,
            parentId: FIXTURE_IDS.factory,
            name: "B-02-03",
            kind: "shelf",
            sortOrder: 1,
            site: "factory",
        },
        {
            id: FIXTURE_IDS.teamA,
            parentId: null,
            name: "안재훈 팀",
            kind: "zone",
            sortOrder: 0,
            site: "workteam",
        },
        {
            id: FIXTURE_IDS.box1,
            parentId: FIXTURE_IDS.teamA,
            name: "공구함1",
            kind: "shelf",
            sortOrder: 0,
            site: "workteam",
        },
    ];

    const mkItem = (
        id: string,
        name: string,
        spec: string,
        categoryId: string,
        categoryName: string,
        stockRow: InventoryStock,
        opts?: { status?: InventoryItemListRow["status"]; minQuantity?: number; hue?: number }
    ): InventoryItemListRow => {
        const hasUnlocated = !stockRow.locationId && stockRow.quantity > 0;
        const status =
            opts?.status ??
            (hasUnlocated
                ? "unlocated"
                : stockRow.quantity <= (opts?.minQuantity ?? 0)
                  ? "low"
                  : "normal");
        return {
            id,
            name,
            spec,
            site: "factory",
            categoryId,
            categoryName,
            unit: "EA",
            minQuantity: opts?.minQuantity ?? 0,
            note: "",
            createdBy: null,
            updatedAt: new Date().toISOString(),
            updatedAtLabel: "방금",
            totalQuantity: stockRow.quantity,
            hasUnlocated,
            primaryLocationLabel: hasUnlocated
                ? "공장 / 위치 미지정"
                : stockRow.locationId === FIXTURE_IDS.shelfB
                  ? "공장 / B-02-03"
                  : "공장 / A-01-01",
            status,
            thumbUrl: thumb(opts?.hue ?? 210, name.slice(0, 2)),
            stocks: [stockRow],
            formData: {
                fieldValues: {},
                activeButtonIds: [],
                modelName: "",
                manufacturer: "",
            },
        };
    };

    const catalog: Array<{
        id: string;
        name: string;
        spec: string;
        catId: string;
        catName: string;
        loc: string | null;
        qty: number;
        min?: number;
        hue?: number;
        stockId?: string;
    }> = [
        {
            id: FIXTURE_IDS.torque,
            name: "토크렌치",
            spec: "50 N·m · 3/8″",
            catId: "fix-cat-torque",
            catName: "토크렌치",
            loc: FIXTURE_IDS.shelfA,
            qty: 3,
            min: 5,
            hue: 200,
            stockId: FIXTURE_IDS.stockTorque,
        },
        {
            id: FIXTURE_IDS.spanner17,
            name: "스패너",
            spec: "17 mm",
            catId: "fix-cat-spanner",
            catName: "스패너",
            loc: FIXTURE_IDS.shelfA,
            qty: 9,
            hue: 24,
            stockId: FIXTURE_IDS.stockSp17,
        },
        {
            id: FIXTURE_IDS.spanner24,
            name: "스패너",
            spec: "24 mm",
            catId: "fix-cat-spanner",
            catName: "스패너",
            loc: FIXTURE_IDS.shelfA,
            qty: 13,
            hue: 28,
            stockId: FIXTURE_IDS.stockSp24,
        },
        {
            id: "fix-item-torque-100",
            name: "토크렌치",
            spec: "100 N·m · 1/2″",
            catId: "fix-cat-torque",
            catName: "토크렌치",
            loc: FIXTURE_IDS.shelfA,
            qty: 4,
            hue: 205,
        },
        {
            id: "fix-item-torque-200",
            name: "토크렌치",
            spec: "200 N·m · 1/2″",
            catId: "fix-cat-torque",
            catName: "토크렌치",
            loc: FIXTURE_IDS.shelfB,
            qty: 2,
            hue: 208,
        },
        {
            id: "fix-item-spanner10",
            name: "스패너",
            spec: "10 mm",
            catId: "fix-cat-spanner",
            catName: "스패너",
            loc: FIXTURE_IDS.shelfA,
            qty: 20,
            hue: 30,
        },
        {
            id: "fix-item-spanner13",
            name: "스패너",
            spec: "13 mm",
            catId: "fix-cat-spanner",
            catName: "스패너",
            loc: FIXTURE_IDS.shelfA,
            qty: 18,
            hue: 32,
        },
        {
            id: "fix-item-spanner19",
            name: "스패너",
            spec: "19 mm",
            catId: "fix-cat-spanner",
            catName: "스패너",
            loc: FIXTURE_IDS.shelfB,
            qty: 11,
            hue: 34,
        },
        {
            id: "fix-item-socket10",
            name: "소켓렌치",
            spec: "10 mm · 1/4″",
            catId: "fix-cat-socket",
            catName: "소켓렌치",
            loc: FIXTURE_IDS.shelfA,
            qty: 15,
            hue: 160,
        },
        {
            id: "fix-item-socket14",
            name: "소켓렌치",
            spec: "14 mm · 3/8″",
            catId: "fix-cat-socket",
            catName: "소켓렌치",
            loc: FIXTURE_IDS.shelfA,
            qty: 12,
            hue: 165,
        },
        {
            id: "fix-item-socket17",
            name: "소켓렌치",
            spec: "17 mm · 1/2″",
            catId: "fix-cat-socket",
            catName: "소켓렌치",
            loc: FIXTURE_IDS.shelfB,
            qty: 8,
            hue: 170,
        },
        {
            id: "fix-item-socket19",
            name: "소켓렌치",
            spec: "19 mm · 1/2″",
            catId: "fix-cat-socket",
            catName: "소켓렌치",
            loc: FIXTURE_IDS.shelfA,
            qty: 7,
            hue: 175,
        },
        {
            id: "fix-item-drill",
            name: "충전드릴",
            spec: "18V · 2.0Ah",
            catId: "fix-cat-power",
            catName: "전동공구",
            loc: FIXTURE_IDS.shelfA,
            qty: 5,
            hue: 280,
        },
        {
            id: "fix-item-impact",
            name: "임팩트드라이버",
            spec: "18V · 1/4″",
            catId: "fix-cat-power",
            catName: "전동공구",
            loc: FIXTURE_IDS.shelfA,
            qty: 6,
            hue: 285,
        },
        {
            id: "fix-item-grinder",
            name: "앵글그라인더",
            spec: "100 mm",
            catId: "fix-cat-power",
            catName: "전동공구",
            loc: FIXTURE_IDS.shelfB,
            qty: 3,
            min: 4,
            hue: 290,
        },
        {
            id: "fix-item-saw",
            name: "원형톱",
            spec: "165 mm",
            catId: "fix-cat-power",
            catName: "전동공구",
            loc: FIXTURE_IDS.shelfB,
            qty: 2,
            hue: 295,
        },
        {
            id: "fix-item-bolt-m8",
            name: "육각볼트",
            spec: "M8×30",
            catId: "fix-cat-material",
            catName: "자재",
            loc: FIXTURE_IDS.shelfA,
            qty: 200,
            hue: 40,
        },
        {
            id: "fix-item-bolt-m10",
            name: "육각볼트",
            spec: "M10×40",
            catId: "fix-cat-material",
            catName: "자재",
            loc: FIXTURE_IDS.shelfA,
            qty: 150,
            hue: 42,
        },
        {
            id: "fix-item-nut-m8",
            name: "육각너트",
            spec: "M8",
            catId: "fix-cat-material",
            catName: "자재",
            loc: FIXTURE_IDS.shelfB,
            qty: 180,
            hue: 45,
        },
        {
            id: "fix-item-washer",
            name: "평와셔",
            spec: "M10",
            catId: "fix-cat-material",
            catName: "자재",
            loc: FIXTURE_IDS.shelfA,
            qty: 300,
            hue: 48,
        },
        {
            id: "fix-item-cable",
            name: "전선",
            spec: "2.5㎟ · 100m",
            catId: "fix-cat-material",
            catName: "자재",
            loc: FIXTURE_IDS.shelfB,
            qty: 4,
            hue: 50,
        },
        {
            id: "fix-item-helmet",
            name: "안전모",
            spec: "백색",
            catId: "fix-cat-safety",
            catName: "안전보호구",
            loc: FIXTURE_IDS.shelfA,
            qty: 25,
            hue: 120,
        },
        {
            id: "fix-item-gloves",
            name: "안전장갑",
            spec: "L",
            catId: "fix-cat-safety",
            catName: "안전보호구",
            loc: FIXTURE_IDS.shelfA,
            qty: 40,
            hue: 125,
        },
        {
            id: "fix-item-goggles",
            name: "보안경",
            spec: "투명",
            catId: "fix-cat-safety",
            catName: "안전보호구",
            loc: FIXTURE_IDS.shelfB,
            qty: 30,
            hue: 130,
        },
        {
            id: "fix-item-vest",
            name: "안전조끼",
            spec: "형광",
            catId: "fix-cat-safety",
            catName: "안전보호구",
            loc: FIXTURE_IDS.shelfA,
            qty: 18,
            hue: 135,
        },
        {
            id: "fix-item-ladder",
            name: "A형 사다리",
            spec: "2.1 m",
            catId: "fix-cat-special",
            catName: "특수",
            loc: FIXTURE_IDS.shelfB,
            qty: 3,
            hue: 320,
        },
        {
            id: "fix-item-jack",
            name: "유압잭",
            spec: "5 t",
            catId: "fix-cat-special",
            catName: "특수",
            loc: FIXTURE_IDS.shelfA,
            qty: 2,
            hue: 325,
        },
        {
            id: "fix-item-generator",
            name: "발전기",
            spec: "3 kW",
            catId: "fix-cat-equip",
            catName: "장비",
            loc: FIXTURE_IDS.shelfB,
            qty: 1,
            min: 2,
            hue: 0,
        },
        {
            id: "fix-item-compressor",
            name: "에어컴프레서",
            spec: "50 L",
            catId: "fix-cat-equip",
            catName: "장비",
            loc: FIXTURE_IDS.shelfA,
            qty: 2,
            hue: 5,
        },
        {
            id: "fix-item-welder",
            name: "용접기",
            spec: "200 A",
            catId: "fix-cat-equip",
            catName: "장비",
            loc: FIXTURE_IDS.shelfB,
            qty: 1,
            hue: 10,
        },
        {
            id: "fix-item-level",
            name: "수평기",
            spec: "600 mm",
            catId: "fix-cat-tool",
            catName: "공구",
            loc: FIXTURE_IDS.shelfA,
            qty: 8,
            hue: 190,
        },
        {
            id: "fix-item-tape",
            name: "줄자",
            spec: "5 m",
            catId: "fix-cat-tool",
            catName: "공구",
            loc: FIXTURE_IDS.shelfA,
            qty: 14,
            hue: 195,
        },
        {
            id: "fix-item-hammer",
            name: "망치",
            spec: "16 oz",
            catId: "fix-cat-tool",
            catName: "공구",
            loc: FIXTURE_IDS.shelfA,
            qty: 6,
            hue: 198,
        },
        {
            id: FIXTURE_IDS.unlocatedItem,
            name: "미지정드릴",
            spec: "미배정",
            catId: "fix-cat-power",
            catName: "전동공구",
            loc: null,
            qty: 2,
            hue: 300,
            stockId: FIXTURE_IDS.stockUnlocated,
        },
    ];

    const items = catalog.map((row, index) =>
        mkItem(
            row.id,
            row.name,
            row.spec,
            row.catId,
            row.catName,
            stock(
                row.stockId ?? `fix-stock-${index}`,
                row.loc,
                row.qty,
                1,
                "factory"
            ),
            { minQuantity: row.min, hue: row.hue }
        )
    );

    // 복수 재고 위치 품목 (모바일 재고 선택 UI 검증용)
    const multi = mkItem(
        "fix-item-multi-spanner",
        "스패너",
        "21 mm",
        "fix-cat-spanner",
        "스패너",
        stock("fix-stock-multi-a", FIXTURE_IDS.shelfA, 4),
        { hue: 36 }
    );
    multi.stocks = [
        stock("fix-stock-multi-a", FIXTURE_IDS.shelfA, 4),
        stock("fix-stock-multi-b", FIXTURE_IDS.shelfB, 5),
    ];
    multi.totalQuantity = 9;
    items.push(multi);

    return { categories, locations, items };
}

declare global {
    interface Window {
        __RTB_INVENTORY_FIXTURE__?: InventoryTransferFixture;
        __RTB_INVENTORY_RPC_MOCK__?: {
            confirm?: (payload: unknown) => Promise<{
                transferId: string;
                transferNo: string;
                confirmedAt: string;
                lineCount: number;
                affectedItemIds: string[];
                replayed: boolean;
            }>;
            returnTransfer?: (payload: unknown) => Promise<{
                transferId: string;
                transferNo: string;
                confirmedAt: string;
                lineCount: number;
                affectedItemIds: string[];
                replayed: boolean;
            }>;
            failStockId?: string;
            /** revision 변경 시뮬레이션용 */
            revisionBumpStockId?: string;
            networkAmbiguous?: boolean;
        };
    }
}

export function readWindowFixture(): InventoryTransferFixture | null {
    if (!import.meta.env.DEV || typeof window === "undefined" ||
        !window.location.pathname.startsWith("/dev/inventory-transfer-preview/")) return null;
    return window.__RTB_INVENTORY_FIXTURE__ ?? null;
}
