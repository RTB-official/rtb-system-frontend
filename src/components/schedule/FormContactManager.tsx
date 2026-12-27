import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
    addFormContact,
    deleteFormContact,
    formatPhone,
    isValidPhone,
    updateFormContact,
    type FormContact,
    type FormContactRole,
} from "../../lib/scheduleFormContacts";
import Button from "../common/Button";
import Input from "../common/Input";
import BaseModal from "../ui/BaseModal";
import { useToast } from "../ui/ToastProvider";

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
    const { showSuccess, showError } = useToast();
    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
    const [busy, setBusy] = useState(false);
    const [added, setAdded] = useState<Draft>(EMPTY);
    const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null);
    const [removingId, setRemovingId] = useState("");

    const saved = contacts.filter((contact) => contact.role === role);

    const reload = useCallback(async () => {
        setStatus("loading");
        try {
            await onContactsChange();
            setStatus("ready");
        } catch {
            setStatus("error");
        }
    }, [onContactsChange]);

    // 다른 사람이 고친 내용이 있을 수 있으므로 열 때마다 다시 불러온다
    useEffect(() => {
        void reload();
    }, [reload]);

    const run = async (task: () => Promise<void>, done: string, after: () => void) => {
        if (busy) return;
        setBusy(true);
        try {
            await task();
            after();
            showSuccess(done);
            await reload();
        } catch (err) {
            showError(err instanceof Error ? err.message : "연락처를 저장하지 못했습니다.");
            // 다른 사람이 먼저 고치거나 지웠을 수 있다. 적던 내용은 그대로 둔다
            await onContactsChange().catch(() => undefined);
        } finally {
            setBusy(false);
        }
    };

    const handleAdd = (event: FormEvent) => {
        event.preventDefault();
        if (!isComplete(added)) return;
        void run(
            () => addFormContact(role, added.name, added.phone),
            "추가했습니다.",
            () => setAdded(EMPTY)
        );
    };

    const handleEdit = (event: FormEvent, contact: FormContact) => {
        event.preventDefault();
        if (!editing || !isComplete(editing.draft)) return;
        const next = { name: editing.draft.name.trim(), phone: editing.draft.phone };
        void run(
            () => updateFormContact(contact.id, next.name, next.phone),
            "수정했습니다.",
            () => {
                onContactEdited(contact, next);
                setEditing(null);
            }
        );
    };

    const handleRemove = (contact: FormContact) =>
        void run(
            () => deleteFormContact(contact.id),
            "삭제했습니다.",
            () => {
                onContactEdited(contact, null);
                setRemovingId("");
            }
        );

    return (
        <BaseModal
            isOpen
            onClose={() => {
                if (!busy) onClose();
            }}
            title={`${label} 관리`}
            maxWidth="max-w-[520px]"
        >
            <div className="flex flex-col gap-4 p-1">
                <form onSubmit={handleAdd} className="flex flex-col gap-2">
                    <DraftFields value={added} onChange={setAdded} />
                    <Button type="submit" size="lg" fullWidth disabled={busy || !isComplete(added)}>
                        {label} 추가
                    </Button>
                </form>

                {status === "error" ? (
                    <div className="flex items-center gap-2 text-sm text-red-500">
                        불러오지 못했습니다.
                        <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>
                            다시 시도
                        </Button>
                    </div>
                ) : saved.length === 0 ? (
                    <p className="py-6 text-center text-sm text-gray-500">
                        {status === "loading" ? "불러오는 중..." : `저장된 ${label} 없음`}
                    </p>
                ) : (
                    <ul className="divide-y divide-gray-100 border-t border-gray-100">
                        {saved.map((contact) =>
                            editing?.id === contact.id ? (
                                <li key={contact.id} className="py-3">
                                    <form
                                        onSubmit={(event) => handleEdit(event, contact)}
                                        className="flex flex-col gap-2"
                                    >
                                        <DraftFields
                                            value={editing.draft}
                                            onChange={(draft) => setEditing({ id: contact.id, draft })}
                                        />
                                        <div className="flex justify-end gap-2">
                                            <Button
                                                type="button"
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() => setEditing(null)}
                                            >
                                                취소
                                            </Button>
                                            <Button
                                                type="submit"
                                                disabled={busy || !isComplete(editing.draft)}
                                            >
                                                저장
                                            </Button>
                                        </div>
                                    </form>
                                </li>
                            ) : (
                                <li key={contact.id} className="flex items-center gap-2 py-3">
                                    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
                                        <span className="break-all text-base font-semibold text-gray-900">
                                            {contact.name}
                                        </span>
                                        <span className="text-sm text-gray-500">{contact.phone}</span>
                                    </div>
                                    {removingId === contact.id ? (
                                        <>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() => setRemovingId("")}
                                            >
                                                취소
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="danger"
                                                disabled={busy}
                                                onClick={() => handleRemove(contact)}
                                            >
                                                삭제 확인
                                            </Button>
                                        </>
                                    ) : (
                                        <>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() => {
                                                    setRemovingId("");
                                                    setEditing({
                                                        id: contact.id,
                                                        draft: { name: contact.name, phone: contact.phone },
                                                    });
                                                }}
                                            >
                                                수정
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() => {
                                                    setEditing(null);
                                                    setRemovingId(contact.id);
                                                }}
                                            >
                                                삭제
                                            </Button>
                                        </>
                                    )}
                                </li>
                            )
                        )}
                    </ul>
                )}
            </div>
        </BaseModal>
    );
}
