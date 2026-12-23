// 자재(구매·가공) > 알림 관리. 금액대 · 긴급 구매별로 알림을 받을 공무팀 직원을 넣고 빼고, 지금 쓰는 기기를 등록한다
// 공무팀 admin 만 쓸 수 있다. 그 밖의 사람이 주소로 들어오면 목록으로 돌려보낸다 (DB 도 같은 기준으로 막는다)
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import Tabs from "../../components/common/Tabs";
import Avatar from "../../components/common/Avatar";
import { useToast } from "../../components/ui/ToastProvider";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import { useAuth } from "../../store/auth";
import { PATHS } from "../../utils/paths";
import { canUseCorporateCard as isGongmuAdmin } from "../../utils/corporateCard";
import {
    addNotifyRecipient,
    fetchGongmuMembers,
    fetchNotifyRecipients,
    NOTIFY_TIER_LABEL,
    NotifySetupMissingError,
    removeNotifyRecipient,
    type GongmuMember,
    type NotifyTier,
} from "../../lib/materialPurchaseNotifyApi";
import { fetchGongmuPushDevices } from "../../lib/webPush";
import NotifyThisDevice from "./NotifyThisDevice";

const TIERS: NotifyTier[] = ["mid", "high", "urgent"];

export default function MaterialNotifySettingsPage() {
    const { profile } = useAuth();
    // profile 을 읽기 전에는 판단하지 않는다 (로그인 직후 잠깐 비어 있다)
    if (!profile) return null;
    if (!isGongmuAdmin(profile.role === "admin", profile.department)) {
        return <Navigate to={PATHS.materialsList} replace />;
    }
    return <NotifySettingsScreen />;
}

type LoadState = "loading" | "ready" | "error" | "missing";

