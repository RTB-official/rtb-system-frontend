/**
 * 재고 현황 화면 파일 불러오기.
 *
 * React.lazy 는 처음 그릴 때 늘 한 번 기다림 화면을 띄우고, 기다림 화면을 띄운 뒤에는
 * 내용을 최소 300ms 늦게 보여 준다(React 의 FALLBACK_THROTTLE_MS). 파일을 이미 받아 둔 경우에도 그렇다.
 * 그래서 이미 받은 파일은 같은 차례에 바로 넘겨서 기다림 화면 없이 그리게 한다.
 * main.tsx 가 재고 현황 주소로 열릴 때 미리 받아 둔다.
 */
import { importWithRetry } from "../../lib/importWithRetry";

type MaterialStatusPageModule = typeof import("./MaterialStatusPage");

let loaded: MaterialStatusPageModule | null = null;
let pending: Promise<MaterialStatusPageModule> | null = null;

export function loadMaterialStatusPage(): Promise<MaterialStatusPageModule> {
    if (!pending) {
        pending = importWithRetry(() => import("./MaterialStatusPage")).then((mod) => {
            loaded = mod;
            return mod;
        });
        // 실패하면 다음에 다시 받게 한다
        pending.catch(() => {
            pending = null;
        });
    }
    return pending;
}

/** React.lazy 에 넘기는 함수 */
export function lazyMaterialStatusPage(): Promise<MaterialStatusPageModule> {
    const mod = loaded;
    if (mod) {
        // React.lazy 는 then 이 바로 불리면 기다리지 않고 그린다
        return {
            then(resolve: (value: MaterialStatusPageModule) => void) {
                resolve(mod);
            },
        } as unknown as Promise<MaterialStatusPageModule>;
    }
    return loadMaterialStatusPage();
}
