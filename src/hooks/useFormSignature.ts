import { useState } from "react";
import {
    createDrawnSignature,
    fitSignature,
    type FormSignature,
    type Point,
    type SignaturePlacement,
} from "../lib/formSignature";
import type { ScheduleFormLeader } from "./useScheduleFormLeader";
import { useMemberSignature } from "./useMemberSignature";

export type LeaderSignature = ReturnType<typeof useLeaderSignature>;
export type FormSignatureState = ReturnType<typeof useFormSignature>;

/** 책임자의 서명: 등록된 서명, 불러온 이미지, 직접 그린 서명. 여러 양식이 함께 쓴다. */
export function useLeaderSignature(leader: ScheduleFormLeader) {
    const leaderName = leader.name.trim();
    const registered = useMemberSignature(leader.id);
    const [custom, setCustom] = useState<{ leaderName: string; signature: FormSignature } | null>(
        null
    );
    // 책임자를 바꾸면 앞사람의 서명은 쓰지 않는다
    const customSignature = custom?.leaderName === leaderName ? custom.signature : null;

    return {
        leaderName,
        registered,
        /** 직원 명단에 없는 이름이거나, 있어도 등록한 서명이 없다 */
        notRegistered:
            leaderName !== "" &&
            leader.staff.loaded &&
            !leader.staff.failed &&
            (leader.id === "" || registered.status === "none"),
        /** 직접 그렸거나 이미지로 불러온 서명 */
        isCustom: customSignature !== null,
        signature: customSignature ?? registered.signature,
        loading:
            leaderName !== "" &&
            (!leader.staff.loaded || registered.status === "loading") &&
            !customSignature,
        setCustom: (signature: FormSignature | null) =>
            setCustom(signature ? { leaderName, signature } : null),
    };
}

/** 양식 하나에서의 서명 자리 · 빼기 · 그리기 */
export function useFormSignature(leader: LeaderSignature, defaultBox: SignaturePlacement) {
    const { leaderName } = leader;
    const [hiddenFor, setHiddenFor] = useState<string | null>(null);
    const [drawingFor, setDrawingFor] = useState<string | null>(null);
    const [strokes, setStrokes] = useState<Point[][]>([]);
    /** 직접 옮긴 자리. 옮긴 그 서명일 때만 쓴다 */
    const [moved, setMoved] = useState<{
        signature: FormSignature;
        placement: SignaturePlacement;
    } | null>(null);

    const hidden = leaderName !== "" && hiddenFor === leaderName;
    const drawing = leaderName !== "" && drawingFor === leaderName;
    const signature = hidden ? null : leader.signature;
    const movedPlacement = signature && moved?.signature === signature ? moved.placement : null;
    const placement = signature
        ? (movedPlacement ?? fitSignature(signature.aspect, defaultBox))
        : null;

    return {
        leader,
        hidden,
        drawing,
        strokes,
        setStrokes,
        signature,
        placement,
        isMoved: movedPlacement !== null,
        loading: leader.loading && !hidden,
        placed: signature && placement ? { signature, placement } : null,
        move: (next: SignaturePlacement) => {
            if (signature) setMoved({ signature, placement: next });
        },
        resetPlacement: () => setMoved(null),
        startDrawing: () => {
            setStrokes([]);
            setDrawingFor(leaderName);
        },
        cancelDrawing: () => {
            setDrawingFor(null);
            setStrokes([]);
        },
        finishDrawing: () => {
            const drawn = createDrawnSignature(strokes);
            if (!drawn) return;
            leader.setCustom(drawn.signature);
            setMoved(drawn);
            setHiddenFor(null);
            setDrawingFor(null);
            setStrokes([]);
        },
        setImage: (image: FormSignature) => {
            leader.setCustom(image);
            setMoved(null);
            setHiddenFor(null);
        },
        restoreRegistered: () => {
            leader.setCustom(null);
            setMoved(null);
            setHiddenFor(null);
        },
        show: () => setHiddenFor(null),
        hide: () => setHiddenFor(leaderName),
    };
}
