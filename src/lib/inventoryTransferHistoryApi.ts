/**
 * 이동 이력(이동 전표 목록 · 상세) 읽기.
 * 이동 기록 표는 직접 조회를 막아 두었으므로 읽기 함수(RPC)로만 받는다
 * (supabase/migrations/20261218120000_inventory_transfer_history_read.sql).
 * 볼 수 있는 사람은 이동을 할 수 있는 사람과 같다(admin · staff).
 * 전표 취소는 inventoryApi 의 reverseInventoryTransfer(관리자만)를 쓴다.
 */
import { supabase } from "./supabase";

export type TransferKind = "dispatch" | "return" | "team_transfer" | "relocation";
export type TransferSite = "factory" | "workteam";
export type TransferStatusFilter = "confirmed" | "reversed";

export const TRANSFER_KIND_LABEL: Record<TransferKind, string> = {
    dispatch: "반출",
    return: "반납",
    team_transfer: "팀 간 이동",
    relocation: "위치이동",
};

export const TRANSFER_SITE_LABEL: Record<TransferSite, string> = {
    factory: "공장",
    workteam: "작업팀",
};

export type UnitTotal = { unit: string; quantity: number };

export type TransferListRow = {
    transferId: string;
    transferNo: string;
    kind: TransferKind;
    movedAt: string;
    fromLabel: string;
    toLabel: string;
    lineCount: number;
    unitTotals: UnitTotal[];
    createdByName: string;
    reversed: boolean;
};

export type TransferListFilters = {
    from: string | null;
    to: string | null;
    kind: TransferKind | null;
    fromSite: TransferSite | null;
    toSite: TransferSite | null;
    status: TransferStatusFilter | null;
    query: string;
};

export type TransferDetailLine = {
    lineNo: number;
    itemId: string;
    itemName: string;
    itemSpec: string;
    unit: string;
    quantity: number;
    fromPath: string;
    toPath: string;
    fromSlotCode: string;
    toSlotCode: string;
};

export type TransferDetail = {
    id: string;
    transferNo: string;
    kind: TransferKind;
    purpose: "move" | "return" | "reversal";
    movedAt: string;
    fromLabel: string;
    toLabel: string;
    lineCount: number;
    createdByName: string;
    memo: string;
    reversedBy: {
        id: string;
        transferNo: string;
        movedAt: string;
        createdByName: string;
        reason: string;
    } | null;
    reverses: { id: string; transferNo: string } | null;
    lines: TransferDetailLine[];
};

export const TRANSFER_LIST_PAGE_SIZE = 20;

export class TransferHistoryPermissionError extends Error {}

function toError(error: { code?: string; message?: string } | null, fallback: string): Error {
    if (error?.code === "42501") {
        return new TransferHistoryPermissionError("이동 이력을 볼 권한이 없습니다.");
    }
    // 함수가 아직 DB에 없을 때(마이그레이션 전)
    if (error?.code === "PGRST202" || error?.code === "42883") {
        return new Error("이동 이력 조회 기능이 아직 DB에 적용되지 않았습니다.");
    }
    return new Error(error?.message || fallback);
}

function toUnitTotals(value: unknown): UnitTotal[] {
    if (!Array.isArray(value)) return [];
    return value.map((u) => ({
        unit: String((u as Record<string, unknown>).unit ?? ""),
        quantity: Number((u as Record<string, unknown>).quantity ?? 0),
    }));
}

export async function fetchTransferList(
    filters: TransferListFilters,
    page: number
): Promise<{ rows: TransferListRow[]; total: number }> {
    const { data, error } = await supabase.rpc("inventory_transfer_list", {
        p_from: filters.from,
        p_to: filters.to,
        p_kind: filters.kind,
        p_from_site: filters.fromSite,
        p_to_site: filters.toSite,
        p_status: filters.status,
        p_query: filters.query.trim() || null,
        p_limit: TRANSFER_LIST_PAGE_SIZE,
        p_offset: Math.max(0, page - 1) * TRANSFER_LIST_PAGE_SIZE,
    });
    if (error) throw toError(error, "이동 이력을 불러오지 못했습니다.");
    const raw = (data ?? []) as Record<string, unknown>[];
    return {
        total: raw.length ? Number(raw[0].total_count ?? 0) : 0,
        rows: raw.map((row) => ({
            transferId: String(row.transfer_id),
            transferNo: String(row.transfer_no ?? ""),
            kind: (row.kind as TransferKind) ?? "relocation",
            movedAt: String(row.moved_at ?? ""),
            fromLabel: String(row.from_label ?? ""),
            toLabel: String(row.to_label ?? ""),
            lineCount: Number(row.line_count ?? 0),
            unitTotals: toUnitTotals(row.unit_totals),
            createdByName: String(row.created_by_name ?? ""),
            reversed: row.reversed === true,
        })),
    };
}

export async function fetchTransferDetail(transferId: string): Promise<TransferDetail | null> {
    const { data, error } = await supabase.rpc("inventory_transfer_detail", {
        p_transfer_id: transferId,
    });
    if (error) throw toError(error, "이동전표를 불러오지 못했습니다.");
    if (!data) return null;
    const d = data as Record<string, any>;
    const t = d.transfer ?? {};
    return {
        id: String(t.id),
        transferNo: String(t.transfer_no ?? ""),
        kind: (t.kind as TransferKind) ?? "relocation",
        purpose: t.purpose ?? "move",
        movedAt: String(t.moved_at ?? ""),
        fromLabel: String(t.from_label ?? ""),
        toLabel: String(t.to_label ?? ""),
        lineCount: Number(t.line_count ?? 0),
        createdByName: String(t.created_by_name ?? ""),
        memo: String(t.memo ?? ""),
        reversedBy: d.reversed_by
            ? {
                  id: String(d.reversed_by.id),
                  transferNo: String(d.reversed_by.transfer_no ?? ""),
                  movedAt: String(d.reversed_by.moved_at ?? ""),
                  createdByName: String(d.reversed_by.created_by_name ?? ""),
                  reason: String(d.reversed_by.reason ?? ""),
              }
            : null,
        reverses: d.reverses
            ? { id: String(d.reverses.id), transferNo: String(d.reverses.transfer_no ?? "") }
            : null,
        lines: (Array.isArray(d.lines) ? d.lines : []).map((l: Record<string, unknown>) => ({
            lineNo: Number(l.line_no ?? 0),
            itemId: String(l.item_id ?? ""),
            itemName: String(l.item_name ?? ""),
            itemSpec: String(l.item_spec ?? ""),
            unit: String(l.unit ?? ""),
            quantity: Number(l.quantity ?? 0),
            fromPath: String(l.from_path ?? ""),
            toPath: String(l.to_path ?? ""),
            fromSlotCode: String(l.from_slot_code ?? ""),
            toSlotCode: String(l.to_slot_code ?? ""),
        })),
    };
}

export function formatUnitTotals(lineCount: number, totals: UnitTotal[]): string {
    const qty = totals
        .map((u) => `${trimQuantity(u.quantity)} ${u.unit}`)
        .join(" · ");
    return qty ? `${lineCount}품목 · ${qty}` : `${lineCount}품목`;
}

export function trimQuantity(value: number): string {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}
