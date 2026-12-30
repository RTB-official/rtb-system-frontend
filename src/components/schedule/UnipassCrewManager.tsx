import {
    DEFAULT_CREW_ADDRESS,
    addSavedCrew,
    deleteSavedCrew,
    isCompleteCrew,
    updateSavedCrew,
    type CrewInfo,
    type SavedCrew,
} from "../../lib/unipassCrew";
import Input from "../common/Input";
import FormSavedListManager from "./FormSavedListManager";
import UnipassCrewFields from "./UnipassCrewFields";

const EMPTY: CrewInfo = {
    name: "",
    isForeigner: false,
    idNumber: "",
    address: DEFAULT_CREW_ADDRESS,
    addressDetail: "",
};

type UnipassCrewManagerProps = {
    saved: SavedCrew[];
    onReload: () => Promise<void>;
    onClose: () => void;
};

/** 저장된 승선자를 추가 · 수정 · 삭제하는 창 */
export default function UnipassCrewManager({ saved, onReload, onClose }: UnipassCrewManagerProps) {
    return (
        <FormSavedListManager
            label="승선자"
            maxWidth="max-w-[680px]"
            items={saved}
            emptyDraft={EMPTY}
            toDraft={({ id: _id, ...crew }): CrewInfo => crew}
            isComplete={isCompleteCrew}
            renderFields={(draft, onChange) => (
                <UnipassCrewFields
                    value={draft}
                    showErrors={false}
                    onChange={(change) =>
                        onChange({
                            ...draft,
                            // 구분을 바꾸면 생년월일이 여권번호 칸에 남지 않게 비운다
                            ...("isForeigner" in change ? { idNumber: "" } : {}),
                            ...change,
                        })
                    }
                    nameField={
                        <Input
                            label="이름"
                            aria-label="이름"
                            autoComplete="off"
                            maxLength={40}
                            value={draft.name}
                            onChange={(name) => onChange({ ...draft, name })}
                        />
                    }
                />
            )}
            renderItem={(crew) => (
                <>
                    <span className="break-all text-base font-semibold text-gray-900">
                        {crew.name}
                    </span>
                    <span className="text-sm text-gray-500">
                        {crew.isForeigner ? "외국인" : "내국인"} · {crew.idNumber}
                    </span>
                    <span className="w-full break-all text-sm text-gray-500">
                        {[crew.address, crew.addressDetail].filter(Boolean).join(" ")}
                    </span>
                </>
            )}
            onAdd={addSavedCrew}
            onUpdate={({ id }, crew) => updateSavedCrew(id, crew)}
            onRemove={({ id }) => deleteSavedCrew(id)}
            onReload={onReload}
            onClose={onClose}
        />
    );
}
