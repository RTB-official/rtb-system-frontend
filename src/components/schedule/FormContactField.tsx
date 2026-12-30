import { useState } from "react";
import {
    formatPhone,
    isValidPhone,
    saveFormContact,
    type FormContact,
    type FormContactRole,
} from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import Input from "../common/Input";
import { useToast } from "../ui/ToastProvider";
import FormCombobox from "./FormCombobox";
import FormContactManager from "./FormContactManager";

type FormContactFieldProps = {
    /** 「담당자」 「감독」 */
    label: string;
    role: FormContactRole;
    name: string;
    phone: string;
    /** 사람마다 값이 다르다 */
    mixed: boolean;
    contacts: FormContact[];
    onNameChange: (name: string) => void;
    onPhoneChange: (phone: string) => void;
    /** 저장하거나 지운 뒤 목록을 다시 불러온다 */
    onContactsChange: () => Promise<void>;
    /** 관리 창에서 고치거나 지웠을 때 */
    onContactEdited: (before: FormContact, after: { name: string; phone: string } | null) => void;
};

/** 담당자 · 감독의 이름과 번호. 저장해 두고 이름으로 불러온다. */
export default function FormContactField({
    label,
    role,
    name,
    phone,
    mixed,
    contacts,
    onNameChange,
    onPhoneChange,
    onContactsChange,
    onContactEdited,
}: FormContactFieldProps) {
    const { showSuccess, showError } = useToast();
    const [busy, setBusy] = useState(false);
    const [managing, setManaging] = useState(false);

    const saved = contacts.filter((contact) => contact.role === role);
    const known = saved.find((contact) => contact.name === name.trim());
    const phoneOk = isValidPhone(phone);
    const canSave = name.trim() !== "" && phoneOk && known?.phone !== phone;

    const run = async (task: () => Promise<void>, done: string) => {
        setBusy(true);
        try {
            await task();
            await onContactsChange();
            showSuccess(done);
        } catch (err) {
            showError(err instanceof Error ? err.message : "연락처를 저장하지 못했습니다.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <FormCombobox
                label={label}
                value={name}
                placeholder={mixed ? "여러 값" : "이름 입력"}
                onChange={onNameChange}
                options={saved.map((contact) => ({
                    key: contact.id,
                    name: contact.name,
                    detail: contact.phone,
                }))}
                action={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`${label} 관리`}
                        onClick={() => setManaging(true)}
                    >
                        관리
                    </Button>
                }
                error={name.trim() || mixed ? undefined : `${label} 이름을 입력하세요.`}
            />
            <div className="flex items-start gap-2">
                <Input
                    type="tel"
                    inputMode="tel"
                    aria-label={`${label} 번호`}
                    value={phone}
                    placeholder={mixed ? "여러 값" : "번호 입력"}
                    onChange={(value) => onPhoneChange(formatPhone(value))}
                    error={phoneOk || mixed ? undefined : `${label} 번호를 입력하세요.`}
                />
                {canSave ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        loading={busy}
                        onClick={() =>
                            void run(
                                () => saveFormContact(role, name, phone),
                                `${label} 연락처를 저장했습니다.`
                            )
                        }
                    >
                        {known ? "번호 변경" : "저장"}
                    </Button>
                ) : null}
            </div>
            {managing ? (
                <FormContactManager
                    label={label}
                    role={role}
                    contacts={contacts}
                    onClose={() => setManaging(false)}
                    onContactsChange={onContactsChange}
                    onContactEdited={onContactEdited}
                />
            ) : null}
        </div>
    );
}
