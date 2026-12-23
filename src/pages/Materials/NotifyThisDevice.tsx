// 알림 관리 맨 위: 지금 쓰는 폰 · PC 를 알림 받는 기기로 등록하고, 테스트 알림으로 확인한다
// 다른 사람 기기는 등록할 수 없다
import { useCallback, useEffect, useRef, useState } from "react";
import Button from "../../components/common/Button";
import { useToast } from "../../components/ui/ToastProvider";
import {
    describeDevice,
    disableWebPush,
    enableWebPush,
    getWebPushState,
    sendWebPushTest,
    type WebPushState,
    type WebPushTestResult,
} from "../../lib/webPush";

const STATE_TEXT: Record<WebPushState, string> = {
    unsupported: "이 브라우저는 알림을 받을 수 없습니다. 크롬이나 사파리로 여세요.",
    "ios-install": "사파리의 공유 메뉴에서 「홈 화면에 추가」를 한 뒤, 추가된 아이콘으로 여세요.",
    "not-ready": "기기 등록 기능이 아직 적용되지 않았습니다.",
    denied: "알림이 차단되어 있습니다. 브라우저의 사이트 설정에서 알림을 허용하세요.",
    off: "등록 안 됨",
    on: "등록됨",
};

const TEST_TEXT: Record<WebPushTestResult | "sending", { text: string; tone: string }> = {
    sending: { text: "테스트 알림 보내는 중...", tone: "text-gray-500" },
    arrived: {
        text: "테스트 알림이 도착했습니다. 화면에 안 보이면 기기 설정에서 브라우저 알림을 켜세요.",
        tone: "text-blue-600",
    },
    sent: {
        text: "보냈지만 아직 도착하지 않았습니다. 인터넷 연결과 기기의 알림 설정을 확인하세요.",
        tone: "text-orange-600",
    },
    gone: { text: "등록이 풀려 있습니다. 다시 등록하세요.", tone: "text-orange-600" },
};

export default function NotifyThisDevice({ onChanged }: { onChanged: () => void }) {
    const { showError } = useToast();
    const [state, setState] = useState<WebPushState | "loading" | "error">("loading");
    const [busy, setBusy] = useState(false);
    const [test, setTest] = useState<WebPushTestResult | "sending" | null>(null);
    /** 화면이 다시 그려지기 전에 또 눌러도 두 번 등록하지 않게 ref 로 막는다 */
    const running = useRef(false);
    /** 등록하는 사이에 끝난 옛 확인 결과가 새 상태를 덮지 않게 번호로 가른다 */
    const turn = useRef(0);

    const check = useCallback(async () => {
        if (running.current) return;
        const mine = ++turn.current;
        try {
            const next = await getWebPushState();
            if (mine === turn.current) setState(next);
        } catch (err) {
            console.error(err);
            if (mine === turn.current) setState("error");
        }
    }, []);

    useEffect(() => {
        void check();
        // 사이트 설정에서 알림을 허용하고 돌아왔을 때 다시 확인한다
        const onVisible = () => {
            if (document.visibilityState === "visible") void check();
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, [check]);

    const run = async (action: () => Promise<WebPushState>) => {
        if (running.current) return;
        running.current = true;
        turn.current += 1;
        setBusy(true);
        setTest(null);
        let failed = false;
        try {
            setState(await action());
            onChanged();
        } catch (err) {
            console.error(err);
            showError({ message: err instanceof Error ? err.message : "기기를 등록하지 못했습니다." });
            failed = true;
        } finally {
            running.current = false;
            setBusy(false);
        }
        if (failed) await check();
    };

    const runTest = async () => {
        if (running.current) return;
        running.current = true;
        turn.current += 1;
        setBusy(true);
        setTest("sending");
        try {
            const result = await sendWebPushTest();
            setTest(result);
            if (result === "gone") {
                setState("off");
                onChanged();
            }
        } catch (err) {
            console.error(err);
            setTest(null);
            showError({ message: err instanceof Error ? err.message : "테스트 알림을 보내지 못했습니다." });
        } finally {
            running.current = false;
            setBusy(false);
        }
    };

    return (
        <section className="flex flex-col gap-3 rounded-2xl border border-gray-200 px-4 py-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900">이 기기 ({describeDevice()})</p>
                <p
                    role="status"
                    className={`mt-0.5 break-keep text-xs ${
                        test ? TEST_TEXT[test].tone : state === "on" ? "text-blue-600" : "text-gray-500"
                    }`}
                >
                    {test
                        ? TEST_TEXT[test].text
                        : state === "loading"
                          ? "확인 중..."
                          : state === "error"
                            ? "등록 상태를 불러오지 못했습니다."
                            : STATE_TEXT[state]}
                </p>
            </div>
            {state === "off" ? (
                <Button className="shrink-0" loading={busy} disabled={busy} onClick={() => void run(enableWebPush)}>
                    이 기기로 알림 받기
                </Button>
            ) : state === "on" ? (
                <div className="flex shrink-0 gap-2">
                    <Button
                        className="flex-1 sm:flex-none"
                        loading={test === "sending"}
                        disabled={busy}
                        onClick={() => void runTest()}
                    >
                        테스트 알림 보내기
                    </Button>
                    <Button variant="outline" disabled={busy} onClick={() => void run(disableWebPush)}>
                        등록 풀기
                    </Button>
                </div>
            ) : state === "error" ? (
                <Button className="shrink-0" variant="outline" onClick={() => void check()}>
                    다시 확인
                </Button>
            ) : null}
        </section>
    );
}
