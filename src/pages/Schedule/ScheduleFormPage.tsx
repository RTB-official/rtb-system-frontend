import { useEffect, useMemo } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import { useAuth } from "../../store/auth";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import HanwhaSafetyPledgeForm from "../../components/schedule/HanwhaSafetyPledgeForm";
import HyundaiForms from "../../components/schedule/HyundaiForms";
import { readScheduleFormRow } from "../../components/schedule/scheduleFormHandoff";
import { findScheduleForm } from "../../components/schedule/scheduleForms";
import { PATHS } from "../../utils/paths";

/** 일정 등록 표의 「양식 작성」에서 여는 페이지 (현대 · 한화 · 유니패스). */
export default function ScheduleFormPage() {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const navigate = useNavigate();
    const { formKey } = useParams();
    const [searchParams] = useSearchParams();
    const { profile, loadingProfile } = useAuth();
    const rowKey = searchParams.get("row");
    const row = useMemo(() => readScheduleFormRow(rowKey), [rowKey]);
    const form = findScheduleForm(formKey);

    // 일정 등록과 같은 권한 (admin만)
    useEffect(() => {
        if (loadingProfile || !profile) return;
        if (profile.role !== "admin") {
            navigate(PATHS.scheduleList, { replace: true });
        }
    }, [loadingProfile, profile, navigate]);

    if (!form) return <Navigate to={PATHS.scheduleList} replace />;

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
                    title={`${form.label} 양식 작성`}
                    onMenuClick={() => setSidebarOpen(!sidebarOpen)}
                    showMenuOnDesktop
                />

                <div className="flex-1 overflow-auto pt-4 pb-24">
                    <PageContainer className="pt-2 flex flex-col gap-4">
                        {row ? (
                            <div className="text-sm font-semibold text-gray-700 md:text-base">
                                {[row.shipName, row.period, row.workLocation]
                                    .map((text) => text.trim())
                                    .filter(Boolean)
                                    .join(" · ")}
                            </div>
                        ) : null}
                        {form.key === "hyundai" ? (
                            <HyundaiForms key={rowKey ?? ""} row={row} />
                        ) : form.key === "hanwha" ? (
                            <HanwhaSafetyPledgeForm key={rowKey ?? ""} row={row} />
                        ) : (
                            <div className="rounded-xl border border-gray-200 bg-white px-4 py-16 text-center text-sm text-gray-500">
                                양식 준비 중입니다.
                            </div>
                        )}
                    </PageContainer>
                </div>
            </div>
        </div>
    );
}
