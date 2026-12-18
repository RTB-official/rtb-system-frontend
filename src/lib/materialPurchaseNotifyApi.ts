// 자재(구매·가공) > 알림 관리: 금액대별 알림 받는 공무팀 직원
// DB: supabase/migrations/20261218150000_material_purchase_notify_recipients.sql (공무팀 admin 만)
import { supabase } from "./supabase";
import { ROLE_ORDER } from "../pages/Members/constants";

export type NotifyTier = "mid" | "high";

export const NOTIFY_TIER_LABEL: Record<NotifyTier, string> = {
    mid: "10만 원 초과 ~ 30만 원 미만",
    high: "30만 원 이상",
};

export type GongmuMember = {
    id: string;
    name: string;
    email: string;
    position: string;
    phone: string;
};

export class NotifySetupMissingError extends Error {}

function toError(error: { code?: string; message?: string } | null, fallback: string): Error {
    if (error?.code === "42P01" || error?.code === "PGRST205") {
        return new NotifySetupMissingError("알림 관리 기능이 아직 DB에 적용되지 않았습니다.");
    }
    if (error?.code === "42501") return new Error("알림 받는 사람을 바꿀 권한이 없습니다.");
    return new Error(error?.message || fallback);
}

/** 공무팀 직원. 직급 높은 순 → 이름순 */
export async function fetchGongmuMembers(): Promise<GongmuMember[]> {
    const { data, error } = await supabase
        .from("profiles")
        .select("id, name, username, email, position, phone_number")
        .eq("department", "공무팀");
    if (error) throw toError(error, "공무팀 직원 목록을 불러오지 못했습니다.");
    return (data ?? [])
        .map((p) => ({
            id: p.id as string,
            name: ((p.name as string | null) || (p.username as string | null) || "").trim(),
            email: (p.email as string | null) ?? "",
            position: ((p.position as string | null) ?? "").trim(),
            phone: ((p.phone_number as string | null) ?? "").trim(),
        }))
        .sort(
            (a, b) =>
                (ROLE_ORDER[a.position] ?? 999) - (ROLE_ORDER[b.position] ?? 999) ||
                a.name.localeCompare(b.name, "ko")
        );
}

/** 금액대별 받는 사람 id */
export async function fetchNotifyRecipients(): Promise<Record<NotifyTier, Set<string>>> {
    const { data, error } = await supabase
        .from("material_purchase_notify_recipients")
        .select("tier, user_id");
    if (error) throw toError(error, "알림 받는 사람을 불러오지 못했습니다.");
    const out: Record<NotifyTier, Set<string>> = { mid: new Set(), high: new Set() };
    for (const row of data ?? []) {
        const tier = row.tier as NotifyTier;
        if (tier in out) out[tier].add(row.user_id as string);
    }
    return out;
}

export async function addNotifyRecipient(tier: NotifyTier, userId: string): Promise<void> {
    const { error } = await supabase
        .from("material_purchase_notify_recipients")
        .insert({ tier, user_id: userId });
    // 이미 들어 있으면(다른 창에서 먼저 넣음) 원하는 상태와 같으니 성공으로 본다
    if (error && error.code !== "23505") throw toError(error, "알림 받는 사람을 넣지 못했습니다.");
}

export async function removeNotifyRecipient(tier: NotifyTier, userId: string): Promise<void> {
    const { error } = await supabase
        .from("material_purchase_notify_recipients")
        .delete()
        .eq("tier", tier)
        .eq("user_id", userId);
    if (error) throw toError(error, "알림 받는 사람을 빼지 못했습니다.");
}
