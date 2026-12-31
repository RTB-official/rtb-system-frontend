import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useToast } from "./ui/ToastProvider";
import { useUser } from "../hooks/useUser";
import { supabase } from "../lib/supabase";
import {
    getVehicleAssigneeAlerts,
    listVehiclesForAssigneeAlerts,
    syncVehicleAssigneeNotifications,
    type VehicleAssigneeAlert,
} from "../lib/vehicleAlertApi";

let lastVehicleAssigneeToastKey: string | null = null;

export default function VehicleAssigneeAlerts() {
    const location = useLocation();
    const { showInfo } = useToast();
    const { currentUserId, userPermissions } = useUser();
    const [alerts, setAlerts] = useState<VehicleAssigneeAlert[]>([]);
    const [loadedPath, setLoadedPath] = useState<string | null>(null);
    const requestIdRef = useRef(0);

    const canReadVehicles =
        userPermissions.isAdmin || userPermissions.isStaff || userPermissions.isCEO;

    useEffect(() => {
        if (!currentUserId || !canReadVehicles) {
            setAlerts([]);
            setLoadedPath(null);
            return;
        }

        const requestId = ++requestIdRef.current;
        const pathname = location.pathname;

        const load = async () => {
            try {
                const { data: profile } = await supabase
                    .from("profiles")
                    .select("name")
                    .eq("id", currentUserId)
                    .single();
                const vehicles = await listVehiclesForAssigneeAlerts();
                await syncVehicleAssigneeNotifications(vehicles);
                if (requestId !== requestIdRef.current) return;
                setAlerts(getVehicleAssigneeAlerts(vehicles, profile?.name));
                setLoadedPath(pathname);
            } catch (error) {
                console.error("차량 담당자 경고 확인 실패:", error);
            }
        };

        void load();
    }, [currentUserId, canReadVehicles, location.pathname]);

    useEffect(() => {
        if (!currentUserId || !loadedPath || loadedPath !== location.pathname) return;
        if (alerts.length === 0) return;

        const toastKey = `${currentUserId}:${location.pathname}:${alerts
            .map((alert) => `${alert.vehicleId}:${alert.kind}:${alert.message}`)
            .join("|")}`;
        if (lastVehicleAssigneeToastKey === toastKey) return;
        lastVehicleAssigneeToastKey = toastKey;

        alerts.forEach((alert) => {
            showInfo(alert.message);
        });
    }, [alerts, currentUserId, loadedPath, location.pathname, showInfo]);

    return null;
}
