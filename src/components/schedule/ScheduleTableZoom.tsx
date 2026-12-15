import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    type ReactNode,
    type Ref,
} from "react";
import useIsMobile from "../../hooks/useIsMobile";
import { SCHEDULE_EXTRA_COLUMNS_TOTAL_WIDTH } from "./scheduleTableShared";

/** Max zoom relative to the natural (100%) sheet size. */
const MAX_SCALE = 2;
const LOCKED_VIEWPORT =
    "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no";

function touchDistance(touches: TouchList): number {
    return Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY
    );
}

function touchCenter(touches: TouchList): { x: number; y: number } {
    return {
        x: (touches[0].clientX + touches[1].clientX) / 2,
        y: (touches[0].clientY + touches[1].clientY) / 2,
    };
}

let pageZoomLockCount = 0;
let originalViewport: string | null = null;

const preventPagePinch = (event: TouchEvent) => {
    if (event.touches.length > 1) event.preventDefault();
};
const preventGesture = (event: Event) => event.preventDefault();

/**
 * Disables browser page pinch-zoom while any schedule table is mounted, so
 * two-finger gestures only zoom the table. Ref-counted for multiple tables.
 * iOS Safari ignores `user-scalable=no`, hence the touch/gesture listeners.
 */
function lockPageZoom(): () => void {
    pageZoomLockCount += 1;
    if (pageZoomLockCount === 1) {
        const meta = document.querySelector<HTMLMetaElement>(
            'meta[name="viewport"]'
        );
        if (meta) {
            originalViewport = meta.content;
            meta.content = LOCKED_VIEWPORT;
        }
        document.addEventListener("touchmove", preventPagePinch, { passive: false });
        document.addEventListener("gesturestart", preventGesture);
        document.addEventListener("gesturechange", preventGesture);
    }

    return () => {
        pageZoomLockCount -= 1;
        if (pageZoomLockCount > 0) return;
        const meta = document.querySelector<HTMLMetaElement>(
            'meta[name="viewport"]'
        );
        if (meta && originalViewport != null) meta.content = originalViewport;
        originalViewport = null;
        document.removeEventListener("touchmove", preventPagePinch);
        document.removeEventListener("gesturestart", preventGesture);
        document.removeEventListener("gesturechange", preventGesture);
    };
}

type Gesture =
    | {
          kind: "pinch";
          startDistance: number;
          startScale: number;
          /** Pinch focus in natural sheet coordinates. */
          contentX: number;
          contentY: number;
      }
    | { kind: "pan"; lastX: number; lastY: number };

type ScheduleTableZoomProps = {
    children: ReactNode;
    /** Frame element that image capture reads the table from (list page). */
    scrollerRef?: Ref<HTMLDivElement>;
    /**
     * When false (default), Remark까지 기본 뷰로 가로 스크롤을 잠근다.
     * true면 출입신청/자재준비까지 가로 스크롤·팬을 허용한다.
     */
    revealExtraColumns?: boolean;
    /** 표에 출입신청/자재준비 컬럼이 포함된 경우 (일정 등록). */
    hasExtraColumns?: boolean;
};

/**
 * Mobile-only photo-viewer style frame for the wide schedule sheet: the whole
 * sheet is fitted to the screen width, two fingers (or trackpad ctrl+wheel)
 * zoom around the pinch center, and one finger pans while zoomed in.
 * Transforms are written to the DOM directly to avoid re-rendering the table.
 */
