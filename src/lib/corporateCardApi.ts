// 지출 > 공무팀 법인카드 내역: DB · 저장소
// 표 · 정책 · 등록 함수는 supabase/migrations/20261210090000_corporate_card_expenses.sql
import { supabase } from "./supabase";
import {
    createSignedUrls as createStorageSignedUrls,
    removeFiles as removeStorageFiles,
    uploadFile as uploadStorageFile,
} from "./fileStorage";
import { compressReceiptImage } from "./workLogApi";

const RECEIPT_BUCKET = "corporate-card-receipts";
// 영수증 보기 주소의 유효 시간. 넘으면 달을 다시 고르거나 새로고침하면 새로 받는다
const SIGNED_URL_SECONDS = 60 * 60 * 6;

export type CorporateCardKind = { id: string; name: string; sortOrder: number; isActive: boolean };

export type CorporateCardReceipt = {
    id: string;
    name: string;
    type: string;
    url: string;
    storagePath: string;
};

export type CorporateCardExpense = {
    id: string;
    date: string; // YYYY-MM-DD
    kindId: string;
    kind: string;
    detail: string;
    amount: number;
    currency: string;
    receipts: CorporateCardReceipt[];
};

export type NewCorporateCardExpense = {
    date: string;
    kindId: string;
    detail: string;
    amount: number;
    currency: string;
    receipts: File[];
};

async function requireUserId(): Promise<string> {
    const {
        data: { user },
        error,
    } = await supabase.auth.getUser();
    if (error || !user) throw new Error("로그인 정보를 확인할 수 없습니다.");
    return user.id;
}

function fileExtension(file: File) {
    const ext = file.name.includes(".") ? file.name.split(".").pop() || "" : "";
    const safe = ext.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
    if (safe) return safe;
    if (file.type === "application/pdf") return "pdf";
    if (file.type.startsWith("image/")) return file.type.slice("image/".length).replace(/[^a-z0-9]/g, "") || "jpg";
    return "bin";
}

/** DB 오류를 화면에 보일 문장으로. 등록 함수가 던지는 한국어 문장은 그대로 쓴다 */
function toMessage(error: { message?: string; code?: string } | null | undefined, fallback: string) {
    const message = error?.message ?? "";
    if (/[가-힣]/.test(message)) return message;
    if (error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "PGRST202") {
        return "법인카드 내역 DB가 아직 준비되지 않았습니다.";
    }
    return fallback;
}

// ── 종류 ────────────────────────────────────────────────

/** 숨긴 종류까지 모두 (지난 지출의 이름 · 다시 켜기에 쓴다) */
export async function fetchCorporateCardKinds(): Promise<CorporateCardKind[]> {
    const { data, error } = await supabase
        .from("corporate_card_kinds")
        .select("id, name, sort_order, is_active")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
    if (error) throw new Error(toMessage(error, "종류를 불러오지 못했습니다."));
    return (data ?? []).map((row) => ({
        id: row.id as string,
        name: row.name as string,
        sortOrder: row.sort_order as number,
        isActive: row.is_active as boolean,
    }));
}

/** 종류 추가. 숨겨 둔 같은 이름이 있으면 새로 만들지 않고 다시 켠다 */
export async function addCorporateCardKind(name: string, kinds: CorporateCardKind[]): Promise<void> {
    const trimmed = name.trim().replace(/\s+/g, " ");
    if (!trimmed) throw new Error("종류 이름을 넣으십시오.");
    if (trimmed.length > 20) throw new Error("종류 이름은 20자까지입니다.");

    const same = kinds.find((kind) => kind.name === trimmed);
    if (same?.isActive) throw new Error("이미 있는 종류입니다.");
    if (same) {
        const { error } = await supabase.from("corporate_card_kinds").update({ is_active: true }).eq("id", same.id);
        if (error) throw new Error(toMessage(error, "종류를 추가하지 못했습니다."));
        return;
    }

    const nextOrder = kinds.reduce((max, kind) => Math.max(max, kind.sortOrder), 0) + 1;
    const { error } = await supabase.from("corporate_card_kinds").insert({ name: trimmed, sort_order: nextOrder });
    if (error) {
        // 다른 사람이 같은 이름을 방금 만든 경우
        if (error.code === "23505") throw new Error("이미 있는 종류입니다. 새로고침해 주세요.");
        throw new Error(toMessage(error, "종류를 추가하지 못했습니다."));
    }
}

/** 종류 삭제 = 숨기기. 지난 지출에는 그대로 보이고, 새 지출에서만 고를 수 없다 */
export async function hideCorporateCardKind(kindId: string): Promise<void> {
    const { error } = await supabase.from("corporate_card_kinds").update({ is_active: false }).eq("id", kindId);
    if (error) throw new Error(toMessage(error, "종류를 삭제하지 못했습니다."));
}

// ── 지출 ────────────────────────────────────────────────

type ExpenseRow = {
    id: string;
    expense_date: string;
    kind_id: string;
    detail: string | null;
    amount: number | string;
    currency: string;
    corporate_card_kinds: { name: string } | { name: string }[] | null;
    corporate_card_receipts: {
        id: string;
        sort_order: number;
        storage_path: string;
        file_name: string;
        content_type: string | null;
    }[];
};

