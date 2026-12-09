import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode,
    type Ref,
} from "react";

const MIN_SCALE = 0.25;
const MAX_SCALE = 2.25;
const ZOOM_STEP = 0.15;
/** Tailwind md(768px) 미만 = 모바일 기본 배율 */
const MOBILE_DEFAULT_SCALE = 0.4;
const DESKTOP_DEFAULT_SCALE = 0.9;
const MOBILE_MQ = "(max-width: 767px)";

function clampScale(value: number) {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

function getDefaultScale() {
    if (typeof window === "undefined") return DESKTOP_DEFAULT_SCALE;
    return window.matchMedia(MOBILE_MQ).matches
        ? MOBILE_DEFAULT_SCALE
        : DESKTOP_DEFAULT_SCALE;
}

function touchDistance(a: Touch, b: Touch) {
    const dx = a.clientX - b.clientX;
    const dy = a.clientY - b.clientY;
    return Math.hypot(dx, dy);
}

interface CategoryOrgMapViewportProps {
    children: ReactNode;
    className?: string;
    /** 바깥에서 특정 노드로 스크롤할 때 사용 */
    viewportRef?: Ref<HTMLDivElement | null>;
}

export default function CategoryOrgMapViewport({
    children,
    className = "",
    viewportRef,
}: CategoryOrgMapViewportProps) {
    const localViewportRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const [defaultScale, setDefaultScale] = useState(getDefaultScale);
    const [scale, setScale] = useState(getDefaultScale);
    const [contentSize, setContentSize] = useState({ w: 0, h: 0 });
    const pinchRef = useRef<{ startDist: number; startScale: number } | null>(null);
    const scaleRef = useRef(scale);
    scaleRef.current = scale;

    useEffect(() => {
        const media = window.matchMedia(MOBILE_MQ);
        const syncDefault = () => {
            const next = media.matches ? MOBILE_DEFAULT_SCALE : DESKTOP_DEFAULT_SCALE;
            setDefaultScale((prev) => {
                if (prev === next) return prev;
                setScale((current) => (current === prev ? next : current));
                return next;
            });
        };
        syncDefault();
        media.addEventListener("change", syncDefault);
        return () => media.removeEventListener("change", syncDefault);
    }, []);

    const setViewportNode = useCallback(
        (node: HTMLDivElement | null) => {
            localViewportRef.current = node;
            if (typeof viewportRef === "function") {
                viewportRef(node);
            } else if (viewportRef && "current" in viewportRef) {
                (viewportRef as { current: HTMLDivElement | null }).current = node;
            }
        },
        [viewportRef]
    );

    useEffect(() => {
        const el = contentRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const update = () => {
            setContentSize({ w: el.offsetWidth, h: el.offsetHeight });
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, [children]);

    /** 핀치 줌 */
    useEffect(() => {
        const viewport = localViewportRef.current;
        if (!viewport) return;

        const onTouchStart = (event: TouchEvent) => {
            if (event.touches.length !== 2) return;
            pinchRef.current = {
                startDist: touchDistance(event.touches[0], event.touches[1]),
                startScale: scaleRef.current,
            };
        };

        const onTouchMove = (event: TouchEvent) => {
            if (event.touches.length !== 2 || !pinchRef.current) return;
            event.preventDefault();
            const dist = touchDistance(event.touches[0], event.touches[1]);
            if (pinchRef.current.startDist <= 0) return;
            const next = clampScale(
                pinchRef.current.startScale * (dist / pinchRef.current.startDist)
            );
            setScale(next);
        };

        const onTouchEnd = () => {
            if (!pinchRef.current) return;
            // 손가락이 2개 미만이면 핀치 종료
            pinchRef.current = null;
        };

        viewport.addEventListener("touchstart", onTouchStart, { passive: true });
        viewport.addEventListener("touchmove", onTouchMove, { passive: false });
        viewport.addEventListener("touchend", onTouchEnd);
        viewport.addEventListener("touchcancel", onTouchEnd);
        return () => {
            viewport.removeEventListener("touchstart", onTouchStart);
            viewport.removeEventListener("touchmove", onTouchMove);
            viewport.removeEventListener("touchend", onTouchEnd);
            viewport.removeEventListener("touchcancel", onTouchEnd);
        };
    }, []);

    /** Ctrl/Meta + 휠 줌 (트랙패드 핀치 포함) */
    useEffect(() => {
        const viewport = localViewportRef.current;
        if (!viewport) return;

        const onWheel = (event: WheelEvent) => {
            if (!event.ctrlKey && !event.metaKey) return;
            event.preventDefault();
            const direction = event.deltaY > 0 ? -1 : 1;
            setScale((prev) => clampScale(prev + direction * ZOOM_STEP * 0.6));
        };

        viewport.addEventListener("wheel", onWheel, { passive: false });
        return () => viewport.removeEventListener("wheel", onWheel);
    }, []);

    const zoomBy = (delta: number) => {
        setScale((prev) => clampScale(prev + delta));
    };

    const scaledW = Math.max(contentSize.w * scale, 1);
    const scaledH = Math.max(contentSize.h * scale, 1);

    return (
        <div className={`relative min-h-0 min-w-0 flex-1 ${className}`}>
            <div
                ref={setViewportNode}
                className="h-full w-full overflow-auto overscroll-contain touch-pan-x touch-pan-y rounded-xl bg-gray-50/80 border border-gray-100"
                style={{ WebkitOverflowScrolling: "touch" }}
            >
                <div
                    className="relative"
                    style={{
                        width: scaledW,
                        height: scaledH,
                        minWidth: "100%",
                        minHeight: "100%",
                    }}
                >
                    <div
                        ref={contentRef}
                        className="origin-top-left w-max"
                        style={{
                            transform: `scale(${scale})`,
                            transformOrigin: "0 0",
                        }}
                    >
                        {children}
                    </div>
                </div>
            </div>

            <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col gap-1.5">
                <button
                    type="button"
                    aria-label="확대"
                    className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-lg font-medium text-gray-700 shadow-sm active:bg-gray-50"
                    onClick={() => zoomBy(ZOOM_STEP)}
                >
                    +
                </button>
                <button
                    type="button"
                    aria-label="축소"
                    className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-lg font-medium text-gray-700 shadow-sm active:bg-gray-50"
                    onClick={() => zoomBy(-ZOOM_STEP)}
                >
                    −
                </button>
                <button
                    type="button"
                    aria-label="배율 초기화"
                    className="pointer-events-auto flex h-9 min-w-9 items-center justify-center rounded-lg border border-gray-200 bg-white px-1.5 text-[11px] font-medium tabular-nums text-gray-600 shadow-sm active:bg-gray-50"
                    onClick={() => setScale(defaultScale)}
                    title="배율 초기화"
                >
                    {Math.round(scale * 100)}%
                </button>
            </div>
        </div>
    );
}
