import { supabase } from "./supabase";
import { createNotificationsForUsers } from "./notificationApi";
import type { VehicleRecord } from "./vehiclesApi";
import {
    getVehicleElapsedDays,
    VEHICLE_KM_STALE_DAYS,
} from "../pages/Vehicles/vehicleExpiry";
import {
    getKmAfterEngineOil,
    isEngineOilChangeDue,
} from "../pages/Vehicles/vehicleInsurer";

export type VehicleAssigneeAlert = {
    vehicleId: string;
    plate: string;
    kind: "km_stale" | "oil_due";
    message: string;
};

const VEHICLE_ALERT_SELECT =
    "id,plate,primary_user,current_km,current_km_date,engine_oil_km,km_stale_alert_key,oil_change_alert_key";

function isKmStale(vehicle: Pick<VehicleRecord, "current_km_date">) {
    const days = getVehicleElapsedDays(vehicle.current_km_date);
    return days != null && days >= VEHICLE_KM_STALE_DAYS;
}

function kmStaleMessage(vehicle: Pick<VehicleRecord, "plate" | "current_km_date">) {
    const days = getVehicleElapsedDays(vehicle.current_km_date) ?? 0;
    return `${vehicle.plate} 차량의 주행거리 입력 후 ${days}일이 지났습니다. 최신화가 필요합니다.`;
}

function oilDueMessage(
    vehicle: Pick<VehicleRecord, "plate" | "current_km" | "engine_oil_km">
) {
    const afterOilKm = getKmAfterEngineOil(vehicle.current_km, vehicle.engine_oil_km) ?? 0;
    return `${vehicle.plate} 차량의 엔진오일 교체 후 ${afterOilKm.toLocaleString("ko-KR")}km를 주행했습니다.`;
}

export function getVehicleAssigneeAlerts(
    vehicles: VehicleRecord[],
    assigneeName?: string | null
): VehicleAssigneeAlert[] {
    const name = (assigneeName || "").trim();
    const alerts: VehicleAssigneeAlert[] = [];
    if (!name) return alerts;

    for (const vehicle of vehicles) {
        if ((vehicle.primary_user || "").trim() !== name) continue;

        if (isKmStale(vehicle)) {
            alerts.push({
                vehicleId: vehicle.id,
                plate: vehicle.plate,
                kind: "km_stale",
                message: kmStaleMessage(vehicle),
            });
        }

        if (isEngineOilChangeDue(vehicle.current_km, vehicle.engine_oil_km)) {
            alerts.push({
                vehicleId: vehicle.id,
                plate: vehicle.plate,
                kind: "oil_due",
                message: oilDueMessage(vehicle),
            });
        }
    }

    return alerts;
}

async function loadAssigneeProfiles(names: string[]) {
    if (names.length === 0) return new Map<string, string>();
    const { data, error } = await supabase
        .from("profiles")
        .select("id,name")
        .in("name", names);
    if (error) throw error;
    return new Map(
        (data ?? [])
            .filter((row) => row.name && row.id)
            .map((row) => [String(row.name).trim(), String(row.id)])
    );
}

/** 경고가 새로 생겼거나 기준이 바뀐 차량만 담당자 알림함에 넣는다. */
export async function syncVehicleAssigneeNotifications(
    vehicles: VehicleRecord[]
) {
    const names = Array.from(
        new Set(
            vehicles
                .map((vehicle) => (vehicle.primary_user || "").trim())
                .filter(Boolean)
        )
    );
    const profileIds = await loadAssigneeProfiles(names);

    for (const vehicle of vehicles) {
        const assigneeName = (vehicle.primary_user || "").trim();
        const userId = assigneeName ? profileIds.get(assigneeName) : undefined;
        const stale = isKmStale(vehicle);
        const oilDue = isEngineOilChangeDue(vehicle.current_km, vehicle.engine_oil_km);
        const kmKey = stale ? vehicle.current_km_date || "" : null;
        const oilKey = oilDue ? "due" : null;

        if (userId && stale && vehicle.km_stale_alert_key !== kmKey) {
            let claim = supabase
                .from("vehicles")
                .update({ km_stale_alert_key: kmKey })
                .eq("id", vehicle.id);
            claim = vehicle.km_stale_alert_key
                ? claim.eq("km_stale_alert_key", vehicle.km_stale_alert_key)
                : claim.is("km_stale_alert_key", null);
            const { data: claimed, error: claimError } = await claim.select("id");
            if (claimError) throw claimError;
            if (claimed && claimed.length > 0) {
                await createNotificationsForUsers(
                    [userId],
                    "차량 주행거리 최신화 필요",
                    kmStaleMessage(vehicle),
                    "other",
                    JSON.stringify({
                        kind: "vehicle_km_stale",
                        route: "/vehicles",
                        vehicle_id: vehicle.id,
                        plate: vehicle.plate,
                        current_km_date: vehicle.current_km_date,
                    })
                );
                vehicle.km_stale_alert_key = kmKey;
            }
        } else if (!stale && vehicle.km_stale_alert_key) {
            const { error } = await supabase
                .from("vehicles")
                .update({ km_stale_alert_key: null })
                .eq("id", vehicle.id);
            if (error) throw error;
            vehicle.km_stale_alert_key = null;
        }

        if (userId && oilDue && vehicle.oil_change_alert_key !== oilKey) {
            let claim = supabase
                .from("vehicles")
                .update({ oil_change_alert_key: oilKey })
                .eq("id", vehicle.id);
            claim = vehicle.oil_change_alert_key
                ? claim.eq("oil_change_alert_key", vehicle.oil_change_alert_key)
                : claim.is("oil_change_alert_key", null);
            const { data: claimed, error: claimError } = await claim.select("id");
            if (claimError) throw claimError;
            if (claimed && claimed.length > 0) {
                await createNotificationsForUsers(
                    [userId],
                    "엔진오일 교체 필요",
                    oilDueMessage(vehicle),
                    "other",
                    JSON.stringify({
                        kind: "vehicle_oil_due",
                        route: "/vehicles",
                        vehicle_id: vehicle.id,
                        plate: vehicle.plate,
                        after_oil_km: getKmAfterEngineOil(
                            vehicle.current_km,
                            vehicle.engine_oil_km
                        ),
                    })
                );
                vehicle.oil_change_alert_key = oilKey;
            }
        } else if (!oilDue && vehicle.oil_change_alert_key) {
            const { error } = await supabase
                .from("vehicles")
                .update({ oil_change_alert_key: null })
                .eq("id", vehicle.id);
            if (error) throw error;
            vehicle.oil_change_alert_key = null;
        }
    }
}

export async function listVehiclesForAssigneeAlerts(): Promise<VehicleRecord[]> {
    const { data, error } = await supabase
        .from("vehicles")
        .select(VEHICLE_ALERT_SELECT);
    if (error) throw error;
    return (data ?? []) as VehicleRecord[];
}
