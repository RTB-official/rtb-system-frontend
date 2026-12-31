/**
 * 재배포 전에 열어 둔 창인지 본다.
 *
 * 재배포하면 화면 파일 이름이 바뀌고 옛 파일은 없어진다. 열어 둔 창은 옛 이름을 부르다 실패하므로,
 * 서버에 새 버전이 있으면 새로고침해서 넘어간다. 인터넷이 끊긴 것이면 새로고침해도 소용없어 하지 않는다.
 */
const ENTRY_FILE = /\/assets\/index-[\w-]+\.js/;
const CHECK_TIMEOUT_MS = 5000;
const RELOADED_KEY = "rtb:reloaded_version";

function runningEntry(): string | null {
    for (const script of document.querySelectorAll<HTMLScriptElement>("script[src]")) {
        const found = script.src.match(ENTRY_FILE);
        if (found) return found[0];
    }
    return null;
}

/** 서버에 있는 새 버전의 시작 파일 이름. 지금 버전과 같거나 확인하지 못하면 null */
export async function findNewVersion(): Promise<string | null> {
    const running = runningEntry();
    if (!running) return null;
    try {
        const res = await fetch("/", {
            cache: "no-store",
            signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const latest = (await res.text()).match(ENTRY_FILE)?.[0] ?? null;
        return latest && latest !== running ? latest : null;
    } catch {
        return null;
    }
}

/** 새 버전으로 새로고침한다. 같은 버전으로는 한 번만 하고, 이미 했으면 false */
export function reloadToVersion(version: string): boolean {
    try {
        if (sessionStorage.getItem(RELOADED_KEY) === version) return false;
        sessionStorage.setItem(RELOADED_KEY, version);
    } catch {
        // 적어 둘 수 없으면 되풀이를 막을 수 없으므로 하지 않는다
        return false;
    }
    window.location.reload();
    return true;
}
