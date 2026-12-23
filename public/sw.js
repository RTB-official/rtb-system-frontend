/**
 * 웹 푸시 알림을 띄우는 서비스 워커. 「알림 관리」에서 기기를 등록할 때만 설치된다.
 * 화면 파일은 건드리지 않는다(fetch 를 다루지 않아 캐시 문제를 만들지 않는다).
 * 보내는 내용: { title, body, url, tag, testId }
 * testId 가 있으면(알림 관리의 테스트 알림) 열려 있는 화면에 도착했다고 알린다
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
    let data = {};
    try {
        data = event.data ? event.data.json() : {};
    } catch {
        // 내용을 못 읽어도 알림은 띄운다 (안 띄우면 브라우저가 알림 권한을 거둘 수 있다)
    }
    event.waitUntil(showAndReport(data));
});

async function showAndReport(data) {
    await self.registration.showNotification(data.title || "RTB 알림", {
        body: data.body || "",
        icon: "/images/RTBlogo.png",
        // 같은 tag 는 앞 알림을 갈아 끼운다. 그때도 소리 · 진동이 다시 나게 renotify 를 켠다
        ...(data.tag ? { tag: data.tag, renotify: true } : {}),
        data: { url: data.url || "/" },
    });
    if (!data.testId) return;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) client.postMessage({ type: "web-push-arrived", testId: data.testId });
}

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    // 우리 사이트 안의 주소만 연다
    let url = new URL("/", self.location.origin);
    try {
        const next = new URL(event.notification.data?.url || "/", self.location.origin);
        if (next.origin === self.location.origin) url = next;
    } catch {
        // 주소가 깨졌으면 첫 화면으로
    }
    event.waitUntil(self.clients.openWindow(url.href));
});
