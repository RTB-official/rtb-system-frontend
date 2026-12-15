import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import { useAuth } from "../../store/auth";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import ScheduleDashboardCalendar from "../../components/schedule/ScheduleDashboardCalendar";
import { PATHS } from "../../utils/paths";

export default function PersonalSchedulePage() {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const navigate = useNavigate();
    const { profile, loadingProfile } = useAuth();

    useEffect(() => {
        if (loadingProfile || !profile) return;
        if (profile.role !== "admin") {
            navigate(PATHS.scheduleList, { replace: true });
        }
    }, [loadingProfile, profile, navigate]);

    return (
        <div className="flex h-screen bg-gray-50 overflow-hidden">
            {sidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-40"
                    onClick={() => setSidebarOpen(false)}
                />
            )}
            <div
                className={`fixed inset-y-0 left-0 z-50 w-[260px] max-w-[88vw] lg:max-w-none lg:w-[239px] h-screen shrink-0 transform transition-transform duration-300 ease-in-out ${
                    sidebarOpen ? "translate-x-0" : "-translate-x-full"
                }`}
                onClick={(e) => e.stopPropagation()}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} showCloseOnDesktop />
            </div>

            <div className="flex-1 flex flex-col h-screen overflow-hidden w-full">
                <Header
                    title="개인 일정"
                    onMenuClick={() => setSidebarOpen(!sidebarOpen)}
                    showMenuOnDesktop
                />

                <div className="flex-1 overflow-auto pt-4 pb-24">
                    <PageContainer className="pt-2 flex flex-col gap-4">
                        <ScheduleDashboardCalendar mode="personal" />
                    </PageContainer>
                </div>
            </div>
        </div>
    );
}
