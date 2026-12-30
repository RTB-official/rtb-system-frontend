import { supabase } from "../../lib/supabase";

export type PortSafetyAccount = {
    loginId: string;
    password: string;
};

const accountCache = new Map<string, PortSafetyAccount>();
let listPromise: Promise<void> | null = null;
let accountsReady = false;
const EMPTY_ACCOUNT: PortSafetyAccount = { loginId: "", password: "" };

function toAccount(row?: {
    portal_login_id?: string | null;
    portal_password?: string | null;
} | null): PortSafetyAccount {
    return {
        loginId: row?.portal_login_id ?? "",
        password: row?.portal_password ?? "",
    };
}

export function getCachedPortSafetyAccount(userId: string): PortSafetyAccount | null {
    const cached = accountCache.get(userId);
    if (cached) return cached;
    return accountsReady ? EMPTY_ACCOUNT : null;
}

export function rememberPortSafetyAccount(userId: string, account: PortSafetyAccount) {
    accountCache.set(userId, account);
}

export async function prefetchPortSafetyAccounts(): Promise<void> {
    if (listPromise) return listPromise;

    listPromise = (async () => {
        const { data, error } = await supabase.rpc("list_port_safety_accounts");
        if (error) throw error;
        const rows = (Array.isArray(data) ? data : []) as Array<{
            user_id?: string | null;
            portal_login_id?: string | null;
            portal_password?: string | null;
        }>;
        for (const row of rows) {
            if (!row.user_id) continue;
            accountCache.set(row.user_id, toAccount(row));
        }
        accountsReady = true;
    })().finally(() => {
        listPromise = null;
    });

    return listPromise;
}

export async function getPortSafetyAccount(userId: string): Promise<PortSafetyAccount> {
    const cached = getCachedPortSafetyAccount(userId);
    if (cached) return cached;

    const { data, error } = await supabase.rpc("get_port_safety_account", {
        p_user_id: userId,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    const account = toAccount(row);
    accountCache.set(userId, account);
    return account;
}

export async function savePortSafetyAccount(
    userId: string,
    loginId: string,
    password: string
): Promise<void> {
    const { error } = await supabase.rpc("save_port_safety_account", {
        p_user_id: userId,
        p_login_id: loginId,
        p_password: password,
    });
    if (error) throw error;

    const previous = accountCache.get(userId);
    accountCache.set(userId, {
        loginId: loginId.trim(),
        password: password || previous?.password || "",
    });
}
