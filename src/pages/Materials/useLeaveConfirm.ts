/**
 * 페이지에서 나가기 전에 묻는다.
 *
 * - F5 · Ctrl+R(맥은 ⌘R) 새로고침: 키를 가로채서 우리 확인창을 띄운다. 「새로고침」을 누르면 새로고침한다.
 * - 브라우저의 새로고침 버튼 · 탭 닫기: 페이지가 가로챌 수 없어서 브라우저 자체 확인창이 뜬다
 *   (문구는 브라우저가 정한다. 페이지를 한 번도 누르지 않았으면 브라우저가 창을 띄우지 않는다).
 * - 뒤로가기: 이 페이지 기록 위에 표시(GUARD_KEY) 한 칸을 더 쌓아 두고, 그 칸이 빠지면 확인창을 띄운다.
 *   「나가기」는 한 칸 더 뒤로 가고, 「머무르기」는 표시 칸을 다시 쌓는다.
 *
 * 모바일 이동 바구니처럼 이 페이지 안에서 기록을 쌓았다 빼는 경우는 묻지 않는다.
 * 그 칸들은 표시를 그대로 물려받으므로(mergeHistoryState), 빠진 뒤에도 표시가 남아 있으면 페이지 안이다.
 */
import { useCallback, useEffect, useRef, useState } from "react";

const GUARD_KEY = "__rtbLeaveGuard";

function hasGuard(state: unknown): boolean {
    return !!(state && typeof state === "object" && (state as Record<string, unknown>)[GUARD_KEY]);
}

function pushGuard() {
    const prev = window.history.state;
    const base =
        prev && typeof prev === "object" && !Array.isArray(prev)
            ? { ...(prev as Record<string, unknown>) }
            : {};
    base[GUARD_KEY] = 1;
    window.history.pushState(base, "", window.location.href);
}

export type LeaveKind = "back" | "reload";

function isReloadKey(e: KeyboardEvent): boolean {
    if (e.key === "F5") return true;
    return (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "r" || e.key === "R");
}

export function useLeaveConfirm() {
    const [kind, setKind] = useState<LeaveKind | null>(null);
    const open = kind !== null;
    const leavingRef = useRef(false);

    useEffect(() => {
        leavingRef.current = false;
        // 다른 페이지에서 뒤로 돌아와 이미 표시 칸에 있으면 더 쌓지 않는다
        if (!hasGuard(window.history.state)) pushGuard();

        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            // 확인창에서 「나가기」를 눌러 사이트 밖으로 나가는 중이면 또 묻지 않는다
            if (leavingRef.current) return;
            e.preventDefault();
            e.returnValue = "";
        };
        const onPopState = () => {
            if (leavingRef.current) return;
            // 표시가 남아 있으면 페이지 안에서 쌓은 칸이 빠진 것이다
            if (hasGuard(window.history.state)) return;
            setKind("back");
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (!isReloadKey(e)) return;
            e.preventDefault();
            setKind((prev) => prev ?? "reload");
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        window.addEventListener("popstate", onPopState);
        // 입력칸 · 다른 처리보다 먼저 받는다
        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            window.removeEventListener("beforeunload", onBeforeUnload);
            window.removeEventListener("popstate", onPopState);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, []);

    const leave = useCallback(() => {
        const current = kind;
        setKind(null);
        leavingRef.current = true;
        if (current === "reload") window.location.reload();
        else window.history.back();
    }, [kind]);

    const stay = useCallback(() => {
        const current = kind;
        setKind(null);
        // 뒤로가기로 빠진 표시 칸을 다시 쌓는다(새로고침은 칸이 그대로다)
        if (current === "back" && !hasGuard(window.history.state)) pushGuard();
    }, [kind]);

    return { open, kind, leave, stay };
}
