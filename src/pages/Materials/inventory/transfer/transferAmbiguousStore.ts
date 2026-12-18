/** RPC 전 기록. 브라우저 재시작 후에도 동일 사용자·사이트만 복구한다. */
import type { InventoryTransferType } from "../../../../lib/inventoryApi";
import type { CartLine } from "./useInventoryTransferCart";
import type { TransferEndpoint } from "./transferEndpoints";

export type AmbiguousTransferSnapshot = {
    requestId: string;
    fingerprint: string;
    userKey: string;
    siteKey: string;
    lockedAt: string;
    transferType?: InventoryTransferType;
    from: TransferEndpoint | null;
    to: TransferEndpoint | null;
    toSlotCode: string;
    memo: string;
    lines: CartLine[];
};

const PREFIX = "rtb.inv.transfer.ambiguous.v1";

export function ambiguousStorageKey(userKey: string, siteKey: string): string {
    return `${PREFIX}:${encodeURIComponent(userKey)}:${encodeURIComponent(siteKey)}`;
}

export function readAmbiguousSnapshot(
    userKey: string,
    siteKey: string
): AmbiguousTransferSnapshot | null {
    const key = ambiguousStorageKey(userKey, siteKey);
    const raw = localStorage.getItem(key) ?? sessionStorage.getItem(key);
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as AmbiguousTransferSnapshot;
    if (!parsed?.requestId || !parsed.fingerprint || parsed.userKey !== userKey ||
        parsed.siteKey !== siteKey || !parsed.from || !parsed.to ||
        typeof parsed.memo !== "string" || typeof parsed.toSlotCode !== "string" ||
        !Array.isArray(parsed.lines) || !parsed.lines.length ||
        parsed.lines.some(l => !l?.key || !(l.quantity > 0))) {
        throw new Error("저장된 이동 요청을 확인할 수 없습니다.");
    }
    return parsed;
}

export function writeAmbiguousSnapshot(snapshot: AmbiguousTransferSnapshot): void {
    const key = ambiguousStorageKey(snapshot.userKey, snapshot.siteKey);
    const raw = JSON.stringify({
        ...snapshot,
        // Signed photo URLs are neither durable nor needed for replay.
        lines: snapshot.lines.map(line => ({
            ...line,
            thumbUrl: null,
            categoryThumbUrl: null,
        })),
    });
    localStorage.setItem(key, raw);
    if (localStorage.getItem(key) !== raw) {
        throw new Error("이동 요청을 보존하지 못했습니다.");
    }
    sessionStorage.removeItem(key);
}

export function clearAmbiguousSnapshot(userKey: string, siteKey: string, requestId: string): void {
    const key = ambiguousStorageKey(userKey, siteKey);
    for (const storage of [sessionStorage, localStorage]) {
        const raw = storage.getItem(key);
        if (raw && JSON.parse(raw).requestId === requestId) storage.removeItem(key);
    }
}
