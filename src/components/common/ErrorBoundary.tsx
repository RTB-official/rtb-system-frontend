import { Component, type ReactNode } from "react";
import Button from "./Button";
import FullScreenNotice from "./FullScreenNotice";
import PageSkeleton from "./PageSkeleton";
import { isImportFailure } from "../../lib/importWithRetry";
import { findNewVersion, reloadToVersion } from "../../lib/newVersion";

/** 새로고침을 불렀는데도 그대로면 이만큼 뒤에 안내를 띄운다 */
const RELOAD_WAIT_MS = 8000;

interface ErrorBoundaryProps {
    children: ReactNode;
    /** 이 값이 바뀌면 오류 화면을 걷고 다시 그린다 (다른 페이지로 옮겼을 때) */
    resetKey?: string;
}

interface ErrorBoundaryState {
    failure: { error: unknown; path: string; at: Date } | null;
    /** 오류가 났을 때의 resetKey */
    failedKey?: string;
    /** 화면 파일이 없어서 새 버전이 나왔는지 보는 중. 이때는 안내 대신 기다림 화면을 띄운다 */
    checking?: boolean;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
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
            checking: isImportFailure(errorMessage(error)),
        };
    }

    static getDerivedStateFromProps(
        props: ErrorBoundaryProps,
        state: ErrorBoundaryState
    ): ErrorBoundaryState | null {
        if (!state.failure || props.resetKey === undefined) return null;
        if (state.failedKey === undefined) return { ...state, failedKey: props.resetKey };
        if (state.failedKey !== props.resetKey) return { failure: null, failedKey: undefined, checking: false };
        return null;
    }

    componentDidCatch(error: unknown) {
        if (isImportFailure(errorMessage(error))) void this.moveToNewVersion(error);
    }

    /** 재배포로 옛 파일이 없어진 것이면 새로고침하고, 아니면 안내를 띄운다 */
    private async moveToNewVersion(error: unknown) {
        const version = await findNewVersion();
        // 보는 사이에 다른 페이지로 옮겼으면 그대로 둔다
        const stillHere = () => this.state.failure?.error === error;
        if (!stillHere()) return;
        if (version && reloadToVersion(version)) {
            await new Promise((resolve) => setTimeout(resolve, RELOAD_WAIT_MS));
            if (!stillHere()) return;
        }
        this.setState({ checking: false });
    }

    render() {
        const { failure, checking } = this.state;
        if (!failure) return this.props.children;
        if (checking) return <PageSkeleton />;

        const { error, path, at } = failure;
        const message = errorMessage(error);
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
