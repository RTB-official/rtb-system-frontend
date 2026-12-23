// 웹 푸시: 지금 쓰는 기기를 알림 받는 기기로 등록하고 푼다
// DB: supabase/migrations/20261223090000_web_push_devices.sql · 알림을 띄우는 쪽: public/sw.js
import { supabase } from "./supabase";
import { WEB_PUSH_PUBLIC_KEY } from "./webPushPublicKey";

export type WebPushState =
    | "unsupported" // 이 브라우저는 웹 푸시를 못 받는다
    | "ios-install" // 아이폰: 홈 화면에 추가한 아이콘으로 열어야 한다
    | "not-ready" // 서버 준비(키 · DB)가 안 됐다
    | "denied" // 사용자가 알림을 차단했다
    | "off"
    | "on";

export type WebPushDevice = { userId: string; label: string };

export class WebPushSetupMissingError extends Error {}

function toError(error: { code?: string; message?: string } | null, fallback: string): Error {
    // 42883 · PGRST202: 함수가 아직 DB 에 없다
    if (error?.code === "42883" || error?.code === "PGRST202") {
        return new WebPushSetupMissingError("기기 등록 기능이 아직 DB에 적용되지 않았습니다.");
    }
    return new Error(error?.message || fallback);
}

function isIos(): boolean {
    // iPadOS 는 Mac 으로 나와서 터치 여부로 가른다
    return (
        /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    );
}

function isSupported(): boolean {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** 목록에 보여 줄 기기 이름. 예: 안드로이드 · 크롬 */
export function describeDevice(ua = navigator.userAgent, ios = isIos()): string {
    const os = /iPad/.test(ua) || (ios && /Macintosh/.test(ua))
        ? "아이패드"
        : ios
          ? "아이폰"
          : /Android/.test(ua)
            ? "안드로이드"
            : /Windows/.test(ua)
              ? "윈도우 PC"
              : /Macintosh/.test(ua)
                ? "맥"
                : "기기";
    const browser = /SamsungBrowser/.test(ua)
        ? "삼성 인터넷"
        : /Whale/.test(ua)
          ? "웨일"
          : /Edg/.test(ua)
            ? "엣지"
            : /Firefox|FxiOS/.test(ua)
              ? "파이어폭스"
              : /Chrome|CriOS/.test(ua)
                ? "크롬"
                : /Safari/.test(ua) || ios
                  ? "사파리"
                  : "";
    return browser ? `${os} · ${browser}` : os;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
    const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const out = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
}

/** 예전 키로 만든 등록이면 새 키로 보낸 알림을 받지 못한다 */
function usesCurrentKey(sub: PushSubscription): boolean {
    const used = sub.options.applicationServerKey;
    if (!used) return false;
    const a = new Uint8Array(used);
    const b = keyBytes(WEB_PUSH_PUBLIC_KEY);
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return (await registration?.pushManager.getSubscription()) ?? null;
}

/** 이 기기가 지금 로그인한 사람의 알림 기기로 등록돼 있는지 */
export async function getWebPushState(): Promise<WebPushState> {
    if (!isSupported()) return isIos() ? "ios-install" : "unsupported";
    if (!WEB_PUSH_PUBLIC_KEY) return "not-ready";
    if (Notification.permission === "denied") return "denied";
    const sub = await currentSubscription();
    // 등록 전이라도 DB 준비 여부를 알 수 있게 항상 물어본다
    const { data, error } = await supabase.rpc("web_push_device_registered", {
        p_endpoint: sub?.endpoint ?? "",
    });
    if (error) {
        const err = toError(error, "기기 등록 상태를 불러오지 못했습니다.");
        if (err instanceof WebPushSetupMissingError) return "not-ready";
        throw err;
    }
    return data === true && sub && Notification.permission === "granted" && usesCurrentKey(sub) ? "on" : "off";
}

/** 브라우저에서 이 기기의 알림 주소를 받는다. 이미 있으면 그대로 쓴다 */
async function subscribeThisDevice(): Promise<PushSubscription> {
    try {
        await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        if (existing && usesCurrentKey(existing)) return existing;
        await existing?.unsubscribe();
        return await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(WEB_PUSH_PUBLIC_KEY),
        });
    } catch (err) {
        console.error(err); // 브라우저 오류 문구는 영어라 화면에는 우리말로 알린다
        throw new Error("이 브라우저가 알림 등록을 받아 주지 않았습니다. 다른 브라우저로 다시 시도하세요.");
    }
}

