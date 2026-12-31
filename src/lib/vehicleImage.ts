/** 차량 사진은 RTB 로고와 같이 public 정적 파일로 둔다. 목록 카드와 이후 상세에서도 이 함수를 쓴다. */

const VEHICLE_IMAGE_DIR = "/images/vehicles";

function normalizeVehicleText(value?: string | null) {
    return (value || "").replace(/\s+/g, "").toLowerCase();
}

function isWhite(color: string) {
    return color === "흰색" || color === "하양" || color === "백색" || color === "white";
}

function isBlue(color: string) {
    return color === "청색" || color === "파랑" || color === "파란색" || color === "blue";
}

function isBlack(color: string) {
    return color.includes("검정") || color === "검은색" || color === "black";
}

/** 차종·색상에 맞는 정적 이미지 경로. 매칭이 없으면 null을 돌려 기본 아이콘을 쓰게 한다. */
export function getVehicleImageSrc(type?: string | null, color?: string | null): string | null {
    const normalizedType = normalizeVehicleText(type);
    const normalizedColor = normalizeVehicleText(color);

    if (normalizedType.includes("봉고3") && isWhite(normalizedColor)) {
        return `${VEHICLE_IMAGE_DIR}/bongo3-white.webp`;
    }
    if (normalizedType.includes("포터2") && isWhite(normalizedColor)) {
        return `${VEHICLE_IMAGE_DIR}/porter2-white.webp`;
    }
    if (normalizedType.includes("포터2") && isBlue(normalizedColor)) {
        return `${VEHICLE_IMAGE_DIR}/porter2-blue.webp`;
    }
    if (normalizedType.includes("카니발") && isBlack(normalizedColor)) {
        return `${VEHICLE_IMAGE_DIR}/carnival-black.webp`;
    }
    return null;
}
