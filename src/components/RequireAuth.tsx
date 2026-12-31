// src/components/RequireAuth.tsx
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../store/auth"; // ✅ @/store/auth → 상대경로
import AuthSkeleton from "./common/AuthSkeleton";
import VehicleAssigneeAlerts from "./VehicleAssigneeAlerts";
import Button from "./common/Button";
import FullScreenNotice from "./common/FullScreenNotice";

export default function RequireAuth() {
  const { loading, loadingProfile, user, profile, profileFailed, retryProfile } = useAuth();
  const location = useLocation();

  if (loading || loadingProfile) return <AuthSkeleton />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (!profile && profileFailed) {
    return (
      <FullScreenNotice
        title="내 정보를 불러오지 못했습니다."
        description="인터넷 연결을 확인한 뒤 다시 시도해 주세요."
        actions={
          <Button size="lg" onClick={retryProfile}>
            다시 시도
          </Button>
        }
      />
    );
  }
  if (!profile) return <AuthSkeleton />;

  return (
    <>
      <VehicleAssigneeAlerts />
      <Outlet />
    </>
  );
}




