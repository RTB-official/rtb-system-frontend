import type { ScheduleSheetRow } from "./scheduleTableShared";

/** 일정 등록 표의 「양식 작성」 버튼과 각 양식 페이지가 함께 쓰는 목록. */
export const SCHEDULE_FORMS = [
    { key: "hyundai", label: "현대" },
    { key: "hanwha", label: "한화" },
    { key: "unipass", label: "유니패스" },
] as const;

export type ScheduleFormKey = (typeof SCHEDULE_FORMS)[number]["key"];

/** 「ANE MAERSK」처럼 영어로만 된 선명. 「HMDS593」 · 「A-83」처럼 숫자가 든 호선 번호는 아니다 */
const ENGLISH_SHIP_NAME = /^(?=.*[a-z])[a-z\s.,'’&/()-]+$/is;

/** 이 줄에 필요한 양식. 선명과 작업 장소로 정하고, 둘 다 맞으면 둘 다 나온다 */
export function getScheduleRowForms({
    shipName,
    workLocation,
}: Pick<ScheduleSheetRow, "shipName" | "workLocation">) {
    // 「HD중공업⏎EMD 1-1」처럼 줄을 바꾸거나 띄어 적기도 한다
    const location = workLocation.replace(/\s+/g, "").toUpperCase();
    const needed: Record<ScheduleFormKey, boolean> = {
        hyundai: location.includes("HD중공업"),
        hanwha: location.includes("한화엔진"),
        unipass: ENGLISH_SHIP_NAME.test(shipName),
    };
    return SCHEDULE_FORMS.filter((form) => needed[form.key]);
}

export function findScheduleForm(key: string | undefined) {
    return SCHEDULE_FORMS.find((form) => form.key === key) ?? null;
}
