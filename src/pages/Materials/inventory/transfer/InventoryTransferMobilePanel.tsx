import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ShoppingBasket, Trash2, X } from "lucide-react";
import Button from "../../../../components/common/Button";
import Input from "../../../../components/common/Input";
import type { InventoryLocation } from "../../../../lib/inventoryApi";
import type { TransferEndpoint } from "./transferEndpoints";
import InventoryTransferCartItem from "./InventoryTransferCartItem";
import InventoryTransferDestinationPicker from "./InventoryTransferDestinationPicker";
import { trimNum, type CartLine, type TransferSummary } from "./useInventoryTransferCart";

const HISTORY_FLAG = "rtbTransferCart";
const DISMISS_DISTANCE = 110;

interface InventoryTransferMobilePanelProps {
    open: boolean;
    locations: InventoryLocation[];
    to: TransferEndpoint | null;
    lines: CartLine[];
    memo: string;
    summary: TransferSummary;
    routeError: string | null;
    canSubmit: boolean;
    submitting: boolean;
    resultAmbiguous?: boolean;
    confirmOpen?: boolean;
    onClose: () => void;
    onDismissConfirm?: () => void;
    onToChange: (endpoint: TransferEndpoint | null) => void;
    onMemoChange: (memo: string) => void;
    onClearLinesRequest: () => void;
    onRemoveLine: (key: string) => void;
    onChangeQuantity: (key: string, quantity: number) => void;
    onChangeQuantityText: (key: string, text: string) => void;
    onMax: (key: string) => void;
    onAcceptRevision: (key: string) => void;
    onConfirmClick: () => void;
    onCancelClick: () => void;
}

function mergeHistoryState(flag: boolean): Record<string, unknown> {
    const prev = window.history.state;
    const base =
        prev && typeof prev === "object" && !Array.isArray(prev)
            ? { ...(prev as Record<string, unknown>) }
            : {};
    if (flag) base[HISTORY_FLAG] = 1;
    else delete base[HISTORY_FLAG];
    return base;
}

function summaryCompact(summary: TransferSummary): string {
    if (summary.itemCount <= 0) return "0품목";
    const unitPart = summary.byUnit
        .map((u) => `${trimNum(u.quantity)} ${u.unit}`)
        .join(" / ");
    return `${summary.itemCount}품목 · ${unitPart}`;
}

