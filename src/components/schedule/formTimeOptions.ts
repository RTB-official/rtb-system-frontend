export const DEFAULT_START_TIME = "08:00";
export const DEFAULT_END_TIME = "20:00";
/** 00:00 ~ 24:00, 30분 간격 */
export const FORM_TIME_OPTIONS = Array.from({ length: 49 }, (_, index) => {
    const time = `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`;
    return { value: time, label: time };
});
