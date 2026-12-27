import { useEffect, useMemo, useRef, useState } from "react";
import {
    createDrawnSignature,
    fetchMemberSignature,
    fitSignature,
    type FormSignature,
    type Point,
    type SignaturePlacement,
} from "../lib/formSignature";
import type { FormSignatureState } from "./useFormSignature";
import type { MemberSignatureState } from "./useMemberSignature";

export type PledgeSigner = {
    key: string;
    name: string;
    /** 이름이 같은 직원. 없으면 빈 값 */
    staffId: string;
    /** 이 사람의 서류에서 서명 자리가 내려간 만큼 (pt) */
    shift: number;
};

type PerSigner<T> = Record<string, { name: string } & T>;

const moveDown = (placement: SignaturePlacement, by: number): SignaturePlacement => ({
    ...placement,
    y: placement.y + by,
});

/** 여러 사람의 서명. 사람마다 등록된 서명을 불러오고, 고친 서명 · 자리도 따로 기억한다. */
export function usePledgeSignatures(
    signers: PledgeSigner[],
    staffReady: boolean,
    staffFailed: boolean,
    defaultBox: SignaturePlacement
) {
    const [registered, setRegistered] = useState<Record<string, MemberSignatureState>>({});
    const requestedRef = useRef(new Set<string>());
    const urlsRef = useRef<string[]>([]);
    const aliveRef = useRef(true);

    // 이름을 바꾸면 앞사람 것은 쓰지 않도록, 넣을 때의 이름을 함께 둔다
    const [custom, setCustom] = useState<PerSigner<{ signature: FormSignature }>>({});
    const [hidden, setHidden] = useState<PerSigner<object>>({});
    /** 직접 옮긴 자리. 출입목적이 한 줄일 때의 자리로 바꿔 둔다 */
    const [moved, setMoved] = useState<
        Record<string, { signature: FormSignature; placement: SignaturePlacement }>
    >({});
    const [drawingFor, setDrawingFor] = useState<{ key: string; name: string } | null>(null);
    const [strokes, setStrokes] = useState<Point[][]>([]);

    const load = (staffId: string) => {
        if (requestedRef.current.has(staffId)) return;
        requestedRef.current.add(staffId);
        const finish = (state: MemberSignatureState) => {
            if (aliveRef.current) setRegistered((prev) => ({ ...prev, [staffId]: state }));
        };
        fetchMemberSignature(staffId)
            .then((signature) => {
                if (signature?.kind === "image") {
                    if (!aliveRef.current) URL.revokeObjectURL(signature.url);
                    else urlsRef.current.push(signature.url);
                }
                finish({ status: signature ? "ready" : "none", signature });
            })
            .catch((err) => {
                console.error("서명 불러오기 실패:", err);
                finish({ status: "error", signature: null });
            });
    };

    const staffIds = useMemo(
        () => [...new Set(signers.map((signer) => signer.staffId).filter(Boolean))].join(" "),
        [signers]
    );
    useEffect(() => {
        for (const staffId of staffIds.split(" ")) if (staffId) load(staffId);
    }, [staffIds]);

    useEffect(() => {
        aliveRef.current = true;
        const requested = requestedRef.current;
        const urls = urlsRef.current;
        return () => {
            aliveRef.current = false;
            requested.clear();
            urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
        };
    }, []);

    const without = <T,>(items: Record<string, T>, key: string) =>
        Object.fromEntries(Object.entries(items).filter(([itemKey]) => itemKey !== key));

    const stateOf = (signer: PledgeSigner): FormSignatureState => {
        const { key, staffId, shift } = signer;
        const name = signer.name.trim();
        const own: MemberSignatureState = !staffId
            ? { status: "idle", signature: null }
            : (registered[staffId] ?? { status: "loading", signature: null });
        const customSignature = custom[key]?.name === name ? custom[key].signature : null;
        const isHidden = name !== "" && hidden[key]?.name === name;
        const drawing = drawingFor?.key === key && drawingFor.name === name;
        const source = customSignature ?? own.signature;
        const signature = isHidden ? null : source;
        const movedPlacement =
            signature && moved[key]?.signature === signature ? moved[key].placement : null;
        const placement = signature
            ? moveDown(movedPlacement ?? fitSignature(signature.aspect, defaultBox), shift)
            : null;
        const loading = name !== "" && (!staffReady || own.status === "loading") && !customSignature;

        const show = () => setHidden((prev) => without(prev, key));
        const resetPlacement = () => setMoved((prev) => without(prev, key));
        const changeCustom = (next: FormSignature | null) =>
            setCustom((prev) =>
                next ? { ...prev, [key]: { name, signature: next } } : without(prev, key)
            );
        const stopDrawing = () => {
            setDrawingFor(null);
            setStrokes([]);
        };

        return {
            leader: {
                leaderName: name,
                registered: {
                    ...own,
                    retry: () => {
                        requestedRef.current.delete(staffId);
                        setRegistered((prev) => without(prev, staffId));
                        load(staffId);
                    },
                },
                notRegistered:
                    name !== "" &&
                    staffReady &&
                    !staffFailed &&
                    (staffId === "" || own.status === "none"),
                isCustom: customSignature !== null,
                signature: source,
                loading,
                setCustom: changeCustom,
            },
            hidden: isHidden,
            drawing,
            strokes: drawing ? strokes : [],
            setStrokes,
            signature,
            placement,
            isMoved: movedPlacement !== null,
            loading: loading && !isHidden,
            placed: signature && placement ? { signature, placement } : null,
            move: (next) => {
                if (!signature) return;
                setMoved((prev) => ({
                    ...prev,
                    [key]: { signature, placement: moveDown(next, -shift) },
                }));
            },
            resetPlacement,
            startDrawing: () => {
                setStrokes([]);
                setDrawingFor({ key, name });
            },
            cancelDrawing: stopDrawing,
            finishDrawing: () => {
                const drawn = createDrawnSignature(strokes);
                if (!drawn) return;
                changeCustom(drawn.signature);
                setMoved((prev) => ({
                    ...prev,
                    [key]: {
                        signature: drawn.signature,
                        placement: moveDown(drawn.placement, -shift),
                    },
                }));
                show();
                stopDrawing();
            },
            setImage: (image) => {
                changeCustom(image);
                resetPlacement();
                show();
            },
            restoreRegistered: () => {
                changeCustom(null);
                resetPlacement();
                show();
            },
            show,
            hide: () => setHidden((prev) => ({ ...prev, [key]: { name } })),
        };
    };

    return { stateOf, drawing: drawingFor !== null };
}
