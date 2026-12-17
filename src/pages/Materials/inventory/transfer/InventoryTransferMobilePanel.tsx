import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowDownUp, ShoppingBasket, X } from "lucide-react";
import Button from "../../../../components/common/Button";
import Input from "../../../../components/common/Input";
import Select from "../../../../components/common/Select";
import type { InventoryLocation } from "../../../../lib/inventoryApi";
import {
    buildTransferEndpointOptions,
    decodeTransferEndpoint,
    encodeTransferEndpoint,
    endpointLabel,
    type TransferEndpoint,
} from "./transferEndpoints";
import InventoryTransferCartItem from "./InventoryTransferCartItem";
import type { CartLine, TransferSummary } from "./useInventoryTransferCart";

const HISTORY_FLAG = "rtbTransferCart";

interface InventoryTransferMobilePanelProps {
    open: boolean;
    locations: InventoryLocation[];
    from: TransferEndpoint | null;
    to: TransferEndpoint | null;
    toSlotCode: string;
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
    onFromChange: (endpoint: TransferEndpoint | null) => void;
    onToChange: (endpoint: TransferEndpoint | null) => void;
    onToSlotChange: (slot: string) => void;
    onSwapRequest: () => void;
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

export default function InventoryTransferMobilePanel({
    open,
    locations,
    from,
    to,
    toSlotCode,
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
    onFromChange,
    onToChange,
    onToSlotChange,
    onSwapRequest,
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
    const options = buildTransferEndpointOptions(locations);
    const fromOptions = options.map((o) => ({ value: o.value, label: o.label }));
    const toOptions = options
        .filter((o) => o.asDestination)
        .map((o) => ({ value: o.value, label: o.label }));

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
        onCloseRef.current();
    }, []);

    useEffect(() => {
        if (!open) return;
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

    // A breakpoint change unmounts the panel. StrictMode immediately mounts
    // again, so defer only the unmount cleanup until that replay has finished.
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
                // 처리 중이면 history 항목 복구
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
            onCloseRef.current();
        };
        window.addEventListener("popstate", onPop);
        return () => {
            window.removeEventListener("popstate", onPop);
            // StrictMode cleanup에서는 back 하지 않음(open 유지 시 엔트리 보존)
        };
    }, [open, popOwnedHistory]);

    const inputsLocked = !!resultAmbiguous || submitting;

    return createPortal(
        <>
            <button
                type="button"
                className={`fixed inset-0 z-[90] bg-black/30 transition-opacity duration-300 ease-out ${
                    open ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
                aria-label="장바구니 닫기"
                aria-hidden={!open}
                tabIndex={open ? 0 : -1}
                onClick={requestClose}
            />
            <div
                data-testid="inventory-transfer-mobile-panel"
                className="fixed inset-y-0 right-0 z-[91] flex max-w-[100vw] shadow-xl will-change-transform"
                style={{
                    transform: open ? "translate3d(0,0,0)" : "translate3d(100%,0,0)",
                    transition: "transform 320ms cubic-bezier(0.32, 0.72, 0, 1)",
                    pointerEvents: open ? "auto" : "none",
                }}
                aria-hidden={!open}
                role="dialog"
                aria-modal="true"
                aria-label="이동 장바구니"
            >
                <aside className="flex h-[100dvh] max-h-[100dvh] w-[min(95vw,26rem)] max-w-[100vw] shrink-0 flex-col border-l border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]">
                    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
                        <div className="flex min-w-0 items-center gap-2">
                            <ShoppingBasket className="h-5 w-5 shrink-0 text-sky-600" />
                            <h2 className="truncate text-lg font-semibold text-gray-900">
                                이동 장바구니
                            </h2>
                        </div>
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

                    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
                        <div className="space-y-2">
                            <div>
                                <p className="text-[11px] font-semibold tracking-wide text-gray-400">
                                    FROM
                                </p>
                                <Select
                                    value={from ? encodeTransferEndpoint(from) : ""}
                                    onChange={(value) => onFromChange(decodeTransferEndpoint(value))}
                                    options={[{ value: "", label: "출발지 선택" }, ...fromOptions]}
                                    size="sm"
                                    fullWidth
                                    className="mt-1 w-full"
                                    disabled={inputsLocked}
                                />
                            </div>
                            <div className="flex justify-center">
                                <button
                                    type="button"
                                    aria-label="출발지와 도착지 바꾸기"
                                    disabled={inputsLocked}
                                    onClick={onSwapRequest}
                                    className="rounded-full border border-gray-200 bg-gray-50 p-2.5 text-gray-600 hover:bg-gray-100 disabled:opacity-40"
                                >
                                    <ArrowDownUp className="h-4 w-4" />
                                </button>
                            </div>
                            <div>
                                <p className="text-[11px] font-semibold tracking-wide text-gray-400">
                                    TO
                                </p>
                                <Select
                                    value={to ? encodeTransferEndpoint(to) : ""}
                                    onChange={(value) => onToChange(decodeTransferEndpoint(value))}
                                    options={[{ value: "", label: "도착지 선택" }, ...toOptions]}
                                    size="sm"
                                    fullWidth
                                    className="mt-1 w-full"
                                    disabled={inputsLocked}
                                />
                                <Input
                                    value={toSlotCode}
                                    onChange={onToSlotChange}
                                    placeholder="슬롯 (선택, 동일 위치 이동 시)"
                                    className="mt-2 !h-10 text-sm"
                                    disabled={inputsLocked}
                                />
                            </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                            <p className="text-sm font-semibold text-gray-900">
                                선택 품목 {summary.itemCount}
                            </p>
                            <button
                                type="button"
                                onClick={onClearLinesRequest}
                                disabled={lines.length === 0 || inputsLocked}
                                className="text-xs font-medium text-gray-500 hover:text-gray-800 disabled:opacity-40"
                            >
                                전체 비우기
                            </button>
                        </div>

                        {resultAmbiguous ? (
                            <div
                                data-testid="inventory-transfer-ambiguous-banner"
                                className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900"
                            >
                                이동 결과를 확인할 수 없습니다. <strong>같은 내용으로만</strong>{" "}
                                다시 시도하세요. 수량·위치·메모 변경 및 장바구니 비우기는 차단됩니다.
                            </div>
                        ) : null}

                        {lines.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-200 px-3 py-12 text-center">
                                <ShoppingBasket className="h-8 w-8 text-gray-300" />
                                <p className="text-sm text-gray-500">
                                    이동할 공구·자재를 선택해 주세요.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {lines.map((line) => (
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
                                ))}
                            </div>
                        )}

                        <Input
                            value={memo}
                            onChange={onMemoChange}
                            placeholder="이동 메모 (선택)"
                            className="!h-10 text-sm"
                            disabled={inputsLocked}
                        />
                    </div>

                    <div className="shrink-0 space-y-2 border-t border-gray-100 px-4 py-3">
                        <p className="text-right text-sm font-semibold text-gray-900">
                            {summary.label}
                        </p>
                        {routeError && lines.length > 0 ? (
                            <p className="text-xs text-amber-700">{routeError}</p>
                        ) : null}
                        <div className="grid grid-cols-2 gap-2">
                            <Button
                                variant="outline"
                                size="lg"
                                fullWidth
                                disabled={submitting}
                                onClick={onCancelClick}
                            >
                                취소
                            </Button>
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
                        </div>
                        <p className="text-[10px] text-gray-400">
                            {endpointLabel(from, locations)} → {endpointLabel(to, locations)}
                        </p>
                    </div>
                </aside>
            </div>
        </>,
        document.body
    );
}
