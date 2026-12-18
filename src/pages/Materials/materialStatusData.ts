/**
 * 재고 현황 첫 화면을 빠르게 하기 위한 두 가지.
 *
 * 1. 미리 받기: 재고 현황 주소로 앱이 켜지면, 로그인 · 내 정보 확인을 기다리지 않고
 *    재고 조회를 바로 보낸다(main.tsx). 페이지가 뜨면 그 요청을 이어받는다.
 * 2. 마지막 목록 보관(materialStatusCache.ts): 마지막으로 받은 목록을 이 브라우저(localStorage)에 사람별로 남겨 두고,
 *    다음에 열면 그것부터 보여 준 뒤 새로 받아 바꾼다. 새 목록이 오기 전에는 예전 수량이다
 *    (이동 확정은 서버가 재고 판 번호(revision)를 다시 확인하므로 예전 수량으로 옮겨지지 않는다).
 */
import {
    fetchInventoryCategories,
    fetchInventoryItems,
    fetchInventoryLocations,
    type InventoryCategory,
    type InventoryItemListRow,
    type InventoryLocation,
} from "../../lib/inventoryApi";

export type MaterialStatusData = {
    items: InventoryItemListRow[];
    categories: InventoryCategory[];
    locations: InventoryLocation[];
};

/** 사진 주소 없이 받는다 — 사진은 화면에 보일 때 받는다 */
export function fetchMaterialStatusData(): Promise<MaterialStatusData> {
    // 카테고리(새로 받기)를 먼저 보내야 자재 조회가 같은 카테고리 요청에 합쳐진다
    const categories = fetchInventoryCategories({ force: true, signImages: false });
    const items = fetchInventoryItems({}, { signImages: false });
    const locations = fetchInventoryLocations();
    return Promise.all([items, categories, locations]).then(
        ([nextItems, nextCategories, nextLocations]) => ({
            items: nextItems,
            categories: nextCategories,
            locations: nextLocations,
        })
    );
}

const PREFETCH_MAX_AGE_MS = 15_000;
let prefetched: { at: number; userId: string; promise: Promise<MaterialStatusData> } | null =
    null;

/**
 * 저장된 로그인 정보가 있을 때만 보낸다. 누구의 로그인으로 보냈는지 적어 두고,
 * 페이지가 같은 사람으로 열렸을 때만 이어받는다(다른 사람 · 로그인 전 결과를 쓰지 않게).
 */
export function prefetchMaterialStatusData(storedUserId: string) {
    if (!storedUserId) return;
    const promise = fetchMaterialStatusData();
    // 실패하면 페이지가 다시 받는다 — 여기서는 조용히 버린다
    promise.catch(() => undefined);
    prefetched = { at: Date.now(), userId: storedUserId, promise };
}

/** 미리 받은 요청이 있으면 한 번만 넘겨준다 */
export function takePrefetchedMaterialStatusData(
    userId: string
): Promise<MaterialStatusData> | null {
    const current = prefetched;
    prefetched = null;
    if (!current || current.userId !== userId) return null;
    if (Date.now() - current.at > PREFETCH_MAX_AGE_MS) return null;
    return current.promise;
}
