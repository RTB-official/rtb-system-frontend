import { useEffect, useState } from "react";
import { fetchMemberSignature, type FormSignature } from "../lib/formSignature";

export type MemberSignatureState = {
    status: "idle" | "loading" | "ready" | "none" | "error";
    signature: FormSignature | null;
};

const IDLE: MemberSignatureState = { status: "idle", signature: null };

/** 직원이 등록한 서명을 불러온다. 사람이 바뀌면 다시 불러온다. */
export function useMemberSignature(memberId: string): MemberSignatureState & { retry: () => void } {
    const [attempt, setAttempt] = useState(0);
    const requestKey = `${memberId}#${attempt}`;
    const [loaded, setLoaded] = useState<{ key: string; state: MemberSignatureState } | null>(null);

    useEffect(() => {
        if (!memberId) return;
        let cancelled = false;
        let url: string | null = null;
        fetchMemberSignature(memberId)
            .then((signature) => {
                if (signature?.kind === "image") url = signature.url;
                if (cancelled) {
                    if (url) URL.revokeObjectURL(url);
                    return;
                }
                setLoaded({
                    key: requestKey,
                    state: { status: signature ? "ready" : "none", signature },
                });
            })
            .catch((err) => {
                console.error("서명 불러오기 실패:", err);
                if (!cancelled) {
                    setLoaded({ key: requestKey, state: { status: "error", signature: null } });
                }
            });
        return () => {
            cancelled = true;
            if (url) URL.revokeObjectURL(url);
        };
    }, [memberId, requestKey]);

    // 이전 사람의 서명이 잠깐이라도 남지 않도록, 지금 요청의 결과일 때만 돌려준다
    const state: MemberSignatureState = !memberId
        ? IDLE
        : loaded?.key === requestKey
          ? loaded.state
          : { status: "loading", signature: null };

    return { ...state, retry: () => setAttempt((prev) => prev + 1) };
}
