// src/App.tsx
import { lazy, Suspense, useEffect, type ComponentType, type ReactNode } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./store/auth";
import RequireAuth from "./components/RequireAuth";
import { ToastProvider } from "./components/ui/ToastProvider";
import PageSkeleton from "./components/common/PageSkeleton";
import ErrorBoundary from "./components/common/ErrorBoundary";
import { importWithRetry } from "./lib/importWithRetry";
import { lazyMaterialStatusPage } from "./pages/Materials/materialStatusPageLoader";

/** 페이지 이동 시 sticky :hover / focus 잔여로 첫 탭이 씹히는 현상 완화 */
function ClearTouchHoverOnNavigate() {
  const { pathname } = useLocation();
  useEffect(() => {
    // pathname만 본다. search 변경 시 blur하면 검색창 포커스가 풀리고
    // Backspace가 브라우저 뒤로가기로 동작한다.
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  }, [pathname]);
  return null;
}

/** 페이지 파일을 필요할 때 받는다. 못 받으면 한 번 다시 받는다 */
function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => importWithRetry(load));
}

/** 페이지에서 난 오류를 받는다. 뒤로가기 등으로 주소가 바뀌면 오류 화면을 걷는다 */
function PageErrorBoundary({ children }: { children: ReactNode }) {
  const { key } = useLocation();
  return <ErrorBoundary resetKey={key}>{children}</ErrorBoundary>;
}

const ReportPdfPage = lazyPage(() => import("./pages/Report/ReportPdfPage"));
const SettingsPage = lazyPage(() => import("./pages/Settings"));

const LoginPage = lazyPage(() => import("./pages/Login/LoginPage"));
const DashboardPage = lazyPage(() => import("./pages/Dashboard/DashboardPage"));

const WorkloadPage = lazyPage(() => import("./pages/Workload/WorkloadPage"));
const WorkloadDetailPage = lazyPage(() => import("./pages/Workload/WorkloadDetailPage"));

const CreationPage = lazyPage(() => import("./pages/Report/ReportCreatePage"));
const ReportListPage = lazyPage(() => import("./pages/Report/ReportListPage"));
const ReportEditPage = lazyPage(() => import("./pages/Report/ReportEditPage"));
const ReportViewPage = lazyPage(() => import("./pages/Report/ReportViewPage"));
const TbmListPage = lazyPage(() => import("./pages/TBM/TbmListPage"));
const TbmCreatePage = lazyPage(() => import("./pages/TBM/TbmCreatePage"));
const TbmDetailPage = lazyPage(() => import("./pages/TBM/TbmDetailPage"));
const TbmPdfPage = lazyPage(() => import("./pages/TBM/TbmPdfPage"));

const VacationPage = lazyPage(() => import("./pages/Vacation/VacationPage"));
const AdminVacationPage = lazyPage(() => import("./pages/Vacation/AdminVacationPage"));

const PersonalExpensePage = lazyPage(() => import("./pages/Expense/PersonalExpensePage"));
const MemberExpensePage = lazyPage(() => import("./pages/Expense/MemberExpensePage"));
const CorporateCardPage = lazyPage(() => import("./pages/Expense/CorporateCardPage"));
const MaterialsPage = lazyPage(() => import("./pages/Materials/MaterialsPage"));
const MaterialNotifySettingsPage = lazyPage(() => import("./pages/Materials/MaterialNotifySettingsPage"));
const MaterialPurchasePage = lazyPage(() => import("./pages/Materials/MaterialPurchasePage"));
// 미리 받아 둔 화면은 기다림 화면 없이 그린다(materialStatusPageLoader 설명)
const MaterialStatusPage = lazy(lazyMaterialStatusPage);
const MaterialTransferHistoryPage = lazyPage(() => import("./pages/Materials/MaterialTransferHistoryPage"));
const MaterialTransferDetailPage = lazyPage(() => import("./pages/Materials/MaterialTransferDetailPage"));
const InventoryTransferPreviewPage = import.meta.env.DEV
  ? lazyPage(() => import("./pages/Materials/inventory/transfer/InventoryTransferPreviewPage"))
  : null;

const MembersPage = lazyPage(() => import("./pages/Members/MembersPage"));
const VehiclesPage = lazyPage(() => import("./pages/Vehicles/VehiclesPage"));
const EmailSettingsPage = lazyPage(() => import("./pages/Settings/Email"));
const SafePhrasePage = lazyPage(() => import("./pages/Settings/SafePhrase"));
const WebNotificationSettingsPage = lazyPage(() => import("./pages/Settings/WebNotificationSettingsPage"));
const BoardListPage = lazyPage(() => import("./pages/Board/BoardListPage"));
const BoardCreatePage = lazyPage(() => import("./pages/Board/BoardCreatePage"));
const BoardEditPage = lazyPage(() => import("./pages/Board/BoardEditPage"));
const InvoicePage = lazyPage(() => import("./pages/Invoice/InvoicePage"));
const InvoiceDraftListPage = lazyPage(() => import("./pages/Invoice/InvoiceDraftListPage"));
const InvoiceCreatePage = lazyPage(() => import("./pages/Invoice/InvoiceCreatePage"));
const ScheduleListPage = lazyPage(() => import("./pages/Schedule/ScheduleListPage"));
const ScheduleCreatePage = lazyPage(() => import("./pages/Schedule/ScheduleCreatePage"));
const ScheduleFormPage = lazyPage(() => import("./pages/Schedule/ScheduleFormPage"));
const PersonalSchedulePage = lazyPage(() => import("./pages/Schedule/PersonalSchedulePage"));


