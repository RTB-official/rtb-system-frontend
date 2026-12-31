import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatEngineOilChangeHint } from "./vehicleInsurer";

const OIL_CHANGE_ICON_SRC = "/images/vehicles/oil-change-needed.png";

type VehicleOilChangeIconProps = {
    afterOilKm: number;
    variant: "card" | "mobile";
};

export default function VehicleOilChangeIcon({
    afterOilKm,
    variant,
}: VehicleOilChangeIconProps) {
    const buttonRef = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState({ top: 0, left: 0 });
    const hint = formatEngineOilChangeHint(afterOilKm);
    const isMobile = variant === "mobile";

    const updatePosition = () => {
        const rect = buttonRef.current?.getBoundingClientRect();
        if (!rect) return;
        setCoords({
            top: rect.bottom + 6,
            left: Math.max(8, rect.left),
        });
    };

    const showHint = () => {
        updatePosition();
        setOpen(true);
    };

    useEffect(() => {
        if (!open) return;
        const hide = () => setOpen(false);
        window.addEventListener("scroll", hide, true);
        window.addEventListener("resize", hide);
        return () => {
            window.removeEventListener("scroll", hide, true);
            window.removeEventListener("resize", hide);
        };
    }, [open]);

    useEffect(() => {
        if (!open || !isMobile) return;
        const onPointerDown = (event: PointerEvent) => {
            if (buttonRef.current?.contains(event.target as Node)) return;
            setOpen(false);
        };
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
    }, [open, isMobile]);

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                className={`absolute z-[1] ${
                    isMobile
                        ? "left-1 top-1 h-5 w-5"
                        : "left-3 top-3 h-8 w-8"
                }`}
                aria-label={hint}
                onClick={(event) => {
                    event.stopPropagation();
                    if (!isMobile) return;
                    if (open) {
                        setOpen(false);
                        return;
                    }
                    showHint();
                }}
                onPointerDown={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
                onMouseEnter={() => {
                    if (!isMobile) showHint();
                }}
                onMouseLeave={() => {
                    if (!isMobile) setOpen(false);
                }}
                onFocus={() => {
                    if (!isMobile) showHint();
                }}
                onBlur={() => {
                    if (!isMobile) setOpen(false);
                }}
            >
                <img
                    src={OIL_CHANGE_ICON_SRC}
                    alt=""
                    className="h-full w-full object-contain"
                />
            </button>
            {open &&
                createPortal(
                    <div
                        role="tooltip"
                        className="pointer-events-none fixed z-[10050] max-w-[240px] rounded-lg bg-gray-900 px-2.5 py-1.5 text-[12px] leading-snug text-white shadow-lg"
                        style={{ top: coords.top, left: coords.left }}
                    >
                        {hint}
                    </div>,
                    document.body
                )}
        </>
    );
}