export default function ScheduleTableZoom({
    children,
    scrollerRef,
    revealExtraColumns = false,
    hasExtraColumns = false,
}: ScheduleTableZoomProps) {
    const isMobile = useIsMobile();
    const frameRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef({ scale: 0, fit: 0, x: 0, y: 0 });
    const revealRef = useRef(revealExtraColumns);
    revealRef.current = revealExtraColumns;
    const hasExtraRef = useRef(hasExtraColumns);
    hasExtraRef.current = hasExtraColumns;

    const setFrameNode = useCallback(
        (node: HTMLDivElement | null) => {
            frameRef.current = node;
            if (!scrollerRef) return;
            if (typeof scrollerRef === "function") scrollerRef(node);
            else scrollerRef.current = node;
        },
        [scrollerRef]
    );

    useEffect(() => {
        if (!isMobile) return;
        return lockPageZoom();
    }, [isMobile]);

    // Desktop: 더보기 토글 시 가로 스크롤 위치 맞추기
    useEffect(() => {
        if (isMobile) return;
        const frame = frameRef.current;
        if (!frame) return;
        if (revealExtraColumns) {
            frame.scrollTo({
                left: Math.max(0, frame.scrollWidth - frame.clientWidth),
                behavior: "smooth",
            });
        } else {
            frame.scrollTo({ left: 0, behavior: "smooth" });
        }
    }, [isMobile, revealExtraColumns]);

    useLayoutEffect(() => {
        const frame = frameRef.current;
        const content = contentRef.current;
        if (!isMobile || !frame || !content) return;

        const view = viewRef.current;
        const isZoomed = () => view.scale > view.fit + 0.001;

        const measure = () => {
            const table = content.querySelector("table");
            if (!table) return null;
            const sheetWidth = Math.max(1, table.offsetWidth);
            const fitWidth = hasExtraRef.current
                ? Math.max(1, sheetWidth - SCHEDULE_EXTRA_COLUMNS_TOTAL_WIDTH)
                : sheetWidth;
            return { table, sheetWidth, fitWidth };
        };

        const render = (sheetWidth: number) => {
            const minX = Math.min(0, frame.clientWidth - sheetWidth * view.scale);
            const minY = Math.min(
                0,
                frame.clientHeight - content.offsetHeight * view.scale
            );
            view.x = Math.min(0, Math.max(minX, view.x));
            view.y = Math.min(0, Math.max(minY, view.y));
            content.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
            frame.style.touchAction =
                isZoomed() || revealRef.current ? "none" : "pan-y";
        };

        const layout = () => {
            const sizes = measure();
            if (!sizes || frame.clientWidth === 0) return;
            const { table, sheetWidth, fitWidth } = sizes;
            content.style.width = `${sheetWidth}px`;
            const wasFitted = !isZoomed();
            view.fit = Math.min(1, frame.clientWidth / fitWidth);
            if (wasFitted || view.scale < view.fit) view.scale = view.fit;
            frame.style.height = `${Math.ceil(table.offsetHeight * view.fit)}px`;
            if (!revealRef.current && !isZoomed()) {
                view.x = 0;
            }
            render(sheetWidth);
        };

        const panToReveal = (reveal: boolean) => {
            const sizes = measure();
            if (!sizes) return;
            if (reveal) {
                const minX = Math.min(
                    0,
                    frame.clientWidth - sizes.sheetWidth * view.scale
                );
                view.x = minX;
            } else if (!isZoomed()) {
                view.x = 0;
            }
            render(sizes.sheetWidth);
        };

        const zoomAround = (
            contentX: number,
            contentY: number,
            scale: number,
            clientX: number,
            clientY: number
        ) => {
            const sizes = measure();
            if (!sizes) return;
            const rect = frame.getBoundingClientRect();
            view.scale = Math.min(MAX_SCALE, Math.max(view.fit, scale));
            view.x = clientX - rect.left - contentX * view.scale;
            view.y = clientY - rect.top - contentY * view.scale;
            render(sizes.sheetWidth);
        };

        const toContent = (clientX: number, clientY: number) => {
            const rect = frame.getBoundingClientRect();
            return {
                x: (clientX - rect.left - view.x) / view.scale,
                y: (clientY - rect.top - view.y) / view.scale,
            };
        };

        const isInFrame = (target: EventTarget | null) =>
            target instanceof Node && frame.contains(target);

        let gesture: Gesture | null = null;
        let rafId = 0;
        let pendingTouches: TouchList | null = null;

        const startPinch = (touches: TouchList) => {
            const center = touchCenter(touches);
            const point = toContent(center.x, center.y);
            gesture = {
                kind: "pinch",
                startDistance: touchDistance(touches),
                startScale: view.scale,
                contentX: point.x,
                contentY: point.y,
            };
        };

        const startPan = (touch: Touch) => {
            gesture = { kind: "pan", lastX: touch.clientX, lastY: touch.clientY };
        };

        const flush = () => {
            rafId = 0;
            const touches = pendingTouches;
            pendingTouches = null;
            if (!gesture || !touches) return;
            if (gesture.kind === "pinch" && touches.length >= 2) {
                const center = touchCenter(touches);
                zoomAround(
                    gesture.contentX,
                    gesture.contentY,
                    gesture.startScale *
                        (touchDistance(touches) / gesture.startDistance),
                    center.x,
                    center.y
                );
            } else if (gesture.kind === "pan" && touches.length === 1) {
                const sizes = measure();
                if (!sizes) return;
                const touch = touches[0];
                view.x += touch.clientX - gesture.lastX;
                view.y += touch.clientY - gesture.lastY;
                gesture.lastX = touch.clientX;
                gesture.lastY = touch.clientY;
                render(sizes.sheetWidth);
            }
        };

        const canPan = () => isZoomed() || revealRef.current;

        const onTouchStart = (event: TouchEvent) => {
            const touches = event.touches;
            if (touches.length === 2) {
                if (!Array.from(touches).some((t) => isInFrame(t.target))) return;
                event.preventDefault();
                startPinch(touches);
            } else if (touches.length === 1 && canPan() && isInFrame(touches[0].target)) {
                startPan(touches[0]);
            }
        };

        const onTouchMove = (event: TouchEvent) => {
            if (!gesture) return;
            event.preventDefault();
            pendingTouches = event.touches;
            if (!rafId) rafId = requestAnimationFrame(flush);
        };

        const onTouchEnd = (event: TouchEvent) => {
            if (!gesture) return;
            if (event.touches.length === 1 && canPan()) startPan(event.touches[0]);
            else if (event.touches.length === 0) gesture = null;
        };

        const onWheel = (event: WheelEvent) => {
            if (!isInFrame(event.target)) return;
            if (event.ctrlKey) {
                event.preventDefault();
                const point = toContent(event.clientX, event.clientY);
                zoomAround(
                    point.x,
                    point.y,
                    view.scale * Math.exp(-event.deltaY * 0.01),
                    event.clientX,
                    event.clientY
                );
            } else if (canPan()) {
                event.preventDefault();
                const sizes = measure();
                if (!sizes) return;
                view.x -= event.deltaX;
                view.y -= event.deltaY;
                render(sizes.sheetWidth);
            }
        };

        const resetNativeScroll = () => {
            frame.scrollLeft = 0;
            frame.scrollTop = 0;
        };

        view.scale = 0;
        view.fit = 0;
        view.x = 0;
        view.y = 0;
        layout();
        panToReveal(revealRef.current);

        const table = content.querySelector("table");
        const observer = new ResizeObserver(layout);
        if (table) observer.observe(table);
        window.addEventListener("resize", layout);
        frame.addEventListener("scroll", resetNativeScroll);
        document.addEventListener("touchstart", onTouchStart, { passive: false });
        document.addEventListener("touchmove", onTouchMove, { passive: false });
        document.addEventListener("touchend", onTouchEnd);
        document.addEventListener("touchcancel", onTouchEnd);
        document.addEventListener("wheel", onWheel, { passive: false });
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            observer.disconnect();
            window.removeEventListener("resize", layout);
            frame.removeEventListener("scroll", resetNativeScroll);
            document.removeEventListener("touchstart", onTouchStart);
            document.removeEventListener("touchmove", onTouchMove);
            document.removeEventListener("touchend", onTouchEnd);
            document.removeEventListener("touchcancel", onTouchEnd);
            document.removeEventListener("wheel", onWheel);
            frame.style.height = "";
            frame.style.touchAction = "";
            content.style.transform = "";
            content.style.width = "";
            view.scale = 0;
            view.fit = 0;
            view.x = 0;
            view.y = 0;
        };
    }, [isMobile]);

    // Mobile: 더보기 토글 시 팬 위치만 갱신
    useEffect(() => {
        if (!isMobile) return;
        const frame = frameRef.current;
        const content = contentRef.current;
        if (!frame || !content) return;
        const view = viewRef.current;
        const table = content.querySelector("table");
        if (!table) return;
        const sheetWidth = Math.max(1, table.offsetWidth);
        if (revealExtraColumns) {
            const minX = Math.min(0, frame.clientWidth - sheetWidth * view.scale);
            view.x = minX;
        } else if (view.scale <= view.fit + 0.001) {
            view.x = 0;
        }
        content.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
        frame.style.touchAction =
            view.scale > view.fit + 0.001 || revealExtraColumns ? "none" : "pan-y";
    }, [isMobile, revealExtraColumns]);

    if (!isMobile) {
        return (
            <div
                ref={setFrameNode}
                className={`w-full rounded-sm bg-white shadow-sm ${
                    revealExtraColumns ? "overflow-x-auto" : "overflow-x-hidden"
                }`}
            >
                {children}
            </div>
        );
    }

    return (
        <div
            ref={setFrameNode}
            className="relative w-full overflow-hidden rounded-sm bg-white shadow-sm"
        >
            <div
                ref={contentRef}
                data-schedule-zoom=""
                className="absolute left-0 top-0 origin-top-left"
            >
                {children}
            </div>
        </div>
    );
}