/** 첫 화면. 관리자는 홈, 그 밖에는 보고서. RequireAuth 안에 두어 내 정보를 읽은 뒤에 정한다 */
function RoleLanding() {
  const { profile } = useAuth();

  if (profile?.role === "admin") return <Navigate to="/dashboard" replace />;
  return <Navigate to="/report" replace />;
}

function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <ClearTouchHoverOnNavigate />
          <PageErrorBoundary>
            <Suspense fallback={<PageSkeleton />}>
              <Routes>
                {/* public */}
                <Route path="/login" element={<LoginPage />} />
                {InventoryTransferPreviewPage ? (
                  <Route
                    path="/dev/inventory-transfer-preview/*"
                    element={<InventoryTransferPreviewPage />}
                  />
                ) : null}

                {/* protected */}
                <Route element={<RequireAuth />}>
                  <Route path="/dashboard" element={<DashboardPage />} />

                  <Route path="/workload" element={<WorkloadPage />} />
                  <Route path="/workload/detail/:id" element={<WorkloadDetailPage />} />

                  <Route path="/reportcreate" element={<CreationPage />} />
                  <Route path="/report" element={<ReportListPage />} />
                  <Route path="/report/:id" element={<ReportViewPage />} />
                  <Route path="/report/:id/edit" element={<ReportEditPage />} />
                  <Route path="/report/pdf" element={<ReportPdfPage />} />

                  <Route path="/tbm" element={<TbmListPage />} />
                  <Route path="/tbm/create" element={<TbmCreatePage />} />
                  <Route path="/tbm/:id/pdf" element={<TbmPdfPage />} />
                  <Route path="/tbm/:id" element={<TbmDetailPage />} />

                  <Route path="/vacation" element={<VacationPage />} />
                  <Route path="/vacation/admin" element={<AdminVacationPage />} />

                  <Route path="/expense" element={<PersonalExpensePage />} />
                  <Route path="/expense/member" element={<MemberExpensePage />} />
                  <Route path="/expense/corporate-card" element={<CorporateCardPage />} />
                  <Route path="/materials/create" element={<MaterialPurchasePage />} />
                  <Route path="/materials/notifications" element={<MaterialNotifySettingsPage />} />
                  <Route path="/materials/status" element={<MaterialStatusPage />} />
                  <Route
                      path="/materials/status/factory"
                      element={<Navigate to="/materials/status" replace />}
                  />
                  <Route
                      path="/materials/status/workteam"
                      element={<Navigate to="/materials/status" replace />}
                  />
                  <Route
                      path="/materials/status/ulsan"
                      element={<Navigate to="/materials/status" replace />}
                  />
                  <Route
                      path="/materials/transfer-history"
                      element={<MaterialTransferHistoryPage />}
                  />
                  <Route
                      path="/materials/transfer-history/:transferId"
                      element={<MaterialTransferDetailPage />}
                  />
                  <Route path="/materials" element={<MaterialsPage title="목록" />} />

                  <Route path="/board" element={<BoardListPage />} />
                  <Route path="/board/create" element={<BoardCreatePage />} />
                  <Route path="/board/:id/edit" element={<BoardEditPage />} />
                  <Route path="/board/:id" element={<Navigate to="/board" replace />} />

                  <Route path="/schedule" element={<ScheduleListPage />} />
                  <Route path="/schedule/create" element={<ScheduleCreatePage />} />
                  <Route path="/schedule/personal" element={<PersonalSchedulePage />} />
                  <Route path="/schedule/forms/:formKey" element={<ScheduleFormPage />} />

                  <Route path="/members" element={<MembersPage />} />
                  <Route path="/vehicles" element={<VehiclesPage />} />
                  <Route path="/invoice" element={<InvoicePage />} />
                  <Route path="/invoice/drafts" element={<InvoiceDraftListPage />} />
                  <Route path="/invoice/create" element={<InvoiceCreatePage />} />

                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/settings/email" element={<EmailSettingsPage />} />
                  <Route path="/settings/web-notification" element={<WebNotificationSettingsPage />} />
                  <Route path="/settings/safe-phrase" element={<SafePhrasePage />} />


                  {/* backward compatible */}
                  <Route
                    path="/settings/email-notifications"
                    element={<Navigate to="/settings/email" replace />}
                  />

                  {/* default */}
                  <Route path="/" element={<RoleLanding />} />
                  <Route path="*" element={<RoleLanding />} />
                </Route>
              </Routes>
            </Suspense>
          </PageErrorBoundary>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
