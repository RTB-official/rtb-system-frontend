import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
    SIGNATURE_PEN_WIDTH,
    strokesToPath,
    type FormPageBox,
    type FormSignature,
    type Point,
    type SignaturePlacement,
} from "../../lib/formSignature";

/** 서명을 줄일 수 있는 가장 작은 폭 (pt) */
const MIN_WIDTH = 10;

type FormSignatureLayerProps = {
    page: FormPageBox;
    signature: FormSignature | null;
    placement: SignaturePlacement | null;
    onPlacementChange: (placement: SignaturePlacement) => void;
    /** true 면 양식 위에 직접 그린다 */
    drawing: boolean;
    strokes: Point[][];
    onStrokesChange: (update: (prev: Point[][]) => Point[][]) => void;
};

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), Math.max(min, max));
}

type DragState = {
    pointerId: number;
    mode: "move" | "resize";
    startX: number;
    startY: number;
    origin: SignaturePlacement;
};

/** 양식 미리보기 위에 겹치는 서명. 끌어서 옮기고, 모서리로 크기를 바꾸고, 직접 그린다. */
export default function FormSignatureLayer({
    page,
    signature,
    placement,
    onPlacementChange,
    drawing,
    strokes,
    onStrokesChange,
}: FormSignatureLayerProps) {
    const layerRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<DragState | null>(null);
    const penRef = useRef<number | null>(null);
    const [active, setActive] = useState(false);

    /** 화면 픽셀 1 이 양식에서 몇 pt 인지 */
    const ptPerPx = () => page.width / (layerRef.current?.clientWidth || page.width);

    const toPagePoint = (event: { clientX: number; clientY: number }): Point => {
        const rect = layerRef.current!.getBoundingClientRect();
        return {
            x: clamp(((event.clientX - rect.left) / rect.width) * page.width, 0, page.width),
            y: clamp(((event.clientY - rect.top) / rect.height) * page.height, 0, page.height),
        };
    };

    const moveTo = (next: SignaturePlacement) =>
        onPlacementChange({
            ...next,
            x: clamp(next.x, 0, page.width - next.width),
            y: clamp(next.y, 0, page.height - next.height),
        });

    const startDrag = (event: PointerEvent<HTMLElement>, mode: DragState["mode"]) => {
        if (!placement || event.button !== 0 || dragRef.current) return;
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
            pointerId: event.pointerId,
            mode,
            startX: event.clientX,
            startY: event.clientY,
            origin: placement,
        };
        setActive(true);
    };

    const drag = (event: PointerEvent<HTMLElement>) => {
        const state = dragRef.current;
        if (!state || state.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const dx = (event.clientX - state.startX) * ptPerPx();
        const dy = (event.clientY - state.startY) * ptPerPx();
        const { origin } = state;
        if (state.mode === "move") {
            moveTo({ ...origin, x: origin.x + dx, y: origin.y + dy });
            return;
        }
        // 비율을 지키며, 쪽 밖으로 커지지 않게 한다
        const aspect = origin.width / origin.height;
        const wanted = origin.width + (Math.abs(dx) > Math.abs(dy * aspect) ? dx : dy * aspect);
        const width = clamp(
            wanted,
            MIN_WIDTH,
            Math.min(page.width - origin.x, (page.height - origin.y) * aspect)
        );
        onPlacementChange({ ...origin, width, height: width / aspect });
    };

    const endDrag = (event: PointerEvent<HTMLElement>) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        dragRef.current = null;
        setActive(false);
    };

    const nudge = (event: KeyboardEvent<HTMLElement>) => {
        if (!placement) return;
        const step = event.shiftKey ? 5 : 1;
        const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
        };
        const move = moves[event.key];
        if (!move) return;
        event.preventDefault();
        moveTo({ ...placement, x: placement.x + move[0], y: placement.y + move[1] });
    };

    const startStroke = (event: PointerEvent<HTMLDivElement>) => {
        if (!drawing || event.button !== 0 || penRef.current !== null) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        penRef.current = event.pointerId;
        const point = toPagePoint(event);
        onStrokesChange((prev) => [...prev, [point]]);
    };

    const extendStroke = (event: PointerEvent<HTMLDivElement>) => {
        if (penRef.current !== event.pointerId) return;
        const native = event.nativeEvent;
        const samples = native.getCoalescedEvents?.() ?? [];
        const points = (samples.length > 0 ? samples : [native]).map(toPagePoint);
        onStrokesChange((prev) =>
            prev.length === 0
                ? prev
                : [...prev.slice(0, -1), [...prev[prev.length - 1], ...points]]
        );
    };

    const endStroke = (event: PointerEvent<HTMLDivElement>) => {
        if (penRef.current === event.pointerId) penRef.current = null;
    };

    if (drawing) {
        return (
            <div
                ref={layerRef}
                className="absolute inset-0 cursor-crosshair touch-none select-none"
                onPointerDown={startStroke}
                onPointerMove={extendStroke}
                onPointerUp={endStroke}
                onPointerCancel={endStroke}
            >
                <svg
                    viewBox={`0 0 ${page.width} ${page.height}`}
                    className="pointer-events-none h-full w-full"
                    aria-hidden
                >
                    <path
                        d={strokesToPath(strokes)}
                        fill="none"
                        stroke="#000"
                        strokeWidth={SIGNATURE_PEN_WIDTH}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </div>
        );
    }

    return (
        <div ref={layerRef} className="pointer-events-none absolute inset-0">
            {signature && placement ? (
                <div
                    role="group"
                    tabIndex={0}
                    aria-label="서명. 끌거나 방향키로 옮기기"
                    className="group pointer-events-auto absolute cursor-move touch-none select-none outline-none"
                    style={{
                        left: `${(placement.x / page.width) * 100}%`,
                        top: `${(placement.y / page.height) * 100}%`,
                        width: `${(placement.width / page.width) * 100}%`,
                        height: `${(placement.height / page.height) * 100}%`,
                    }}
                    onPointerDown={(event) => startDrag(event, "move")}
                    onPointerMove={drag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onKeyDown={nudge}
                >
                    {/* 서명이 작아도 잡기 쉽도록 잡는 자리를 테두리보다 더 바깥으로 넓힌다 */}
                    <span className="absolute -inset-2.5" aria-hidden />
                    <span
                        className={`pointer-events-none absolute -inset-1 border transition-colors ${
                            active
                                ? "border-blue-500"
                                : "border-blue-300 group-hover:border-blue-500 group-focus:border-blue-500"
                        }`}
                        aria-hidden
                    />
                    {signature.kind === "image" ? (
                        <img
                            src={signature.url}
                            alt="서명"
                            draggable={false}
                            className="pointer-events-none h-full w-full"
                        />
                    ) : (
                        <svg
                            viewBox={`0 0 ${placement.width} ${placement.height}`}
                            className="pointer-events-none h-full w-full overflow-visible"
                            aria-label="서명"
                        >
                            <path
                                d={strokesToPath(
                                    signature.strokes,
                                    placement.width,
                                    placement.height
                                )}
                                fill="none"
                                stroke="#000"
                                strokeWidth={SIGNATURE_PEN_WIDTH}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        </svg>
                    )}
                    <span
                        className="absolute -bottom-4 -right-4 z-10 flex h-6 w-6 cursor-nwse-resize touch-none items-center justify-center"
                        title="크기 조절"
                        onPointerDown={(event) => startDrag(event, "resize")}
                        onPointerMove={drag}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                    >
                        <span className="h-2.5 w-2.5 rounded-full border border-white bg-blue-500 shadow-sm" />
                    </span>
                </div>
            ) : null}
        </div>
    );
}
