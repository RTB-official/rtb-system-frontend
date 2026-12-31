import type { ReactNode } from "react";

interface FullScreenNoticeProps {
    title: string;
    description: string;
    /** 버튼 */
    actions: ReactNode;
    /** 오류 내용처럼 캡처해서 보낼 글 */
    detail?: string;
}

/** 화면 대신 띄우는 안내. 오류가 났거나 내 정보를 못 읽었을 때 쓴다 */
export default function FullScreenNotice({
    title,
    description,
    actions,
    detail,
}: FullScreenNoticeProps) {
    return (
        <div
            role="alert"
            className="flex min-h-dvh items-center justify-center bg-white px-5 py-10"
        >
            <div className="flex w-full max-w-[440px] flex-col items-center gap-6 text-center">
                <div className="flex flex-col gap-2">
                    <h1 className="text-[22px] font-semibold text-gray-900">{title}</h1>
                    <p className="text-balance break-keep text-[15px] leading-relaxed text-gray-600">{description}</p>
                </div>
                <div className="flex justify-center gap-2">{actions}</div>
                {detail ? (
                    <div className="w-full max-h-[40vh] select-text overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-xl bg-gray-50 p-4 text-[13px] leading-relaxed text-gray-600">
                        {detail}
                    </div>
                ) : null}
            </div>
        </div>
    );
}
