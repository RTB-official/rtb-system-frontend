import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";

/** 이동 이력 — 화면은 추후 구현. 좌측 사이드바는 PC에서 기본 표시 */
export default function MaterialTransferHistoryPage() {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();

    return (
        <div className="flex h-screen overflow-hidden bg-white">
            {sidebarOpen ? (
                <div
                    className="fixed inset-0 z-20 bg-black/50 lg:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            ) : null}
            <div
                className={`fixed inset-y-0 left-0 z-30 h-screen w-[260px] max-w-[88vw] shrink-0 transform transition-transform duration-300 ease-in-out lg:static lg:max-w-none lg:w-[239px] ${
                    sidebarOpen
                        ? "translate-x-0"
                        : "-translate-x-full lg:translate-x-0"
                }`}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>
            <div className="flex h-screen w-full flex-1 flex-col overflow-hidden">
                <Header
                    title="이동 이력"
                    onMenuClick={() => setSidebarOpen(true)}
                />
                <div className="flex-1 overflow-y-auto">
                    <PageContainer className="py-6">
                        <div className="rounded-2xl border border-dashed border-gray-200 px-4 py-16 text-center text-sm text-gray-500">
                            이동 이력 화면은 준비 중입니다.
                        </div>
                    </PageContainer>
                </div>
            </div>
        </div>
    );
}
