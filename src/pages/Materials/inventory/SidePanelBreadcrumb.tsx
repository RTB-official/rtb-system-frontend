import { Fragment } from "react";

export type SidePanelCrumb = {
    label: string;
    /** 있으면 클릭 가능한 이전 경로 */
    onClick?: () => void;
};

interface SidePanelBreadcrumbProps {
    items: SidePanelCrumb[];
    className?: string;
}

/** 모바일 사이드패널 스택 경로. 이전 구간 클릭 시 해당 단계로 복귀 */
export default function SidePanelBreadcrumb({
    items,
    className = "",
}: SidePanelBreadcrumbProps) {
    if (items.length === 0) return null;

    return (
        <nav
            aria-label="패널 경로"
            className={`flex min-w-0 items-center gap-1 overflow-hidden ${className}`}
        >
            {items.map((item, index) => {
                const isLast = index === items.length - 1;
                return (
                    <Fragment key={`${item.label}-${index}`}>
                        {index > 0 ? (
                            <span className="shrink-0 text-gray-300" aria-hidden>
                                /
                            </span>
                        ) : null}
                        {item.onClick && !isLast ? (
                            <button
                                type="button"
                                onClick={item.onClick}
                                className="min-w-0 shrink truncate text-left text-sm text-gray-500 hover:text-gray-800"
                            >
                                {item.label}
                            </button>
                        ) : (
                            <span
                                className={`min-w-0 truncate text-sm ${
                                    isLast
                                        ? "font-semibold text-gray-900"
                                        : "text-gray-500"
                                }`}
                            >
                                {item.label}
                            </span>
                        )}
                    </Fragment>
                );
            })}
        </nav>
    );
}
