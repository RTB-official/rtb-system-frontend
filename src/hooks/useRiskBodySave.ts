import { useState } from "react";
import { useToast } from "../components/ui/ToastProvider";
import {
    overwriteRiskBody,
    saveNewRiskBody,
    type RiskLibraryKind,
} from "../lib/riskAssessmentApi";
import { toStoredRiskBody, type RiskBody } from "../lib/riskBody";

type SaveRequest = { kind: RiskLibraryKind; name: string; body: RiskBody };

const SAVED_MESSAGE: Record<RiskLibraryKind, string> = {
    work: "작업을 저장했습니다.",
    snapshot: "양식을 저장했습니다.",
};

/** 이름이 같은 것이 이미 있으면 conflict 에 담아 두고, 확인을 받은 뒤 덮어쓴다 */
export function useRiskBodySave() {
    const { showError, showSuccess } = useToast();
    const [saving, setSaving] = useState(false);
    const [conflict, setConflict] = useState<SaveRequest | null>(null);

    const run = async (request: SaveRequest, overwrite: boolean): Promise<boolean> => {
        const { kind, name, body } = request;
        setSaving(true);
        try {
            const content = toStoredRiskBody(body);
            if (overwrite) {
                await overwriteRiskBody(kind, name, content);
            } else if (!(await saveNewRiskBody(kind, name, content))) {
                setConflict(request);
                return false;
            }
            setConflict(null);
            showSuccess(SAVED_MESSAGE[kind]);
            return true;
        } catch (err) {
            showError(err instanceof Error ? err.message : "저장하지 못했습니다.");
            return false;
        } finally {
            setSaving(false);
        }
    };

    return {
        saving,
        conflict,
        /** 저장했으면 true */
        save: (request: SaveRequest) => run(request, false),
        overwrite: async () => (conflict ? run(conflict, true) : false),
        cancelOverwrite: () => setConflict(null),
    };
}
