import type { FormSignatureState } from "../../hooks/useFormSignature";
import Button from "../common/Button";
import { IconEdit } from "../icons/Icons";
import FormSignatureImageButton from "./FormSignatureImageButton";

/** 서명 그리기 · 불러오기 · 빼기 버튼과 상태 */
export default function FormSignatureFields({
    state,
    homeLabel = "(인) 자리로",
}: {
    state: FormSignatureState;
    homeLabel?: string;
}) {
    const { leader, drawing, hidden, signature } = state;
    const { status, retry } = leader.registered;

    return (
        <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-gray-700">서명</span>
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    variant="outline"
                    icon={<IconEdit className="h-4 w-4" />}
                    disabled={!leader.leaderName || drawing}
                    onClick={state.startDrawing}
                >
                    직접 그리기
                </Button>
                <FormSignatureImageButton
                    disabled={!leader.leaderName || drawing}
                    onLoad={state.setImage}
                />
                {hidden && leader.isCustom ? (
                    <Button type="button" variant="outline" disabled={drawing} onClick={state.show}>
                        서명 다시 넣기
                    </Button>
                ) : null}
                {(leader.isCustom || hidden) && status === "ready" ? (
                    <Button
                        type="button"
                        variant="outline"
                        disabled={drawing}
                        onClick={state.restoreRegistered}
                    >
                        등록된 서명
                    </Button>
                ) : null}
                {signature && state.isMoved ? (
                    <Button
                        type="button"
                        variant="outline"
                        disabled={drawing}
                        onClick={state.resetPlacement}
                    >
                        {homeLabel}
                    </Button>
                ) : null}
                {signature ? (
                    <Button type="button" variant="outline" disabled={drawing} onClick={state.hide}>
                        서명 빼기
                    </Button>
                ) : null}
            </div>
            {state.loading ? <p className="text-sm text-gray-500">등록된 서명 불러오는 중</p> : null}
            {leader.notRegistered && !leader.isCustom ? (
                <p className="text-sm text-gray-500">등록된 서명이 없습니다.</p>
            ) : null}
            {status === "error" && !leader.isCustom ? (
                <div className="flex items-center gap-2 text-sm text-red-500">
                    서명을 불러오지 못했습니다.
                    <Button type="button" variant="outline" size="sm" onClick={retry}>
                        다시 시도
                    </Button>
                </div>
            ) : null}
        </div>
    );
}
