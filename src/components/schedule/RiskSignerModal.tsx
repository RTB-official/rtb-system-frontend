import { useState } from "react";
import type { RiskSigner } from "../../hooks/useRiskSigners";
import {
    SIGNATURE_PEN_WIDTH,
    createDrawnSignature,
    fitSignature,
    strokesToPath,
    type Point,
} from "../../lib/formSignature";
import Button from "../common/Button";
import Input from "../common/Input";
import { IconEdit } from "../icons/Icons";
import BaseModal from "../ui/BaseModal";
import FormSignatureImageButton from "./FormSignatureImageButton";
import FormSignatureLayer from "./FormSignatureLayer";

/** 서명을 보여 주고 직접 쓰는 자리의 크기 (pt) */
const PAD = { x: 0, y: 0, width: 240, height: 84 };
const PAD_INSET = { x: 16, y: 10, width: 208, height: 64 };

type RiskSignerModalProps = {
    title: string;
    signer: RiskSigner;
    /** 고를 수 있는 이름. 없으면 이름을 바꿀 수 없다 */
    names?: string[];
    /** 다른 칸에 이미 들어간 이름 */
    usedNames?: string[];
    onClose: () => void;
};

/** 서명 칸 하나: 누가 서명하는지와 그 사람의 서명 */
export default function RiskSignerModal({
    title,
    signer,
    names,
    usedNames = [],
    onClose,
}: RiskSignerModalProps) {
    const [drawing, setDrawing] = useState(false);
    const [strokes, setStrokes] = useState<Point[][]>([]);
    const name = signer.name.trim();
    const { signature, registered, isCustom } = signer;
    const placement = signature ? fitSignature(signature.aspect, PAD_INSET) : null;

    const stopDrawing = () => {
        setDrawing(false);
        setStrokes([]);
    };
    const changeName = (next: string) => {
        stopDrawing();
        signer.setName(next);
    };
    const finishDrawing = () => {
        const drawn = createDrawnSignature(strokes);
        if (drawn) signer.setCustom(drawn.signature);
        stopDrawing();
    };

    return (
        <BaseModal
            isOpen
            onClose={onClose}
            title={title}
            footer={
                <Button type="button" size="lg" fullWidth disabled={drawing} onClick={onClose}>
                    확인
                </Button>
            }
        >
            <div className="flex flex-col gap-5">
                {names ? (
                    <div className="flex flex-col gap-3">
                        <Input
                            label="이름"
                            value={signer.name}
                            maxLength={20}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="이름 입력"
                            onChange={changeName}
                        />
                        <div className="flex flex-wrap gap-1.5">
                            {names.map((item) => (
                                <button
                                    key={item}
                                    type="button"
                                    aria-pressed={item === name}
                                    disabled={item !== name && usedNames.includes(item)}
                                    onClick={() => changeName(item)}
                                    className={`h-9 rounded-lg border px-3 text-sm transition-colors disabled:cursor-not-allowed disabled:border-gray-100 disabled:bg-gray-50 disabled:text-gray-300 ${
                                        item === name
                                            ? "border-gray-800 bg-gray-800 text-white"
                                            : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                                    }`}
                                >
                                    {item}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <p className="text-base font-medium text-gray-900">{name}</p>
                )}

                <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium text-gray-700">서명</span>
                    <div
                        className={`relative w-full overflow-hidden rounded-xl border bg-white ${
                            drawing ? "border-blue-500" : "border-gray-200"
                        }`}
                        style={{ aspectRatio: `${PAD.width} / ${PAD.height}` }}
                    >
                        {drawing ? (
                            <FormSignatureLayer
                                page={PAD}
                                signature={null}
                                placement={null}
                                onPlacementChange={() => {}}
                                drawing
                                strokes={strokes}
                                onStrokesChange={setStrokes}
                            />
                        ) : signature && placement ? (
                            <svg
                                viewBox={`0 0 ${PAD.width} ${PAD.height}`}
                                className="absolute inset-0 h-full w-full"
                                role="img"
                                aria-label={`${name} 서명`}
                            >
                                {signature.kind === "image" ? (
                                    <image href={signature.url} {...placement} />
                                ) : (
                                    <path
                                        d={strokesToPath(
                                            signature.strokes,
                                            placement.width,
                                            placement.height
                                        )}
                                        transform={`translate(${placement.x} ${placement.y})`}
                                        fill="none"
                                        stroke="#000"
                                        strokeWidth={SIGNATURE_PEN_WIDTH}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                )}
                            </svg>
                        ) : (
                            <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-500">
                                {!name
                                    ? "이름을 먼저 정하세요."
                                    : registered.status === "loading"
                                      ? "등록된 서명 불러오는 중"
                                      : registered.status === "error"
                                        ? "서명을 불러오지 못했습니다."
                                        : registered.status === "ready"
                                          ? "서명 없음"
                                          : "등록된 서명이 없습니다."}
                            </div>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {drawing ? (
                            <>
                                <Button type="button" variant="outline" onClick={stopDrawing}>
                                    취소
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={strokes.length === 0}
                                    onClick={() => setStrokes([])}
                                >
                                    지우기
                                </Button>
                                <Button
                                    type="button"
                                    disabled={strokes.length === 0}
                                    onClick={finishDrawing}
                                >
                                    서명 넣기
                                </Button>
                            </>
                        ) : (
                            <>
                                {registered.status === "ready" && (isCustom || !signature) ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={!name}
                                        onClick={signer.restoreRegistered}
                                    >
                                        등록된 서명
                                    </Button>
                                ) : null}
                                {registered.status === "error" ? (
                                    <Button type="button" variant="outline" onClick={signer.retry}>
                                        다시 시도
                                    </Button>
                                ) : null}
                                <Button
                                    type="button"
                                    variant="outline"
                                    icon={<IconEdit className="h-4 w-4" />}
                                    disabled={!name}
                                    onClick={() => setDrawing(true)}
                                >
                                    직접 쓰기
                                </Button>
                                <FormSignatureImageButton
                                    disabled={!name}
                                    onLoad={signer.setCustom}
                                />
                                {signature ? (
                                    <Button type="button" variant="outline" onClick={signer.remove}>
                                        서명 빼기
                                    </Button>
                                ) : null}
                            </>
                        )}
                    </div>
                </div>
            </div>
        </BaseModal>
    );
}