function NotifySettingsScreen() {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const { showError } = useToast();
    const [tier, setTier] = useState<NotifyTier>("mid");
    const [members, setMembers] = useState<GongmuMember[]>([]);
    const [recipients, setRecipients] = useState<Record<NotifyTier, Set<string>>>({
        mid: new Set(),
        high: new Set(),
        urgent: new Set(),
    });
    /** 직원별 등록 기기 이름. null 이면 불러오지 못한 것이라 「기기 없음」으로 말하지 않는다 */
    const [devices, setDevices] = useState<Map<string, string[]> | null>(null);
    const [state, setState] = useState<LoadState>("loading");
    const [error, setError] = useState("");
    /** 저장 중인 줄 (tier:userId) — 같은 줄을 연달아 눌러 요청이 엇갈리지 않게 */
    const [saving, setSaving] = useState<Set<string>>(new Set());

    const loadDevices = useCallback(async () => {
        try {
            const next = new Map<string, string[]>();
            for (const d of await fetchGongmuPushDevices()) {
                next.set(d.userId, [...(next.get(d.userId) ?? []), d.label]);
            }
            setDevices(next);
        } catch (err) {
            console.error(err);
            setDevices(null);
        }
    }, []);

    const load = useCallback(async () => {
        void loadDevices(); // 기기 목록이 안 와도 받는 사람은 고칠 수 있게 따로 부른다
        setState("loading");
        try {
            const [nextMembers, nextRecipients] = await Promise.all([
                fetchGongmuMembers(),
                fetchNotifyRecipients(),
            ]);
            setMembers(nextMembers);
            setRecipients(nextRecipients);
            setState("ready");
        } catch (err) {
            console.error(err);
            if (err instanceof NotifySetupMissingError) setState("missing");
            else {
                setError(err instanceof Error ? err.message : "불러오지 못했습니다.");
                setState("error");
            }
        }
    }, [loadDevices]);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        document.body.style.overflow = sidebarOpen ? "hidden" : "";
        return () => {
            document.body.style.overflow = "";
        };
    }, [sidebarOpen]);

    const toggle = async (userId: string) => {
        const key = `${tier}:${userId}`;
        if (saving.has(key)) return;
        const on = recipients[tier].has(userId);
        const apply = (next: boolean) =>
            setRecipients((prev) => {
                const set = new Set(prev[tier]);
                if (next) set.add(userId);
                else set.delete(userId);
                return { ...prev, [tier]: set };
            });
        apply(!on); // 먼저 바꿔 보여 주고, 실패하면 되돌린다
        setSaving((prev) => new Set(prev).add(key));
        try {
            if (on) await removeNotifyRecipient(tier, userId);
            else await addNotifyRecipient(tier, userId);
        } catch (err) {
            console.error(err);
            apply(on);
            showError({ message: err instanceof Error ? err.message : "저장하지 못했습니다." });
        } finally {
            setSaving((prev) => {
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
        }
    };

    // 공무팀에서 빠진 사람이 받는 사람으로 남아 있을 수 있어 목록에 있는 사람만 센다
    const memberIds = useMemo(() => new Set(members.map((m) => m.id)), [members]);
    const countOf = (t: NotifyTier) => [...recipients[t]].filter((id) => memberIds.has(id)).length;
    const tabItems = TIERS.map((t) => ({
        value: t,
        // \u00a0: 좁은 화면에서 사람 수만 다음 줄로 떨어지지 않게
        label: state === "ready" ? `${NOTIFY_TIER_LABEL[t]}\u00a0(${countOf(t)})` : NOTIFY_TIER_LABEL[t],
    }));

    return (
        <div className="flex h-screen overflow-hidden bg-white">
            {sidebarOpen ? (
                <div
                    className="fixed inset-0 z-20 bg-black/50 lg:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            ) : null}
            <div
                className={`fixed inset-y-0 left-0 z-30 h-screen w-[260px] max-w-[88vw] shrink-0 transform transition-transform duration-300 ease-in-out lg:static lg:max-w-none lg:w-[239px] ${
                    sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
                }`}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>

            <div className="flex h-screen w-full min-w-0 flex-1 flex-col overflow-hidden">
                <Header title="자재(구매·가공) · 알림 관리" onMenuClick={() => setSidebarOpen(true)} />

                <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6 md:py-6 lg:px-9 lg:py-9">
                    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
                        <NotifyThisDevice onChanged={() => void loadDevices()} />

                        <Tabs
                            items={tabItems}
                            value={tier}
                            onChange={(v) => setTier(v as NotifyTier)}
                            className="break-keep"
                        />

                        {state === "loading" ? (
                            <Notice>불러오는 중...</Notice>
                        ) : state === "missing" ? (
                            <Notice>알림 관리 기능이 아직 DB에 적용되지 않았습니다.</Notice>
                        ) : state === "error" ? (
                            <Notice>
                                <p>{error}</p>
                                <button
                                    type="button"
                                    onClick={() => void load()}
                                    className="mt-3 text-sm font-medium text-gray-900 underline"
                                >
                                    다시 불러오기
                                </button>
                            </Notice>
                        ) : members.length === 0 ? (
                            <Notice>공무팀 직원이 없습니다.</Notice>
                        ) : (
                            <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200">
                                {members.map((m) => {
                                    const on = recipients[tier].has(m.id);
                                    const busy = saving.has(`${tier}:${m.id}`);
                                    const labels = devices?.get(m.id) ?? [];
                                    return (
                                        <li key={m.id}>
                                            {/* 줄 전체가 스위치 (작은 스위치만 눌리지 않게) */}
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={on}
                                                aria-label={`${m.name} ${NOTIFY_TIER_LABEL[tier]} 알림 받기`}
                                                disabled={busy}
                                                onClick={() => void toggle(m.id)}
                                                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 disabled:cursor-wait"
                                            >
                                                <Avatar email={m.email} size={36} position={m.position} />
                                                <div className="min-w-0 flex-1">
                                                    <p className="truncate text-sm font-medium text-gray-900">
                                                        {m.name}
                                                        {m.position ? (
                                                            <span className="ml-1.5 font-normal text-gray-500">
                                                                {m.position}
                                                            </span>
                                                        ) : null}
                                                    </p>
                                                    {devices ? (
                                                        <p
                                                            className={`mt-0.5 text-xs ${
                                                                on && labels.length === 0
                                                                    ? "text-orange-600"
                                                                    : "text-gray-500"
                                                            }`}
                                                        >
                                                            {labels.length > 0
                                                                ? [...new Set(labels)].join(", ")
                                                                : "등록된 기기 없음"}
                                                        </p>
                                                    ) : null}
                                                </div>
                                                <span
                                                    aria-hidden
                                                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                                                        on ? "bg-gray-900" : "bg-gray-200"
                                                    }`}
                                                >
                                                    <span
                                                        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                                                            on ? "translate-x-[22px]" : "translate-x-0.5"
                                                        }`}
                                                    />
                                                </span>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

function Notice({ children }: { children: ReactNode }) {
    return (
        <div className="rounded-2xl border border-gray-200 px-4 py-14 text-center text-sm text-gray-500">
            {children}
        </div>
    );
}