/** 한 달 치 내 지출. 날짜순, 같은 날이면 등록한 순서 */
export async function fetchCorporateCardMonth(year: number, month: number): Promise<CorporateCardExpense[]> {
    const userId = await requireUserId();
    const start = `${year}-${String(month).padStart(2, "0")}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const end = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

    const { data, error } = await supabase
        .from("corporate_card_expenses")
        .select(
            "id, expense_date, kind_id, detail, amount, currency, corporate_card_kinds(name), corporate_card_receipts(id, sort_order, storage_path, file_name, content_type)"
        )
        .eq("user_id", userId)
        .gte("expense_date", start)
        .lte("expense_date", end)
        .order("expense_date", { ascending: true })
        .order("created_at", { ascending: true });
    if (error) throw new Error(toMessage(error, "지출 내역을 불러오지 못했습니다."));

    const rows = (data ?? []) as unknown as ExpenseRow[];
    const paths = rows.flatMap((row) => row.corporate_card_receipts.map((receipt) => receipt.storage_path));
    const urlByPath = new Map<string, string>();
    if (paths.length > 0) {
        const signed = await createStorageSignedUrls(RECEIPT_BUCKET, paths, SIGNED_URL_SECONDS);
        paths.forEach((path, i) => {
            const url = signed[i];
            if (url) urlByPath.set(path, url);
        });
    }

    return rows.map((row) => {
        const kind = Array.isArray(row.corporate_card_kinds) ? row.corporate_card_kinds[0] : row.corporate_card_kinds;
        return {
            id: row.id,
            date: row.expense_date,
            kindId: row.kind_id,
            kind: kind?.name ?? "",
            detail: row.detail ?? "",
            amount: Number(row.amount),
            currency: row.currency,
            receipts: [...row.corporate_card_receipts]
                .sort((a, b) => a.sort_order - b.sort_order)
                .map((receipt) => ({
                    id: receipt.id,
                    name: receipt.file_name,
                    type: receipt.content_type || (/\.pdf$/i.test(receipt.file_name) ? "application/pdf" : "image/jpeg"),
                    url: urlByPath.get(receipt.storage_path) ?? "",
                    storagePath: receipt.storage_path,
                })),
        };
    });
}

/**
 * 여러 건 한 번에 등록.
 * 1) 영수증 파일을 버킷에 올린다 → 2) DB 함수 하나로 지출 · 영수증을 한꺼번에 넣는다.
 * 2)가 실패하면 DB 에는 아무것도 남지 않고, 1)에서 올린 파일은 여기서 지운다.
 */
export async function createCorporateCardExpenses(
    items: NewCorporateCardExpense[],
    onProgress?: (done: number, total: number) => void
): Promise<number> {
    const userId = await requireUserId();
    const uploadedPaths: string[] = [];
    const total = items.reduce((sum, item) => sum + item.receipts.length, 0);

    try {
        const payload = [];
        for (const item of items) {
            const month = item.date.slice(0, 7);
            const receipts = [];
            for (const original of item.receipts) {
                const file = await compressReceiptImage(original);
                const path = `${userId}/${month}/${crypto.randomUUID()}.${fileExtension(file)}`;
                try {
                    await uploadStorageFile(RECEIPT_BUCKET, path, file, {
                        cacheControl: "3600",
                        contentType: file.type || undefined,
                    });
                } catch {
                    throw new Error("영수증을 올리지 못했습니다. 다시 시도해 주세요.");
                }
                uploadedPaths.push(path);
                onProgress?.(uploadedPaths.length, total);
                receipts.push({
                    storage_path: path,
                    // 화면에는 사용자가 올린 이름을 보여 준다 (압축해도 이름은 원본 기준)
                    file_name: original.name || file.name,
                    content_type: file.type || "application/octet-stream",
                });
            }
            payload.push({
                expense_date: item.date,
                kind_id: item.kindId,
                detail: item.detail.trim(),
                amount: item.amount,
                currency: item.currency || "원",
                receipts,
            });
        }

        const { data, error } = await supabase.rpc("create_corporate_card_expenses", { p_items: payload });
        if (error) throw new Error(toMessage(error, "등록하지 못했습니다."));
        return Array.isArray(data) ? data.length : items.length;
    } catch (error) {
        if (uploadedPaths.length > 0) {
            await removeStorageFiles(RECEIPT_BUCKET, uploadedPaths).catch((e) => console.warn("법인카드 영수증 정리 실패:", e));
        }
        throw error instanceof Error ? error : new Error("등록하지 못했습니다.");
    }
}

/** 지출 삭제. DB 에서 지운 뒤(영수증 줄은 함께 지워진다) 저장소 파일을 지운다 */
export async function deleteCorporateCardExpense(expense: CorporateCardExpense): Promise<void> {
    const { data, error } = await supabase.from("corporate_card_expenses").delete().eq("id", expense.id).select("id");
    if (error) throw new Error(toMessage(error, "삭제하지 못했습니다."));
    if (!data || data.length === 0) throw new Error("이미 삭제되었거나 삭제할 수 없는 지출입니다.");

    const paths = expense.receipts.map((receipt) => receipt.storagePath).filter(Boolean);
    if (paths.length > 0) {
        // 파일 지우기가 실패해도 내역은 이미 지워졌다. 남은 파일은 화면에 나오지 않는다
        await removeStorageFiles(RECEIPT_BUCKET, paths).catch((removeError) =>
            console.warn("법인카드 영수증 파일 정리 실패:", removeError)
        );
    }
}