/** 알림 허용을 묻고 이 기기를 등록한다. 버튼을 눌렀을 때만 부른다 (브라우저가 그때만 허용 창을 띄운다) */
export async function enableWebPush(): Promise<WebPushState> {
    const permission = await Notification.requestPermission();
    if (permission === "denied") return "denied";
    if (permission !== "granted") return "off"; // 창을 그냥 닫음

    const sub = await subscribeThisDevice();
    const { keys } = sub.toJSON();
    const { error } = await supabase.rpc("register_web_push_device", {
        p_endpoint: sub.endpoint,
        p_p256dh: keys?.p256dh ?? "",
        p_auth: keys?.auth ?? "",
        p_label: describeDevice(),
    });
    if (error) throw toError(error, "이 기기를 등록하지 못했습니다.");
    return "on";
}

export async function disableWebPush(): Promise<WebPushState> {
    const sub = await currentSubscription();
    if (sub) {
        // DB 를 먼저 지운다. 여기서 실패하면 등록 상태가 그대로 남아 다시 누를 수 있다
        const { error } = await supabase.rpc("unregister_web_push_device", { p_endpoint: sub.endpoint });
        if (error) throw toError(error, "이 기기 등록을 풀지 못했습니다.");
        await sub.unsubscribe();
    }
    return "off";
}

/** arrived: 이 기기가 실제로 받음 · sent: 보냈지만 아직 안 옴 · gone: 등록이 풀려 있음 */
export type WebPushTestResult = "arrived" | "sent" | "gone";

const ARRIVE_WAIT_MS = 15_000;

/** 서버를 거쳐 이 기기로 시험 알림을 보내고, 서비스 워커(public/sw.js)가 받았다고 알려 줄 때까지 기다린다 */
export async function sendWebPushTest(): Promise<WebPushTestResult> {
    const sub = await currentSubscription();
    if (!sub) return "gone";

    const testId = crypto.randomUUID();
    let markArrived = () => {};
    const arrived = new Promise<void>((resolve) => {
        markArrived = resolve;
    });
    // 보내기 응답보다 알림이 먼저 올 수 있어 보내기 전에 듣기 시작한다
    const onMessage = (event: MessageEvent) => {
        if (event.data?.type === "web-push-arrived" && event.data.testId === testId) markArrived();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    let timer: number | undefined;
    try {
        const { data, error } = await supabase.functions.invoke("web-push-test", {
            body: { endpoint: sub.endpoint, testId },
        });
        if (error || data?.result === "failed") {
            console.error("테스트 알림 실패:", error ?? data);
            throw new Error("테스트 알림을 보내지 못했습니다.");
        }
        if (data?.result === "gone") return "gone";
        return await Promise.race([
            arrived.then(() => "arrived" as const),
            new Promise<"sent">((resolve) => {
                timer = window.setTimeout(() => resolve("sent"), ARRIVE_WAIT_MS);
            }),
        ]);
    } finally {
        window.clearTimeout(timer);
        navigator.serviceWorker.removeEventListener("message", onMessage);
    }
}

/** 공무팀 직원들이 등록한 기기 이름 (공무팀 admin 만. 그 밖에는 빈 목록) */
export async function fetchGongmuPushDevices(): Promise<WebPushDevice[]> {
    const { data, error } = await supabase.rpc("gongmu_web_push_device_status");
    if (error) throw toError(error, "등록된 기기를 불러오지 못했습니다.");
    return ((data ?? []) as { user_id: string; label: string }[]).map((d) => ({
        userId: d.user_id,
        label: d.label || "기기",
    }));
}
