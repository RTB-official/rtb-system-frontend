import { Component, type ReactNode } from "react";
import Button from "./Button";
import FullScreenNotice from "./FullScreenNotice";
import { isImportFailure } from "../../lib/importWithRetry";

interface ErrorBoundaryProps {
    children: ReactNode;
    /** 이 값이 바뀌면 오류 화면을 걷고 다시 그린다 (다른 페이지로 옮겼을 때) */
    resetKey?: string;
}

interface ErrorBoundaryState {
    failure: { error: unknown; path: string; at: Date } | null;
    /** 오류가 났을 때의 resetKey */
    failedKey?: string;
}

/** 오류가 난 위치. 배포 파일은 이름이 줄어 있어서 「파일:줄:칸」만 뽑는다 */
function errorPositions(error: unknown): string[] {
    const stack = error instanceof Error ? (error.stack ?? "") : "";
    const found = stack.match(/[\w.-]+\.(?:js|tsx?)(?:\?[^:\s]*)?:\d+:\d+/g) ?? [];
    return [...new Set(found)].slice(0, 4);
}

/**
 * 화면을 그리다 난 오류를 받아 오류 화면을 보여 준다.
 * 이것이 없으면 React 가 화면 전체를 지워서 백지가 된다.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { failure: null };

    static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
        return {
            failure: { error, path: window.location.pathname, at: new Date() },
            failedKey: undefined,
        };
    }

    static getDerivedStateFromProps(
        props: ErrorBoundaryProps,
        state: ErrorBoundaryState
    ): ErrorBoundaryState | null {
        if (!state.failure || props.resetKey === undefined) return null;
        if (state.failedKey === undefined) return { ...state, failedKey: props.resetKey };
        if (state.failedKey !== props.resetKey) return { failure: null, failedKey: undefined };
        return null;
    }

    render() {
        const { failure } = this.state;
        if (!failure) return this.props.children;

        const { error, path, at } = failure;
        const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        const missingFile = isImportFailure(message);

        return (
            <FullScreenNotice
                title={missingFile ? "화면을 불러오지 못했습니다." : "화면에 오류가 발생했습니다."}
                description={
                    missingFile
                        ? "인터넷 연결을 확인한 뒤 새로고침해 주세요."
                        : "새로고침해 주세요. 계속 발생하면 이 화면을 캡처해 알려 주세요."
                }
                actions={
                    <>
                        <Button size="lg" onClick={() => window.location.reload()}>
                            새로고침
                        </Button>
                        <Button
                            size="lg"
                            variant="outline"
                            onClick={() => window.location.assign("/")}
                        >
                            처음으로
                        </Button>
                    </>
                }
                detail={[
                    message,
                    ...errorPositions(error),
                    "",
                    `주소: ${path}`,
                    `시각: ${at.toLocaleString("ko-KR")}`,
                ].join("\n")}
            />
        );
    }
}
