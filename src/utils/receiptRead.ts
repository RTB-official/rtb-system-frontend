// 「영수증 읽기」 결과를 칸에 넣을 때 쓰는 공통 규칙. 보고서 · 개인 지출 기록 · 법인카드 내역이 같이 쓴다.
import type { ReceiptOcrItem } from "../lib/receiptOcrApi";

export type ReceiptReadMessage = { text: string; isError: boolean };

/** 여러 영수증을 한 줄로 합쳐 넣을 때 쓰는 값. 날짜나 통화가 다르거나 금액을 못 읽은 것이 있으면 합치지 않는다 */
export function sumReceipts(items: ReceiptOcrItem[]): ReceiptOcrItem | null {
    if (items.length < 2 || !items[0].currency) return null;
    const [first] = items;
    if (items.some((r) => r.amount === null || r.date !== first.date || r.currency !== first.currency)) return null;
    const total = items.reduce((sum, r) => sum + (r.amount ?? 0), 0);
    return {
        ...first,
        amount: Math.round(total * 100) / 100,
        kind: items.every((r) => r.kind === first.kind) ? first.kind : null,
    };
}

export function getReadMessage(missing: { date: boolean; amount: boolean; currency: boolean }): ReceiptReadMessage {
    const text =
        missing.date && missing.amount
            ? "날짜 · 금액을 읽지 못했습니다. 직접 입력해주세요."
            : missing.amount
              ? "금액을 읽지 못했습니다. 직접 입력해주세요."
              : missing.currency
                ? "해외 영수증입니다. 통화를 선택해주세요."
                : missing.date
                  ? "날짜를 읽지 못했습니다. 직접 입력해주세요."
                  : "영수증을 읽었습니다. 날짜 · 금액이 맞는지 확인해주세요.";
    return { text, isError: missing.date || missing.amount || missing.currency };
}

export function getReadErrorMessage(err: unknown): ReceiptReadMessage {
    return {
        text:
            err instanceof Error && !(err instanceof TypeError) && err.name !== "AbortError"
                ? err.message
                : "영수증을 읽지 못했습니다. 잠시 후 다시 시도해주세요.",
        isError: true,
    };
}
