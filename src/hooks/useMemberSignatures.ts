import { useEffect, useRef, useState } from "react";
import { fetchMemberSignature } from "../lib/formSignature";
import type { MemberSignatureState } from "./useMemberSignature";

const LOADING: MemberSignatureState = { status: "loading", signature: null };
const IDLE: MemberSignatureState = { status: "idle", signature: null };

/** 여러 직원이 등록한 서명. 한 번 불러온 서명은 다시 불러오지 않는다. */
export function useMemberSignatures(memberIds: string[]) {
    const [states, setStates] = useState<Record<string, MemberSignatureState>>({});
    const requestedRef = useRef(new Set<string>());
    const urlsRef = useRef<string[]>([]);
    const aliveRef = useRef(true);

    const load = async (id: string) => {
        requestedRef.current.add(id);
        setStates((prev) => ({ ...prev, [id]: LOADING }));
        let state: MemberSignatureState;
        try {
            const signature = await fetchMemberSignature(id);
            if (signature?.kind === "image") {
                if (!aliveRef.current) {
                    URL.revokeObjectURL(signature.url);
                    return;
                }
                urlsRef.current.push(signature.url);
            }
            state = { status: signature ? "ready" : "none", signature };
        } catch (err) {
            console.error("서명 불러오기 실패:", err);
            state = { status: "error", signature: null };
        }
        if (aliveRef.current) setStates((prev) => ({ ...prev, [id]: state }));
    };

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
            urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
            urlsRef.current = [];
        };
    }, []);

    const key = memberIds.filter(Boolean).join(",");
    useEffect(() => {
        for (const id of key.split(",")) {
            if (id && !requestedRef.current.has(id)) void load(id);
        }
    }, [key]);

    return {
        get: (id: string): MemberSignatureState => (id ? (states[id] ?? LOADING) : IDLE),
        retry: (id: string) => void load(id),
    };
}
