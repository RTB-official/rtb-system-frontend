// 지출 > 영수증 등록 (목업 화면, DB 저장 없음). 화면 틀은 개인 지출 기록과 같다
// 공무팀 admin 만 볼 수 있다. 그 밖의 사람이 주소로 들어오면 개인 지출 기록으로 돌려보낸다
import { useEffect } from "react";
import { Navigate } from "react-router-dom";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import ExpenseReceiptMockContent from "./components/ExpenseReceiptMockContent";
import { useAuth } from "../../store/auth";
import { PATHS } from "../../utils/paths";
import { canUseExpenseReceipts } from "../../utils/expenseReceipts";

export default function ExpenseReceiptPage() {
    const { profile } = useAuth();
    // 로그인 직후에는 세션이 먼저 생기고 profile 은 조금 뒤에 온다. profile 을 읽기 전에는 판단하지 않는다
    if (!profile) return null;
    if (!canUseExpenseReceipts(profile.role === "admin", profile.department)) {
        return <Navigate to={PATHS.expensePersonal} replace />;
    }
    return (
        <ExpenseReceiptScreen
            authorName={profile.name || profile.username || ""}
            department={profile.department || ""}
        />
    );
}

function ExpenseReceiptScreen({ authorName, department }: { authorName: string; department: string }) {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();

    useEffect(() => {
        document.body.style.overflow = sidebarOpen ? "hidden" : "";
        return () => {
            document.body.style.overflow = "";
        };
    }, [sidebarOpen]);

    return (
        <div className="flex h-screen bg-white overflow-hidden">
            {sidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-20 lg:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            <div
                className={`
          fixed lg:static inset-y-0 left-0 z-30
          w-[260px] max-w-[88vw] lg:max-w-none lg:w-[239px] h-screen shrink-0
          transform transition-transform duration-300 ease-in-out
          ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
        `}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>

            <div className="flex-1 flex flex-col h-screen overflow-hidden w-full">
                <Header title="영수증 등록" onMenuClick={() => setSidebarOpen(true)} />

                <div className="flex-1 overflow-y-auto py-4 md:py-6 lg:py-9 px-4 md:px-6 lg:px-9">
                    <ExpenseReceiptMockContent authorName={authorName} department={department} />
                </div>
            </div>
        </div>
    );
}
