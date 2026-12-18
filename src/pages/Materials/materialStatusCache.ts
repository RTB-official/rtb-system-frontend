/**
 * 재고 현황 마지막 목록 보관 (사람별, 이 브라우저의 localStorage).
 * 로그인 코드(store/auth)도 부르므로 재고 API 를 불러오지 않는다(타입만).
 */
import type { MaterialStatusData } from "./materialStatusData";

const CACHE_PREFIX = "rtb.materialStatus.v1:";

type CachedMaterialStatus = MaterialStatusData & { savedAt: number };

export function readMaterialStatusCache(userId: string): CachedMaterialStatus | null {
    if (!userId) return null;
    try {
        const raw = localStorage.getItem(CACHE_PREFIX + userId);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<CachedMaterialStatus>;
        if (
            !Array.isArray(parsed.items) ||
            !Array.isArray(parsed.categories) ||
            !Array.isArray(parsed.locations) ||
            typeof parsed.savedAt !== "number"
        ) {
            return null;
        }
        return parsed as CachedMaterialStatus;
    } catch {
        return null;
    }
}

export function writeMaterialStatusCache(userId: string, data: MaterialStatusData) {
    if (!userId) return;
    try {
        localStorage.setItem(
            CACHE_PREFIX + userId,
            JSON.stringify({ ...data, savedAt: Date.now() })
        );
    } catch {
        // 저장 공간이 모자라면 보관하지 않는다(다음에 서버에서 받으면 된다)
        try {
            localStorage.removeItem(CACHE_PREFIX + userId);
        } catch {
            /* noop */
        }
    }
}

/** 로그아웃 때 이 브라우저에 남은 재고 목록을 지운다 */
export function clearMaterialStatusCache() {
    try {
        for (const key of Object.keys(localStorage)) {
            if (key.startsWith(CACHE_PREFIX)) localStorage.removeItem(key);
        }
    } catch {
        /* noop */
    }
}
