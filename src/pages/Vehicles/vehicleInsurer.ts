/** 상세 보기에서만 보험사 한 필드를 나눠 보여 준다. 수정·저장 값은 원문 그대로 둔다. */

export type VehicleInsurerDisplay = {
    matched: boolean;
    insurer: string;
    emergency: string;
    changeDate: string;
};

function formatChangeDate(raw: string): string | null {
    const value = raw.trim();
    const fourDigit = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(value);
    if (fourDigit) {
        return `${fourDigit[1]}.${fourDigit[2].padStart(2, "0")}.${fourDigit[3].padStart(2, "0")}`;
    }
    const twoDigit = /^(\d{2})[./-](\d{1,2})[./-](\d{1,2})$/.exec(value);
    if (twoDigit) {
        return `20${twoDigit[1]}.${twoDigit[2].padStart(2, "0")}.${twoDigit[3].padStart(2, "0")}`;
    }
    return null;
}

function looksLikePhone(raw: string): boolean {
    const value = raw.trim();
    const digits = value.replace(/\D/g, "");
    return digits.length >= 8 && /^[\d-]+$/.test(value);
}

export function parseVehicleInsurerDisplay(
    value?: string | null
): VehicleInsurerDisplay {
    const raw = (value || "").trim();
    if (!raw) {
        return { matched: false, insurer: "", emergency: "", changeDate: "" };
    }

    const parts = raw.split("/").map((part) => part.trim()).filter(Boolean);
    if (parts.length !== 3) {
        return { matched: false, insurer: raw, emergency: "", changeDate: "" };
    }

    const [insurer, emergency, datePart] = parts;
    const changeDate = formatChangeDate(datePart);
    if (!insurer || !looksLikePhone(emergency) || !changeDate) {
        return { matched: false, insurer: raw, emergency: "", changeDate: "" };
    }

    return { matched: true, insurer, emergency, changeDate };
}

export function getKmAfterEngineOil(
    currentKm?: string | null,
    engineOilKm?: string | null
): number | null {
    const currentDigits = (currentKm || "").replace(/\D/g, "");
    const oilDigits = (engineOilKm || "").replace(/\D/g, "");
    if (!currentDigits || !oilDigits) return null;
    const diff = Number(currentDigits) - Number(oilDigits);
    if (!Number.isFinite(diff) || diff < 0) return null;
    return diff;
}

/** 엔진오일 교체 후 이 거리를 넘기면 교체가 필요하다. */
export const ENGINE_OIL_CHANGE_KM = 10000;

export function isEngineOilChangeDue(
    currentKm?: string | null,
    engineOilKm?: string | null
) {
    const afterOilKm = getKmAfterEngineOil(currentKm, engineOilKm);
    return afterOilKm != null && afterOilKm > ENGINE_OIL_CHANGE_KM;
}

export function formatEngineOilChangeHint(afterOilKm: number) {
    return `엔진오일 교체 필요 · 교체 후 ${afterOilKm.toLocaleString("ko-KR")}km 주행`;
}
