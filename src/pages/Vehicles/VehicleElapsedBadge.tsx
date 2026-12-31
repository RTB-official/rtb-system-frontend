import Chip from "../../components/ui/Chip";
import {
    formatVehicleMobileElapsedBadge,
    getVehicleListElapsedBadge,
} from "./vehicleExpiry";

type VehicleElapsedBadgeProps = {
    date?: string | null;
    size?: "sm" | "md";
    /** 모바일 목록: '195일 전'처럼 실제 경과일을 짧게 보여 준다. */
    compact?: boolean;
};

export default function VehicleElapsedBadge({
    date,
    size = "sm",
    compact = false,
}: VehicleElapsedBadgeProps) {
    const badge = getVehicleListElapsedBadge(date);

    if (compact) {
        return (
            <span title={badge.label} className="inline-flex shrink-0">
                <Chip
                    color={badge.stale ? "orange-500" : "gray-400"}
                    variant="solid"
                    size={size}
                >
                    {formatVehicleMobileElapsedBadge(date)}
                </Chip>
            </span>
        );
    }

    return (
        <span title={badge.label} className="inline-flex shrink-0">
            <Chip
                color={badge.stale ? "orange-500" : "gray-400"}
                variant="solid"
                size={size}
            >
                {badge.shortLabel}
                {badge.stale && (
                    <span className="hidden @[230px]:inline"> · 최신화 필요</span>
                )}
            </Chip>
        </span>
    );
}
