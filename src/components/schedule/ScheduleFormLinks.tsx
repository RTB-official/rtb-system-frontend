import type { MouseEvent } from "react";
import { PATHS } from "../../utils/paths";
import { storeScheduleFormRow } from "./scheduleFormHandoff";
import { getScheduleRowForms, type ScheduleFormKey } from "./scheduleForms";
import type { ScheduleSheetRow } from "./scheduleTableShared";

type ScheduleFormLinksProps = {
    row: ScheduleSheetRow;
    /** When true (row multi-select mode), clicks pass through to the row. */
    locked?: boolean;
};

/**
 * 줄마다 붙는 양식 작성 버튼 (현대 · 한화 · 유니패스 중 그 일정에 필요한 것만).
 * 저장하지 않은 일정표가 사라지지 않도록 새 탭에서 연다.
 */
export default function ScheduleFormLinks({ row, locked = false }: ScheduleFormLinksProps) {
    // 누르는 순간의 줄 내용을 적어 두고, 링크가 열리기 전에 주소에 키를 붙인다
    const attachRow = (event: MouseEvent<HTMLAnchorElement>, form: ScheduleFormKey) => {
        const key = storeScheduleFormRow(row);
        event.currentTarget.href = PATHS.scheduleForm(form, key);
    };

    return (
        <div
            className={`flex min-h-[72px] w-full items-center justify-center gap-1 px-1 ${
                locked ? "pointer-events-none" : ""
            }`}
        >
            {getScheduleRowForms(row).map((form) => (
                <a
                    key={form.key}
                    href={PATHS.scheduleForm(form.key)}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={locked ? -1 : undefined}
                    onClick={(event) => attachRow(event, form.key)}
                    onAuxClick={(event) => attachRow(event, form.key)}
                    onContextMenu={(event) => attachRow(event, form.key)}
                    className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-2 text-[11px] font-semibold text-gray-700 outline-none transition-colors hover:border-gray-400 hover:bg-gray-50 active:bg-gray-100 focus-visible:ring-2 focus-visible:ring-sky-300"
                    aria-label={`${form.label} 양식 작성 (새 탭)`}
                >
                    {form.label}
                </a>
            ))}
        </div>
    );
}
