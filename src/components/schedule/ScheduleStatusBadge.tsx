import type { CSSProperties } from "react";
import type { ScheduleStatusOption, ScheduleStatusTone } from "./scheduleStatusOptions";

const TONE_CLASS: Record<
    ScheduleStatusTone,
    { wrap: string; icon: string }
> = {
    green: {
        wrap: "border-emerald-200 bg-emerald-50 text-emerald-700",
        icon: "text-emerald-600",
    },
    orange: {
        wrap: "border-orange-200 bg-orange-50 text-orange-600",
        icon: "text-orange-500",
    },
    gray: {
        wrap: "border-gray-200 bg-gray-100 text-gray-600",
        icon: "text-gray-500",
    },
    blue: {
        wrap: "border-sky-200 bg-sky-50 text-sky-700",
        icon: "text-sky-600",
    },
    red: {
        wrap: "border-rose-200 bg-rose-50 text-rose-600",
        icon: "text-rose-500",
    },
};

function StatusIcon({
    icon,
    className = "",
}: {
    icon: ScheduleStatusOption["icon"];
    className?: string;
}) {
    const common = `h-3.5 w-3.5 shrink-0 ${className}`;
    if (icon === "check") {
        return (
            <svg className={common} viewBox="0 0 16 16" fill="none" aria-hidden>
                <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
                <path
                    d="M5.2 8.1l1.8 1.8 3.8-3.8"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        );
    }
    if (icon === "clock") {
        return (
            <svg className={common} viewBox="0 0 16 16" fill="none" aria-hidden>
                <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
                <path
                    d="M8 4.8V8l2.2 1.4"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        );
    }
    if (icon === "minus") {
        return (
            <svg className={common} viewBox="0 0 16 16" fill="none" aria-hidden>
                <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
                <path
                    d="M5 8h6"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                />
            </svg>
        );
    }
    if (icon === "box") {
        return (
            <svg className={common} viewBox="0 0 16 16" fill="none" aria-hidden>
                <path
                    d="M2.8 5.2L8 2.6l5.2 2.6v5.6L8 13.4l-5.2-2.6V5.2z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                />
                <path
                    d="M2.8 5.2L8 7.8l5.2-2.6M8 7.8V13.4"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        );
    }
    return (
        <svg className={common} viewBox="0 0 16 16" fill="none" aria-hidden>
            <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
            <path
                d="M8 4.8v4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
            />
            <circle cx="8" cy="11.2" r="0.7" fill="currentColor" />
        </svg>
    );
}

type ScheduleStatusBadgeProps = {
    option: ScheduleStatusOption;
    className?: string;
};

export default function ScheduleStatusBadge({
    option,
    className = "",
}: ScheduleStatusBadgeProps) {
    const tone = TONE_CLASS[option.tone];
    return (
        <span
            className={`inline-flex w-[5.75rem] max-w-full items-center justify-center gap-0.5 rounded-full border px-1.5 py-1 text-[10px] font-semibold leading-none ${tone.wrap} ${className}`}
        >
            <StatusIcon icon={option.icon} className={tone.icon} />
            <span className="truncate">{option.label}</span>
        </span>
    );
}

/**
 * 캘린더 막대 꼬리표.
 * 할 일이 남은 상태(출입신청 필요 · 승인대기중)는 색을 꽉 채워 눈에 띄게,
 * 끝난 상태(승인완료)는 옅게 — 막대 색(팀장 색) 위에서도 읽히도록 흰 테두리를 둔다.
 */
const BAR_TAG_CLASS: Record<ScheduleStatusTone, { wrap: string; icon: string }> = {
    red: { wrap: "bg-rose-600 text-white", icon: "text-white" },
    orange: { wrap: "bg-orange-500 text-white", icon: "text-white" },
    green: {
        wrap: "bg-emerald-50 text-emerald-700",
        icon: "text-emerald-600",
    },
    blue: { wrap: "bg-sky-50 text-sky-700", icon: "text-sky-600" },
    gray: { wrap: "bg-gray-100 text-gray-600", icon: "text-gray-500" },
};

export function ScheduleStatusBarTag({
    option,
    iconOnly = false,
    className = "",
    style,
}: {
    option: ScheduleStatusOption;
    /** 좁은 화면: 글자 없이 아이콘만 */
    iconOnly?: boolean;
    className?: string;
    style?: CSSProperties;
}) {
    const tone = BAR_TAG_CLASS[option.tone];
    return (
        <span
            aria-hidden
            className={`inline-flex items-center gap-0.5 rounded-full shadow-[0_0_0_1.5px_#fff,0_1px_2px_rgba(0,0,0,0.18)] ${
                iconOnly ? "h-4 w-4 justify-center" : "h-[18px] px-1.5"
            } ${tone.wrap} ${className}`}
            style={style}
        >
            <StatusIcon icon={option.icon} className={tone.icon} />
            {iconOnly ? null : (
                <span className="truncate text-[11px] font-semibold leading-none">
                    {option.label}
                </span>
            )}
        </span>
    );
}
