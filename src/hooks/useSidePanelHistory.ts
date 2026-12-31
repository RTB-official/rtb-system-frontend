import { useEffect, useRef } from "react";

const PANEL_KEY = "__rtbSidePanel";

type StackEntry = {
    id: string;
    href: string;
    close: () => void;
};

const stack: StackEntry[] = [];
let ignorePopCount = 0;
let listening = false;
let seq = 0;

function readState(): Record<string, unknown> {
    const prev = window.history.state;
    if (prev && typeof prev === "object" && !Array.isArray(prev)) {
        return { ...(prev as Record<string, unknown>) };
    }
    return {};
}

function currentPanelId(): string | null {
    const id = readState()[PANEL_KEY];
    return typeof id === "string" ? id : null;
}

function onPopState() {
    if (ignorePopCount > 0) {
        ignorePopCount -= 1;
        return;
    }
    const top = stack[stack.length - 1];
    if (!top) return;
    if (currentPanelId() === top.id) return;
    stack.pop();
    top.close();
}

function ensureListener() {
    if (listening) return;
    listening = true;
    window.addEventListener("popstate", onPopState);
}

function pushPanel(id: string, close: () => void) {
    stack.push({ id, href: window.location.href, close });
    const next = readState();
    next[PANEL_KEY] = id;
    window.history.pushState(next, "", window.location.href);
    ensureListener();
}

function releasePanel(id: string) {
    const index = stack.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const entry = stack[index];
    const isTop = index === stack.length - 1;
    stack.splice(index, 1);
    if (!isTop) return;
    if (window.location.href !== entry.href) return;
    if (currentPanelId() !== id) return;
    ignorePopCount += 1;
    window.history.back();
}

/** 사이드패널이 열린 동안 브라우저 뒤로가기가 페이지 대신 패널을 닫게 한다. */
export function useSidePanelHistory(isOpen: boolean, onClose: () => void) {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => {
        if (!isOpen) return;
        const id = `panel-${++seq}`;
        pushPanel(id, () => onCloseRef.current());
        return () => {
            queueMicrotask(() => releasePanel(id));
        };
    }, [isOpen]);
}
