import { useState } from "react";
import { getScheduleTeamNames, type ScheduleFormRow } from "../components/schedule/scheduleFormHandoff";
import { RISK_CEO_NAME, RISK_WORKER_COUNT } from "../lib/hyundaiRiskSheet";
import type { FormSignature } from "../lib/formSignature";
import type { LeaderSignature } from "./useFormSignature";
import type { FormStaff } from "./useFormStaff";
import type { MemberSignatureState } from "./useMemberSignature";
import { useMemberSignatures } from "./useMemberSignatures";

/** 작성자의 기본값 */
const DEFAULT_WRITER = "고두형";

type SignerDraft = {
    name: string;
    /** 직접 쓰거나 이미지로 넣은 서명 */
    custom: FormSignature | null;
    hidden: boolean;
};

export type RiskSigner = {
    name: string;
    signature: FormSignature | null;
    registered: MemberSignatureState;
    /** 등록된 서명이 아니라 직접 쓰거나 이미지로 넣은 서명 */
    isCustom: boolean;
    setName: (name: string) => void;
    setCustom: (signature: FormSignature) => void;
    restoreRegistered: () => void;
    remove: () => void;
    retry: () => void;
};

const newDraft = (name: string): SignerDraft => ({ name, custom: null, hidden: false });

/** 위험성평가에 서명하는 사람들: 작업자 10칸 · 작성자 · 대표이사 */
export function useRiskSigners(
    row: ScheduleFormRow | null,
    staff: FormStaff,
    leader: LeaderSignature
) {
    const [drafts, setDrafts] = useState<SignerDraft[]>(() => {
        const names = getScheduleTeamNames(row?.teamMember ?? "");
        return [
            ...Array.from({ length: RISK_WORKER_COUNT }, (_, index) => names[index] ?? ""),
            DEFAULT_WRITER,
            RISK_CEO_NAME,
        ].map(newDraft);
    });
    const ids = drafts.map((draft) => staff.idOf(draft.name));
    const signatures = useMemberSignatures(ids);

    const signers = drafts.map((draft, index): RiskSigner => {
        const name = draft.name.trim();
        const registered: MemberSignatureState =
            name && !staff.loaded
                ? { status: "loading", signature: null }
                : signatures.get(ids[index]);
        // 다른 양식에서 책임자의 서명을 직접 넣었으면 여기에도 쓴다
        const custom =
            draft.custom ?? (leader.isCustom && leader.leaderName === name ? leader.signature : null);
        const update = (change: Partial<SignerDraft>) =>
            setDrafts((prev) => prev.map((item, i) => (i === index ? { ...item, ...change } : item)));
        return {
            name: draft.name,
            signature: !name || draft.hidden ? null : (custom ?? registered.signature),
            registered,
            isCustom: custom !== null && custom !== registered.signature,
            // 사람이 바뀌면 앞사람의 서명은 쓰지 않는다
            setName: (next) => update(newDraft(next)),
            setCustom: (signature) => update({ custom: signature, hidden: false }),
            restoreRegistered: () => update({ custom: registered.signature, hidden: false }),
            remove: () => update({ hidden: true }),
            retry: () => signatures.retry(ids[index]),
        };
    });

    return {
        workers: signers.slice(0, RISK_WORKER_COUNT),
        writer: signers[RISK_WORKER_COUNT],
        ceo: signers[RISK_WORKER_COUNT + 1],
        loading: signers.some(
            (signer) => signer.registered.status === "loading" && !signer.signature
        ),
    };
}
