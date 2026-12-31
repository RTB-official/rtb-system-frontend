// main.tsx
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import ErrorBoundary from "./components/common/ErrorBoundary";
import { installTouchHoverGuard } from "./lib/touchHoverGuard";
import { loadMaterialStatusPage } from "./pages/Materials/materialStatusPageLoader";

installTouchHoverGuard();

/**
 * 재고 현황 주소로 열면 로그인 확인 · 내 정보 · 화면 파일을 기다리지 않고 재고 조회부터 보낸다.
 * 화면 파일도 같이 받기 시작한다(App 의 lazy 가 받아 둔 파일로 기다림 없이 그린다).
 */
function readStoredUserId(): string {
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
    if (!key) return "";
    const id = JSON.parse(localStorage.getItem(key) ?? "null")?.user?.id;
    return typeof id === "string" ? id : "";
  } catch {
    return "";
  }
}
if (window.location.pathname.replace(/\/+$/, "") === "/materials/status") {
  const storedUserId = readStoredUserId();
  if (storedUserId) {
    void loadMaterialStatusPage();
    void import("./pages/Materials/materialStatusData").then((m) =>
      m.prefetchMaterialStatusData(storedUserId)
    );
  }
}

function mount() {
  const rootEl = document.getElementById("root");
  if (!rootEl) return;
  const root = createRoot(rootEl);
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount);
} else {
  mount();
}

