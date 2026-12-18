//header.tsx
import React from "react";
import { IconMenu } from "../icons/Icons";

interface HeaderProps {
    title: string;
    onMenuClick?: () => void;
    leftContent?: React.ReactNode;
    rightContent?: React.ReactNode;
    bottomContent?: React.ReactNode;
    /** 데스크탑에서도 메뉴 버튼 표시 여부 */
    showMenuOnDesktop?: boolean;
    /** 타이틀 바(하단 고정 영역 제외) 측정용 */
    chromeRef?: React.Ref<HTMLDivElement>;
}

export default function Header({
    title,
    onMenuClick,
    leftContent,
    rightContent,
    bottomContent,
    showMenuOnDesktop = false,
    chromeRef,
}: HeaderProps) {
    return (
        <div className="sticky top-0 z-10 flex shrink-0 flex-col bg-white">
            <div
                ref={chromeRef}
                className={`flex h-14 min-h-0 items-center justify-between gap-2 border-b border-gray-200 px-3 md:h-18 md:px-4 lg:px-10 ${
                    bottomContent ? "shadow-sm" : ""
                }`}
            >
                <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-3">
                    {onMenuClick && (
                        <button
                            onClick={onMenuClick}
                            className={showMenuOnDesktop ? "p-1.5 md:p-2 rounded-lg hover:bg-gray-100 text-gray-700 shrink-0" : "lg:hidden p-1.5 md:p-2 rounded-lg hover:bg-gray-100 text-gray-700 shrink-0"}
                            aria-label="메뉴 열기"
                        >
                            <IconMenu />
                        </button>
                    )}
                    {leftContent && <div className="shrink-0">{leftContent}</div>}
                    <h1 className="truncate text-base font-semibold text-gray-800 md:text-[24px]">
                        {title}
                    </h1>
                </div>
                {rightContent && (
                    <div className="flex shrink-0 items-center gap-1.5 md:gap-2">{rightContent}</div>
                )}
            </div>
            {bottomContent ? <div>{bottomContent}</div> : null}
        </div>
    );
}
