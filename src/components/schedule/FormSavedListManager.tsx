import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Button from "../common/Button";
import BaseModal from "../ui/BaseModal";
import { useToast } from "../ui/ToastProvider";

type FormSavedListManagerProps<T extends { id: string }, D> = {
    /** 「담당자」 「감독」 「승선자」 */
    label: string;
    items: T[];
    emptyDraft: D;
    toDraft: (item: T) => D;
    isComplete: (draft: D) => boolean;
    renderFields: (draft: D, onChange: (next: D) => void) => ReactNode;
    renderItem: (item: T) => ReactNode;
    onAdd: (draft: D) => Promise<void>;
    onUpdate: (item: T, draft: D) => Promise<void>;
    onRemove: (item: T) => Promise<void>;
    onReload: () => Promise<void>;
    onClose: () => void;
    /** 고치거나(after) 지웠을 때(null) 작성 중인 양식에도 알린다 */
    onEdited?: (before: T, after: D | null) => void;
    maxWidth?: string;
};

/** 양식에 불러와 쓰려고 저장해 둔 사람을 추가 · 수정 · 삭제하는 창 */
export default function FormSavedListManager<T extends { id: string }, D>({
    label,
    items,
    emptyDraft,
    toDraft,
    isComplete,
    renderFields,
    renderItem,
    onAdd,
    onUpdate,
    onRemove,
    onReload,
    onClose,
    onEdited,
    maxWidth = "max-w-[520px]",
}: FormSavedListManagerProps<T, D>) {
    const { showSuccess, showError } = useToast();
    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
    const [busy, setBusy] = useState(false);
    const [added, setAdded] = useState(emptyDraft);
    const [editing, setEditing] = useState<{ id: string; draft: D } | null>(null);
    const [removingId, setRemovingId] = useState("");

    const reload = useCallback(async () => {
        setStatus("loading");
        try {
            await onReload();
            setStatus("ready");
        } catch {
            setStatus("error");
        }
    }, [onReload]);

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
            showError(err instanceof Error ? err.message : `${label} 정보를 저장하지 못했습니다.`);
            // 다른 사람이 먼저 고치거나 지웠을 수 있다. 적던 내용은 그대로 둔다
            await onReload().catch(() => undefined);
        } finally {
            setBusy(false);
        }
    };

    const handleAdd = (event: FormEvent) => {
        event.preventDefault();
        if (!isComplete(added)) return;
        void run(
            () => onAdd(added),
            "추가했습니다.",
            () => setAdded(emptyDraft)
        );
    };

    const handleEdit = (event: FormEvent, item: T) => {
        event.preventDefault();
        if (!editing || !isComplete(editing.draft)) return;
        const { draft } = editing;
        void run(
            () => onUpdate(item, draft),
            "수정했습니다.",
            () => {
                onEdited?.(item, draft);
                setEditing(null);
            }
        );
    };

    const handleRemove = (item: T) =>
        void run(
            () => onRemove(item),
            "삭제했습니다.",
            () => {
                onEdited?.(item, null);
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
            maxWidth={maxWidth}
        >
            <div className="flex flex-col gap-4 p-1">
                <form onSubmit={handleAdd} className="flex flex-col gap-2">
                    {renderFields(added, setAdded)}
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
                ) : items.length === 0 ? (
                    <p className="py-6 text-center text-sm text-gray-500">
                        {status === "loading" ? "불러오는 중..." : `저장된 ${label} 없음`}
                    </p>
                ) : (
                    <ul className="divide-y divide-gray-100 border-t border-gray-100">
                        {items.map((item) =>
                            editing?.id === item.id ? (
                                <li key={item.id} className="py-3">
                                    <form
                                        onSubmit={(event) => handleEdit(event, item)}
                                        className="flex flex-col gap-2"
                                    >
                                        {renderFields(editing.draft, (draft) =>
                                            setEditing({ id: item.id, draft })
                                        )}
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
                                <li key={item.id} className="flex items-center gap-2 py-3">
                                    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
                                        {renderItem(item)}
                                    </div>
                                    {removingId === item.id ? (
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
                                                onClick={() => handleRemove(item)}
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
                                                        id: item.id,
                                                        draft: toDraft(item),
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
                                                    setRemovingId(item.id);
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
