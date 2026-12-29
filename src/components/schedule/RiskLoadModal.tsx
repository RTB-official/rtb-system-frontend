import { useEffect, useMemo, useState } from "react";
import {
    deleteRiskBody,
    fetchRiskBodies,
    fetchRiskLibrary,
    type RiskLibraryEntry,
    type RiskLibraryKind,
} from "../../lib/riskAssessmentApi";
import type { RiskBody } from "../../lib/riskBody";
import { searchRiskLibrary } from "../../lib/riskLibrarySearch";
import Button from "../common/Button";
import Input from "../common/Input";
import Tabs from "../common/Tabs";
import BaseModal from "../ui/BaseModal";
import ConfirmDialog from "../ui/ConfirmDialog";
import { useToast } from "../ui/ToastProvider";
import { RiskDeleteButton } from "./RiskBodyFields";

const TABS = [
    { value: "snapshot", label: "저장된 양식" },
    { value: "work", label: "작업" },
];

const SEARCH_DEBOUNCE_MS = 300;
/** 항목마다 보여 주는 찾은 글의 수. 더 있으면 ... 을 붙인다 */
const MAX_SHOWN_MATCHES = 2;

type RiskLoadModalProps = {
    /** 이미 적은 본문이 있는지. 양식을 불러오면 사라지므로 물어본다 */
    hasBody: boolean;
    onAddWorks: (works: RiskBody[]) => void;
    onReplace: (body: RiskBody) => void;
    onClose: () => void;
};

type Library = { kind: RiskLibraryKind; entries: RiskLibraryEntry[] | null; error: string };

const toMessage = (err: unknown) => (err instanceof Error ? err.message : "불러오지 못했습니다.");
const formatDate = (value: string) => new Date(value).toLocaleDateString("sv-SE");

