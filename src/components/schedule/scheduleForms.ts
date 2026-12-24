/** 일정 등록 표의 「양식 작성」 버튼과 각 양식 페이지가 함께 쓰는 목록. */
export const SCHEDULE_FORMS = [
    { key: "hyundai", label: "현대" },
    { key: "hanwha", label: "한화" },
    { key: "unipass", label: "유니패스" },
] as const;

export type ScheduleFormKey = (typeof SCHEDULE_FORMS)[number]["key"];

export function findScheduleForm(key: string | undefined) {
    return SCHEDULE_FORMS.find((form) => form.key === key) ?? null;
}
