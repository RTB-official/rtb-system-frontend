/** 목록에 만료 임박 기준이 없어서, 알림과 같은 30일을 쓴다. */
export const VEHICLE_DUE_SOON_DAYS = 30;

export type VehicleDueStatus = "ok" | "soon" | "expired";

export type VehicleDueInfo = {
    daysLeft: number;
    label: string;
    status: VehicleDueStatus;
};

function parseIsoDateLocal(value?: string | null) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((value || "").trim());
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function startOfLocalDay(date: Date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatVehicleDotDate(value?: string | null) {
    const raw = (value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10).replace(/-/g, ".");
    return raw || "—";
}

function parseIsoDateParts(value?: string | null) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((value || "").trim());
    if (!match) return null;
    return {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
    };
}

function getKoreaDateParts(now: Date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(now);
    const read = (type: string) =>
        Number(parts.find((part) => part.type === type)?.value || 0);
    return { year: read("year"), month: read("month"), day: read("day") };
}

function toUtcDay(parts: { year: number; month: number; day: number }) {
    return Date.UTC(parts.year, parts.month - 1, parts.day);
}

/** 한국 날짜 기준으로 기록일부터 오늘까지 지난 일수. 날짜가 없으면 null. */
export function getVehicleElapsedDays(
    isoDate?: string | null,
    now: Date = new Date()
): number | null {
    const target = parseIsoDateParts(isoDate);
    if (!target) return null;
    return Math.round(
        (toUtcDay(getKoreaDateParts(now)) - toUtcDay(target)) / (24 * 60 * 60 * 1000)
    );
}

/** 경과일 배지 문구. '최신화 82일 지남'처럼 표시한다. */
export function formatVehicleElapsedBadge(
    isoDate?: string | null,
    now: Date = new Date()
) {
    const days = getVehicleElapsedDays(isoDate, now);
    if (days == null) return "미등록";
    if (days < 0) return "날짜 확인";
    if (days === 0) return "최신화 오늘";
    return `최신화 ${days}일 지남`;
}

/** 목록용 짧은 경과 배지. 61일 이상이면 최신화가 필요하다. */
export const VEHICLE_KM_STALE_DAYS = 61;

export type VehicleListElapsedBadge = {
    days: number | null;
    label: string;
    shortLabel: string;
    stale: boolean;
};

export function getVehicleListElapsedBadge(
    isoDate?: string | null,
    now: Date = new Date()
): VehicleListElapsedBadge {
    const days = getVehicleElapsedDays(isoDate, now);
    if (days == null) {
        return { days, label: "미등록", shortLabel: "미등록", stale: false };
    }
    if (days < 0) {
        return { days, label: "날짜 확인", shortLabel: "날짜 확인", stale: false };
    }
    if (days === 0) {
        return { days, label: "오늘", shortLabel: "오늘", stale: false };
    }
    if (days >= VEHICLE_KM_STALE_DAYS) {
        return {
            days,
            label: `${days}일 경과 · 최신화 필요`,
            shortLabel: `${days}일 경과`,
            stale: true,
        };
    }
    return {
        days,
        label: `${days}일 경과`,
        shortLabel: `${days}일 경과`,
        stale: false,
    };
}

/** 모바일 목록용 짧은 경과 문구. '195일 전'처럼 표시한다. */
export function formatVehicleMobileElapsedBadge(
    isoDate?: string | null,
    now: Date = new Date()
) {
    const days = getVehicleElapsedDays(isoDate, now);
    if (days == null) return "미등록";
    if (days < 0) return "날짜 확인";
    if (days === 0) return "오늘";
    return `${days}일 전`;
}

export function getVehicleDueInfo(
    isoDate?: string | null,
    today: Date = new Date()
): VehicleDueInfo | null {
    const target = parseIsoDateLocal(isoDate);
    if (!target) return null;
    const daysLeft = Math.round(
        (target.getTime() - startOfLocalDay(today).getTime()) / (24 * 60 * 60 * 1000)
    );
    if (daysLeft < 0) {
        return { daysLeft, label: "만료", status: "expired" };
    }
    if (daysLeft === 0) {
        return { daysLeft, label: "D-day", status: "soon" };
    }
    if (daysLeft <= VEHICLE_DUE_SOON_DAYS) {
        return { daysLeft, label: `D-${daysLeft}`, status: "soon" };
    }
    return { daysLeft, label: `D-${daysLeft}`, status: "ok" };
}

export function isVehicleDueSoon(
    inspection?: string | null,
    contractEnd?: string | null,
    today: Date = new Date()
) {
    return [inspection, contractEnd].some((value) => {
        const info = getVehicleDueInfo(value, today);
        return !!info && info.daysLeft >= 0 && info.daysLeft <= VEHICLE_DUE_SOON_DAYS;
    });
}
