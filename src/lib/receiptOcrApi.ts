// 영수증 읽기 서버에 사진을 보내 날짜 · 금액 등을 받는다. 서버는 사진을 저장하지 않는다.
//   VITE_RECEIPT_OCR_URL  영수증 읽기 서버 주소. 비어 있으면 「영수증 읽기」를 화면에 내지 않는다.
import { supabase } from "./supabase";
import { compressImageFile } from "./imageUtils";

const OCR_URL = ((import.meta.env.VITE_RECEIPT_OCR_URL as string | undefined) ?? "").replace(/\/+$/, "");
const RAW_LIMIT_BYTES = 4 * 1024 * 1024;
const READABLE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const TIMEOUT_MS = 40000;

export const isReceiptOcrEnabled = Boolean(OCR_URL);

/** 사진 속 영수증 한 장. 찾지 못한 값은 null */
export type ReceiptOcrItem = {
    date: string | null;
    amount: number | null;
    currency: string | null;
    kind: "도로비" | "유대" | "주차비" | null;
};

/** 한 사진에 영수증이 여러 장이면 여러 개가 온다. 영수증을 찾지 못하면 빈 배열 */
export async function readReceipt(source: File | string, controller: AbortController): Promise<ReceiptOcrItem[]> {
    // 취소와 시간 초과를 한 신호로 묶는다. AbortSignal.any 는 구형 아이폰에 없다
    const limit = new AbortController();
    const stop = () => limit.abort();
    controller.signal.addEventListener("abort", stop);
    const timer = setTimeout(stop, TIMEOUT_MS);
    try {
        return await requestRead(source, limit.signal);
    } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", stop);
    }
}

async function requestRead(source: File | string, signal: AbortSignal): Promise<ReceiptOcrItem[]> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("로그인이 필요합니다.");

    let image: Blob;
    if (typeof source === "string") {
        const res = await fetch(source, { signal });
        if (!res.ok) throw new Error("영수증 파일을 불러오지 못했습니다.");
        image = await res.blob();
    } else {
        image = source;
    }
    if (image.type.startsWith("image/") && (image.size > RAW_LIMIT_BYTES || !READABLE_TYPES.includes(image.type))) {
        // 아이폰 HEIC 처럼 서버가 못 읽는 형식은 브라우저가 열 수 있을 때만 JPEG 로 바꾼다
        const file = new File([image], "receipt", { type: "image/png" });
        image = await compressImageFile(file, { maxWidth: 2400, maxHeight: 2400, quality: 0.9, maxSizeKB: 4000 });
    }

    const res = await fetch(`${OCR_URL}/read`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": image.type || "application/octet-stream" },
        body: image,
        signal,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(body?.receipts)) throw new Error(body?.message || "영수증을 읽지 못했습니다.");
    return body.receipts as ReceiptOcrItem[];
}