export default function InventoryTransferMobilePanel({
    open,
    locations,
    to,
    lines,
    memo,
    summary,
    routeError,
    canSubmit,
    submitting,
    resultAmbiguous,
    confirmOpen = false,
    onClose,
    onDismissConfirm,
    onToChange,
    onMemoChange,
    onClearLinesRequest,
    onRemoveLine,
    onChangeQuantity,
    onChangeQuantityText,
    onMax,
    onAcceptRevision,
    onConfirmClick,
    onCancelClick,
}: InventoryTransferMobilePanelProps) {
    const pushedRef = useRef(false);
    const mountedRef = useRef(false);
    const confirmOpenRef = useRef(confirmOpen);
    const onCloseRef = useRef(onClose);
    const onDismissConfirmRef = useRef(onDismissConfirm);
    const submittingRef = useRef(submitting);
    confirmOpenRef.current = confirmOpen;
    onCloseRef.current = onClose;
    onDismissConfirmRef.current = onDismissConfirm;
    submittingRef.current = submitting;

    const [dragY, setDragY] = useState(0);
    const [dragging, setDragging] = useState(false);
    const dragStartY = useRef(0);
    const dragStartOffset = useRef(0);
    const dragYRef = useRef(0);

    const popOwnedHistory = useCallback(() => {
        if (!pushedRef.current) return;
        if (!(window.history.state && (window.history.state as { [HISTORY_FLAG]?: number })[HISTORY_FLAG])) {
            pushedRef.current = false;
            return;
        }
        pushedRef.current = false;
        window.history.back();
    }, []);

    const requestClose = useCallback(() => {
        if (submittingRef.current) return;
        if (confirmOpenRef.current) {
            onDismissConfirmRef.current?.();
            return;
        }
        setDragY(0);
        dragYRef.current = 0;
        onCloseRef.current();
    }, []);

    useEffect(() => {
        if (!open) {
            setDragY(0);
            dragYRef.current = 0;
            setDragging(false);
            return;
        }
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = prev;
        };
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") requestClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, requestClose]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            queueMicrotask(() => {
                if (!mountedRef.current) popOwnedHistory();
            });
        };
    }, [popOwnedHistory]);

    useEffect(() => {
        if (!open) {
            if (pushedRef.current) popOwnedHistory();
            return;
        }
        if (!pushedRef.current) {
            if (!window.history.state?.[HISTORY_FLAG]) {
                window.history.pushState(mergeHistoryState(true), "");
            }
            pushedRef.current = true;
        }

        const onPop = () => {
            if (!pushedRef.current) return;
            pushedRef.current = false;
            if (submittingRef.current) {
                window.history.pushState(mergeHistoryState(true), "");
                pushedRef.current = true;
                return;
            }
            if (confirmOpenRef.current) {
                onDismissConfirmRef.current?.();
                window.history.pushState(mergeHistoryState(true), "");
                pushedRef.current = true;
                return;
            }
            setDragY(0);
            dragYRef.current = 0;
            onCloseRef.current();
        };
        window.addEventListener("popstate", onPop);
        return () => {
            window.removeEventListener("popstate", onPop);
        };
    }, [open, popOwnedHistory]);

    const onDragStart = (clientY: number) => {
        if (submittingRef.current) return;
        dragStartY.current = clientY;
        dragStartOffset.current = dragYRef.current;
        setDragging(true);
    };

    const onDragMove = (clientY: number) => {
        if (!dragging) return;
        const next = Math.max(0, dragStartOffset.current + (clientY - dragStartY.current));
        dragYRef.current = next;
        setDragY(next);
    };

    const onDragEnd = () => {
        if (!dragging) return;
        setDragging(false);
        if (dragYRef.current >= DISMISS_DISTANCE) {
            requestClose();
            return;
        }
        dragYRef.current = 0;
        setDragY(0);
    };

    const inputsLocked = !!resultAmbiguous || submitting;
    const sheetOffset = open ? dragY : 0;

    return createPortal(
        <>
            <button
                type="button"
                className={`fixed inset-0 z-[90] bg-black/30 transition-opacity duration-300 ease-out ${
                    open ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
                aria-label="바구니 닫기"
                aria-hidden={!open}
                tabIndex={open ? 0 : -1}
                onClick={requestClose}
            />
            <div
                data-testid="inventory-transfer-mobile-panel"
                className="fixed inset-x-0 bottom-0 z-[91] flex max-h-[92dvh] w-full justify-center will-change-transform"
                style={{
                    transform: open
                        ? `translate3d(0, ${sheetOffset}px, 0)`
                        : "translate3d(0, 100%, 0)",
                    transition: dragging
                        ? "none"
                        : "transform 320ms cubic-bezier(0.32, 0.72, 0, 1)",
                    pointerEvents: open ? "auto" : "none",
                }}
                aria-hidden={!open}
                role="dialog"
                aria-modal="true"
                aria-label="이동 바구니"
            >
                <aside className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-2xl border border-gray-200 border-b-0 bg-white shadow-xl pb-[env(safe-area-inset-bottom)]">
                    <div
                        className="flex shrink-0 touch-none flex-col items-center pt-2"
                        onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                            onDragStart(e.clientY);
                        }}
                        onPointerMove={(e) => {
                            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                            onDragMove(e.clientY);
                        }}
                        onPointerUp={(e) => {
                            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                e.currentTarget.releasePointerCapture(e.pointerId);
                            }
                            onDragEnd();
                        }}
                        onPointerCancel={onDragEnd}
                    >
                        <div
                            data-testid="inventory-transfer-sheet-handle"
                            className="mb-1 h-1.5 w-10 rounded-full bg-gray-300"
                            aria-hidden
                        />
                        <div className="flex w-full items-center justify-between gap-3 px-4 pb-2 pt-1">
                            <div className="flex min-w-0 items-center gap-2">
                                <ShoppingBasket className="h-5 w-5 shrink-0 text-sky-600" />
                                <h2 className="truncate text-lg font-semibold text-gray-900">
                                    이동 바구니
                                </h2>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                                <span className="text-sm font-medium text-gray-500">
                                    {summary.itemCount}품목
                                </span>
                                <button
                                    type="button"
                                    aria-label="닫기"
                                    disabled={submitting}
                                    onClick={requestClose}
                                    className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className="shrink-0 space-y-3 border-b border-gray-100 px-4 pb-3">
                        <div>
                            <InventoryTransferDestinationPicker
                                locations={locations}
                                value={to}
                                onChange={onToChange}
                                disabled={inputsLocked}
                            />
                        </div>
                    </div>

                    {resultAmbiguous ? (
                        <div
                            data-testid="inventory-transfer-ambiguous-banner"
                            className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900"
                        >
                            이동 결과를 확인할 수 없습니다. <strong>같은 내용으로만</strong>{" "}
                            다시 시도하세요. 수량·위치·메모 변경 및 바구니 비우기는 차단됩니다.
                        </div>
                    ) : null}

                    <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-2.5">
                        <p className="text-sm font-semibold text-gray-900">
                            선택 품목 {summary.itemCount}
                        </p>
                        <button
                            type="button"
                            onClick={onClearLinesRequest}
                            disabled={lines.length === 0 || inputsLocked}
                            className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800 disabled:opacity-40"
                        >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            전체 비우기
                        </button>
                    </div>

                    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-4 pb-2">
                        {lines.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-200 px-3 py-12 text-center">
                                <ShoppingBasket className="h-8 w-8 text-gray-300" />
                                <p className="text-sm text-gray-500">
                                    이동할 공구·자재를 선택해 주세요.
                                </p>
                            </div>
                        ) : (
                            lines.map((line) => (
                                <InventoryTransferCartItem
                                    key={line.key}
                                    line={line}
                                    disabled={inputsLocked}
                                    onChangeQuantity={(q) => onChangeQuantity(line.key, q)}
                                    onChangeQuantityText={(t) =>
                                        onChangeQuantityText(line.key, t)
                                    }
                                    onMax={() => onMax(line.key)}
                                    onRemove={() => onRemoveLine(line.key)}
                                    onAcceptRevision={
                                        line.pendingRevision != null
                                            ? () => onAcceptRevision(line.key)
                                            : undefined
                                    }
                                />
                            ))
                        )}
                    </div>

                    <div className="shrink-0 space-y-2.5 border-t border-gray-100 px-4 py-3">
                        <Input
                            value={memo}
                            onChange={onMemoChange}
                            placeholder="이동 메모 (선택)"
                            className="!h-10 text-sm"
                            disabled={inputsLocked}
                        />
                        <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="text-gray-500">총 이동 수량</span>
                            <span className="font-semibold text-gray-900">
                                {summaryCompact(summary)}
                            </span>
                        </div>
                        {routeError && lines.length > 0 ? (
                            <p className="text-xs text-amber-700">{routeError}</p>
                        ) : null}
                        <div className="grid grid-cols-[7fr_3fr] gap-2">
                            <Button
                                variant="primary"
                                size="lg"
                                fullWidth
                                disabled={!canSubmit}
                                loading={submitting}
                                className="!bg-slate-900 hover:!bg-slate-800"
                                onClick={onConfirmClick}
                            >
                                이동 확정
                            </Button>
                            <Button
                                variant="outline"
                                size="lg"
                                fullWidth
                                disabled={submitting}
                                onClick={onCancelClick}
                            >
                                취소
                            </Button>
                        </div>
                    </div>
                </aside>
            </div>
        </>,
        document.body
    );
}