/** 작업은 여러 개를 골라 본문에 더하고, 저장된 양식은 하나를 골라 본문을 바꾼다 */
export default function RiskLoadModal({
    hasBody,
    onAddWorks,
    onReplace,
    onClose,
}: RiskLoadModalProps) {
    const { showError, showSuccess } = useToast();
    const [kind, setKind] = useState<RiskLibraryKind>("snapshot");
    const [library, setLibrary] = useState<Library>({ kind: "snapshot", entries: null, error: "" });
    const [reloadKey, setReloadKey] = useState(0);
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    /** 고른 순서대로 더한다 */
    const [picked, setPicked] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [replacing, setReplacing] = useState(false);
    const [deleting, setDeleting] = useState<RiskLibraryEntry | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetchRiskLibrary(kind)
            .then((entries) => {
                if (!cancelled) setLibrary({ kind, entries, error: "" });
            })
            .catch((err) => {
                if (!cancelled) setLibrary({ kind, entries: null, error: toMessage(err) });
            });
        return () => {
            cancelled = true;
        };
    }, [kind, reloadKey]);

    useEffect(() => {
        const timer = window.setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [search]);

    const { entries, error } =
        library.kind === kind ? library : { entries: null, error: "" };
    const visible = useMemo(
        () => entries && searchRiskLibrary(entries, debouncedSearch),
        [entries, debouncedSearch]
    );
    const isWork = kind === "work";

    const changeKind = (next: string) => {
        setKind(next as RiskLibraryKind);
        setPicked([]);
        setSearch("");
        setDebouncedSearch("");
    };
    const togglePick = (id: string) =>
        setPicked((current) => {
            if (current.includes(id)) return current.filter((other) => other !== id);
            return isWork ? [...current, id] : [id];
        });

    const load = async () => {
        setReplacing(false);
        setLoading(true);
        try {
            const bodies = await fetchRiskBodies(kind, picked);
            if (isWork) onAddWorks(bodies);
            else onReplace(bodies[0]);
            onClose();
        } catch (err) {
            showError(toMessage(err));
            setLoading(false);
        }
    };

    const confirmDelete = async () => {
        if (!deleting) return;
        setLoading(true);
        try {
            await deleteRiskBody(kind, deleting.id);
            setPicked((current) => current.filter((id) => id !== deleting.id));
            setReloadKey((key) => key + 1);
            showSuccess("삭제했습니다.");
        } catch (err) {
            showError(toMessage(err));
        } finally {
            setLoading(false);
            setDeleting(null);
        }
    };

    // 확인창이 떠 있을 때 Esc 가 두 창을 함께 닫지 않게 한 번에 하나만 연다
    if (deleting) {
        return (
            <ConfirmDialog
                isOpen
                title={isWork ? "작업 삭제" : "저장된 양식 삭제"}
                message={`${deleting.name}\n\n삭제하시겠습니까? 되돌릴 수 없습니다.`}
                confirmText="삭제"
                isLoading={loading}
                onClose={() => setDeleting(null)}
                onConfirm={() => void confirmDelete()}
            />
        );
    }
    if (replacing) {
        return (
            <ConfirmDialog
                isOpen
                title="양식 불러오기"
                message="지금 작성한 본문이 사라지고 저장된 양식으로 바뀝니다. 불러오시겠습니까?"
                confirmText="불러오기"
                onClose={() => setReplacing(false)}
                onConfirm={() => void load()}
            />
        );
    }

    return (
        <BaseModal
            isOpen
            onClose={onClose}
            title="불러오기"
            maxWidth="max-w-[560px]"
            footer={
                <Button
                    type="button"
                    size="lg"
                    fullWidth
                    loading={loading}
                    disabled={picked.length === 0 || loading}
                    onClick={() => (!isWork && hasBody ? setReplacing(true) : void load())}
                >
                    {!isWork
                        ? "양식 불러오기"
                        : picked.length > 1
                          ? `작업 ${picked.length}개 추가`
                          : "작업 추가"}
                </Button>
            }
        >
            <div className="flex flex-col gap-3">
                <Tabs items={TABS} value={kind} onChange={changeKind} />
                <Input
                    value={search}
                    onChange={setSearch}
                    placeholder="이름 · 내용 검색"
                    aria-label="이름 · 내용 검색"
                    autoComplete="off"
                />
                {error ? (
                    <div className="flex flex-col items-center gap-3 py-10 text-center text-sm text-gray-500">
                        <p role="alert">{error}</p>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setReloadKey((key) => key + 1)}
                        >
                            다시 시도
                        </Button>
                    </div>
                ) : !visible ? (
                    <p className="py-10 text-center text-sm text-gray-500">불러오는 중</p>
                ) : visible.length === 0 ? (
                    <p className="py-10 text-center text-sm text-gray-500">
                        {debouncedSearch.trim()
                            ? "검색 결과가 없습니다."
                            : isWork
                              ? "저장된 작업이 없습니다."
                              : "저장된 양식이 없습니다."}
                    </p>
                ) : (
                    <ul className="flex flex-col gap-1">
                        {visible.map(({ entry, matches }) => (
                            <li key={entry.id} className="flex items-center gap-1">
                                <label
                                    className={`flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors ${
                                        picked.includes(entry.id)
                                            ? "border-blue-500 bg-blue-50 text-gray-900"
                                            : "border-gray-200 text-gray-700 hover:bg-gray-50"
                                    }`}
                                >
                                    <input
                                        type={isWork ? "checkbox" : "radio"}
                                        name="risk-library"
                                        checked={picked.includes(entry.id)}
                                        onChange={() => togglePick(entry.id)}
                                        className="h-4 w-4 shrink-0 accent-blue-600"
                                    />
                                    <span className="min-w-0 flex-1 break-words">
                                        {entry.name}
                                        {matches.slice(0, MAX_SHOWN_MATCHES).map(({ label, text }) => (
                                            <span
                                                key={`${label}-${text}`}
                                                className="mt-0.5 block text-xs text-gray-500"
                                            >
                                                {label}: {text}
                                            </span>
                                        ))}
                                        {matches.length > MAX_SHOWN_MATCHES ? (
                                            <span className="block text-xs text-gray-500">...</span>
                                        ) : null}
                                    </span>
                                    {isWork ? null : (
                                        <span className="shrink-0 text-xs tabular-nums text-gray-500">
                                            {formatDate(entry.updatedAt)}
                                        </span>
                                    )}
                                </label>
                                <RiskDeleteButton
                                    label={entry.name}
                                    onClick={() => setDeleting(entry)}
                                />
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </BaseModal>
    );
}
