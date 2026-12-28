import {
    addFormContact,
    deleteFormContact,
    formatPhone,
    isValidPhone,
    updateFormContact,
    type FormContact,
    type FormContactRole,
} from "../../lib/scheduleFormContacts";
import Input from "../common/Input";
import FormSavedListManager from "./FormSavedListManager";

type Draft = { name: string; phone: string };
const EMPTY: Draft = { name: "", phone: "" };
const isComplete = ({ name, phone }: Draft) => name.trim() !== "" && isValidPhone(phone);

function DraftFields({ value, onChange }: { value: Draft; onChange: (next: Draft) => void }) {
    return (
        <div className="grid grid-cols-[2fr_3fr] gap-2">
            <Input
                aria-label="이름"
                placeholder="이름"
                maxLength={20}
                autoComplete="off"
                value={value.name}
                onChange={(name) => onChange({ ...value, name })}
            />
            <Input
                type="tel"
                inputMode="tel"
                aria-label="번호"
                placeholder="번호"
                autoComplete="off"
                value={value.phone}
                onChange={(phone) => onChange({ ...value, phone: formatPhone(phone) })}
            />
        </div>
    );
}

type FormContactManagerProps = {
    /** 「담당자」 「감독」 */
    label: string;
    role: FormContactRole;
    contacts: FormContact[];
    onClose: () => void;
    onContactsChange: () => Promise<void>;
    /** 고치거나(after) 지웠을 때(null) 작성 중인 양식에도 알린다 */
    onContactEdited: (before: FormContact, after: Draft | null) => void;
};

/** 저장된 담당자 · 감독을 추가 · 수정 · 삭제하는 창 */
export default function FormContactManager({
    label,
    role,
    contacts,
    onClose,
    onContactsChange,
    onContactEdited,
}: FormContactManagerProps) {
    return (
        <FormSavedListManager
            label={label}
            items={contacts.filter((contact) => contact.role === role)}
            emptyDraft={EMPTY}
            toDraft={({ name, phone }) => ({ name, phone })}
            isComplete={isComplete}
            renderFields={(draft, onChange) => <DraftFields value={draft} onChange={onChange} />}
            renderItem={(contact) => (
                <>
                    <span className="break-all text-base font-semibold text-gray-900">
                        {contact.name}
                    </span>
                    <span className="text-sm text-gray-500">{contact.phone}</span>
                </>
            )}
            onAdd={({ name, phone }) => addFormContact(role, name, phone)}
            onUpdate={({ id }, { name, phone }) => updateFormContact(id, name, phone)}
            onRemove={({ id }) => deleteFormContact(id)}
            onReload={onContactsChange}
            onClose={onClose}
            onEdited={(before, after) =>
                onContactEdited(before, after && { ...after, name: after.name.trim() })
            }
        />
    );
}
