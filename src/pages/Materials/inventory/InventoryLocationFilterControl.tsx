import {
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, MapPin, X } from "lucide-react";
import useIsMobile from "../../../hooks/useIsMobile";
import type { InventoryLocation } from "../../../lib/inventoryApi";
import InventoryLocationFilterPicker, {
    inventoryLocationFilterLabel,
    type InventoryLocationFilterValue,
} from "./InventoryLocationFilterPicker";

interface InventoryLocationFilterControlProps {
    locations: InventoryLocation[];
    value: InventoryLocationFilterValue;
    onChange: (next: InventoryLocationFilterValue) => void;
    /** 모바일 필터: 우측 영역 전체 너비 */
    fullWidth?: boolean;
}

export default function InventoryLocationFilterControl({
    locations,
    value,
    onChange,
    fullWidth = false,
}: InventoryLocationFilterControlProps) {
    const isMobile = useIsMobile();
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const panelId = useId();
    const [panelStyle, setPanelStyle] = useState<CSSProperties>({});

    const labels = inventoryLocationFilterLabel(value, locations);
    const active = labels.isSpecific;

    const close = useCallback(() => setOpen(false), []);

    const updatePanelPosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger || isMobile) return;
        const rect = trigger.getBoundingClientRect();
        const width = Math.min(360, Math.max(340, window.innerWidth - 24));
        let left = rect.left;
        if (left + width > window.innerWidth - 12) {
            left = Math.max(12, window.innerWidth - width - 12);
        }
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        const preferBelow = spaceBelow >= 280 || spaceBelow >= rect.top;
        const top = preferBelow
            ? rect.bottom + 8
            : Math.max(12, rect.top - 8);
        setPanelStyle({
            position: "fixed",
            top: preferBelow ? top : undefined,
            bottom: preferBelow ? undefined : window.innerHeight - rect.top + 8,
            left,
            width,
            zIndex: 60,
        });
    }, [isMobile]);

    useLayoutEffect(() => {
        if (!open || isMobile) return;
        updatePanelPosition();
    }, [open, isMobile, updatePanelPosition]);

    useEffect(() => {
        if (!open || isMobile) return;
        const onResize = () => updatePanelPosition();
        window.addEventListener("resize", onResize);
        window.addEventListener("scroll", onResize, true);
        return () => {
            window.removeEventListener("resize", onResize);
            window.removeEventListener("scroll", onResize, true);
        };
    }, [open, isMobile, updatePanelPosition]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") close();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, close]);

    useEffect(() => {
        if (!open || isMobile) return;
        const onPointer = (e: MouseEvent) => {
            const t = e.target as Node;
            if (triggerRef.current?.contains(t)) return;
            if (panelRef.current?.contains(t)) return;
            close();
        };
        document.addEventListener("mousedown", onPointer);
        return () => document.removeEventListener("mousedown", onPointer);
    }, [open, isMobile, close]);

    const handleChange = (next: InventoryLocationFilterValue) => {
        onChange(next);
    };

    const trigger = (
        <button
            ref={triggerRef}
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            title={labels.full}
            onClick={() => setOpen((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium transition-colors ${
                fullWidth
                    ? "w-full max-w-none"
                    : "max-w-[min(100%,14rem)] sm:max-w-[12rem]"
            } ${
                active
                    ? "border-sky-200 bg-sky-50 text-sky-800"
                    : "border-gray-200 bg-white text-gray-800 hover:border-gray-300"
            }`}
        >
            <MapPin
                className={`h-3.5 w-3.5 shrink-0 ${
                    active ? "text-sky-600" : "text-gray-400"
                }`}
                aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-left">
                {labels.short}
            </span>
            <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-gray-400 transition-transform ${
                    open ? "rotate-180" : ""
                }`}
                aria-hidden
            />
        </button>
    );

    const picker = (
        <InventoryLocationFilterPicker
            locations={locations}
            value={value}
            onChange={handleChange}
            onCommit={close}
        />
    );

    if (isMobile) {
        return (
            <div className="w-full min-w-0 space-y-2 overflow-x-hidden">
                {trigger}
                {open ? (
                    <div
                        id={panelId}
                        className="max-w-full overflow-x-hidden rounded-xl border border-sky-100 bg-sky-50/60 p-3"
                    >
                        {picker}
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <>
            {trigger}
            {open
                ? createPortal(
                      <div
                          ref={panelRef}
                          id={panelId}
                          role="dialog"
                          aria-label="보관 위치 선택"
                          style={panelStyle}
                          className="rounded-xl border border-gray-200 bg-white p-3 shadow-lg shadow-gray-900/10"
                      >
                          <div className="mb-2 flex items-center justify-between gap-2">
                              <p className="text-[11px] font-semibold tracking-wide text-gray-400">
                                  보관 위치
                              </p>
                              <button
                                  type="button"
                                  aria-label="닫기"
                                  onClick={close}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                              >
                                  <X className="h-4 w-4" />
                              </button>
                          </div>
                          {picker}
                      </div>,
                      document.body
                  )
                : null}
        </>
    );
}
