import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, FileDown, Printer, Trash2 } from "lucide-react";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import BaseModal from "../../components/ui/BaseModal";
import Button from "../../components/common/Button";
import { useToast } from "../../components/ui/ToastProvider";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import { useAuth } from "../../store/auth";
import { reverseInventoryTransfer } from "../../lib/inventoryApi";
import {
    fetchTransferDetail,
    formatUnitTotals,
    TransferHistoryPermissionError,
    trimQuantity,
    type TransferDetail,
    type UnitTotal,
} from "../../lib/inventoryTransferHistoryApi";
import { TransferKindChip, TransferStatusChip } from "./transferHistoryChips";

/**
 * 이동전표 상세. 인쇄 · PDF 저장 · 전표 취소(관리자만, 서버도 관리자만 허용).
 * 인쇄는 전표 부분(data-transfer-sheet)만 찍는다.
 */

function formatMovedAt(value: string): string {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function unitTotalsOf(detail: TransferDetail): UnitTotal[] {
    const map = new Map<string, number>();
    for (const line of detail.lines) map.set(line.unit, (map.get(line.unit) ?? 0) + line.quantity);
    return [...map.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([unit, quantity]) => ({ unit, quantity }));
}

function slotText(code: string): string {
    return code ? ` (${code})` : "";
}

const PRINT_STYLE = `
@media print {
  @page { size: A4; margin: 12mm; }
  body * { visibility: hidden !important; transition: none !important; }
  [data-transfer-sheet], [data-transfer-sheet] * { visibility: visible !important; }
  [data-transfer-sheet] { position: absolute; left: 0; top: 0; width: 100%; border: none !important; box-shadow: none !important; }
}
`;

type LoadState = "loading" | "ready" | "error" | "forbidden" | "missing";

export default function MaterialTransferDetailPage() {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const navigate = useNavigate();
    const { transferId = "" } = useParams();
    const { profile } = useAuth();
    const isAdmin = profile?.role === "admin";
    const { showError, showSuccess } = useToast();

    const [detail, setDetail] = useState<TransferDetail | null>(null);
    const [state, setState] = useState<LoadState>("loading");
    const [error, setError] = useState("");
    const sheetRef = useRef<HTMLDivElement>(null);
    const [pdfSaving, setPdfSaving] = useState(false);
    const [cancelOpen, setCancelOpen] = useState(false);

    const load = useCallback(async () => {
        setState("loading");
        try {
            const next = await fetchTransferDetail(transferId);
            setDetail(next);
            setState(next ? "ready" : "missing");
        } catch (err) {
            console.error(err);
            if (err instanceof TransferHistoryPermissionError) setState("forbidden");
            else {
                setError(err instanceof Error ? err.message : "이동전표를 불러오지 못했습니다.");
                setState("error");
            }
        }
    }, [transferId]);

    useEffect(() => {
        void load();
    }, [load]);

    /** 목록에서 왔으면 뒤로(필터 유지), 링크로 바로 열었으면 목록으로 */
    const goBack = () => {
        if (window.history.state?.idx > 0) navigate(-1);
        else navigate("/materials/transfer-history");
    };

    const savePdf = async () => {
        const sheet = sheetRef.current;
        if (!sheet || !detail) return;
        setPdfSaving(true);
        try {
            const [
                { default: html2canvas },
                { default: jsPDF },
                { prepareReportPdfHtml2CanvasClone, withHtml2CanvasTextMetricsFix },
            ] =
                await Promise.all([
                    import("html2canvas"),
                    import("jspdf"),
                    import("../../lib/reportPdfHtml2Canvas"),
                ]);
            const canvas = await withHtml2CanvasTextMetricsFix(() =>
                html2canvas(sheet, {
                    scale: 2,
                    backgroundColor: "#ffffff",
                    useCORS: true,
                    // Tailwind 색(oklch)을 html2canvas 가 못 읽어서 계산된 색 · 글꼴로 바꿔 넣는다
                    onclone: (clonedDoc, clonedSheet) =>
                        prepareReportPdfHtml2CanvasClone(clonedDoc, clonedSheet, sheet),
                })
            );
            const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const margin = 32;
            const renderWidth = pageWidth - margin * 2;
            const renderHeight = (canvas.height * renderWidth) / canvas.width;
            const usable = pageHeight - margin * 2;
            // PNG 는 한 장에 몇 MB 가 돼서 JPEG 로 넣는다(흰 바탕 문서라 차이가 거의 없다)
            const img = canvas.toDataURL("image/jpeg", 0.92);
            // 한 장을 넘으면 같은 그림을 위로 밀어 가며 다음 장에 이어 찍는다
            let offset = 0;
            while (offset < renderHeight) {
                if (offset > 0) doc.addPage();
                doc.addImage(img, "JPEG", margin, margin - offset, renderWidth, renderHeight);
                offset += usable;
            }
            doc.save(`이동전표_${detail.transferNo}.pdf`);
        } catch (err) {
            console.error(err);
            showError({ message: "PDF를 만들지 못했습니다." });
        } finally {
            setPdfSaving(false);
        }
    };

    const reversed = !!detail?.reversedBy;
    const canCancel = isAdmin && detail && !reversed && detail.purpose !== "reversal";

    return (
        <div className="flex h-screen overflow-hidden bg-white">
            <style>{PRINT_STYLE}</style>
            {sidebarOpen ? (
                <div
                    className="fixed inset-0 z-20 bg-black/50 lg:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            ) : null}
            <div
                className={`fixed inset-y-0 left-0 z-30 h-screen w-[260px] max-w-[88vw] shrink-0 transform transition-transform duration-300 ease-in-out lg:static lg:max-w-none lg:w-[239px] ${
                    sidebarOpen
                        ? "translate-x-0"
                        : "-translate-x-full lg:translate-x-0"
                }`}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>
            <div className="flex h-screen w-full min-w-0 flex-1 flex-col overflow-hidden">
                <Header
                    title="이동전표 상세"
                    onMenuClick={() => setSidebarOpen(true)}
                    leftContent={
                        <button
                            type="button"
                            onClick={goBack}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-sm font-medium text-gray-600 hover:bg-gray-100"
                        >
                            <ArrowLeft className="h-4 w-4" strokeWidth={2} />
                            이동 이력
                        </button>
                    }
                />
                <div className="flex-1 overflow-y-auto">
                    <PageContainer className="flex flex-col gap-4 py-4 md:py-6">
                        {state === "loading" ? (
                            <Notice>불러오는 중...</Notice>
                        ) : state === "forbidden" ? (
                            <Notice>이동 이력을 볼 권한이 없습니다.</Notice>
                        ) : state === "missing" ? (
                            <Notice>이동전표를 찾을 수 없습니다.</Notice>
                        ) : state === "error" || !detail ? (
                            <Notice>
                                <p>{error}</p>
                                <button
                                    type="button"
                                    onClick={() => void load()}
                                    className="mt-3 text-sm font-medium text-gray-900 underline"
                                >
                                    다시 불러오기
                                </button>
                            </Notice>
                        ) : (
                            <>
                                <div className="flex justify-end gap-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        icon={<Printer className="h-4 w-4" />}
                                        onClick={() => window.print()}
                                    >
                                        인쇄
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        icon={<FileDown className="h-4 w-4" />}
                                        loading={pdfSaving}
                                        onClick={() => void savePdf()}
                                    >
                                        PDF 저장
                                    </Button>
                                </div>

                                <TransferSheet ref={sheetRef} detail={detail} />

                                {canCancel ? (
                                    <div className="flex items-center justify-center gap-2">
                                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                                            관리자
                                        </span>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            icon={<Trash2 className="h-4 w-4" />}
                                            className="!border-red-300 !text-red-600 hover:!bg-red-50"
                                            onClick={() => setCancelOpen(true)}
                                        >
                                            전표 취소
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </PageContainer>
                </div>
            </div>

            {detail ? (
                <CancelTransferModal
                    isOpen={cancelOpen}
                    transferNo={detail.transferNo}
                    onClose={() => setCancelOpen(false)}
                    onConfirm={async (reason) => {
                        try {
                            await reverseInventoryTransfer({
                                requestId: crypto.randomUUID(),
                                transferId: detail.id,
                                reason,
                            });
                            setCancelOpen(false);
                            showSuccess({ message: "전표를 취소했습니다. 재고가 이동 전으로 돌아갔습니다." });
                            await load();
                        } catch (err) {
                            console.error(err);
                            showError({
                                message: err instanceof Error ? err.message : "전표를 취소하지 못했습니다.",
                            });
                        }
                    }}
                />
            ) : null}
        </div>
    );
}

function Notice({ children }: { children: ReactNode }) {
    return (
        <div className="rounded-2xl border border-gray-200 px-4 py-14 text-center text-sm text-gray-500">
            {children}
        </div>
    );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 text-sm">
            <span className="rounded bg-gray-100 px-2 py-1 text-gray-600">{label}</span>
            <span className="min-w-0 break-words text-gray-900">{children}</span>
        </div>
    );
}

const TransferSheet = ({
    ref,
    detail,
}: {
    ref: Ref<HTMLDivElement>;
    detail: TransferDetail;
}) => {
    const totals = unitTotalsOf(detail);
    const reversed = !!detail.reversedBy;
    return (
        <div
            ref={ref}
            data-transfer-sheet
            className="mx-auto w-full max-w-[880px] rounded-xl border border-gray-300 bg-white px-5 py-6 md:px-8 md:py-8"
        >
            <div className="flex items-start gap-3">
                <img src="/images/RTBlogo.png" alt="RTB" className="h-7 w-auto shrink-0" />
                <div className="min-w-0 flex-1 text-center">
                    <h1 className="text-lg font-bold text-gray-900 md:text-xl">공구·자재 이동전표</h1>
                    <p className="mt-1 text-sm text-gray-600">{detail.transferNo}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row">
                    <TransferKindChip kind={detail.kind} />
                    {detail.purpose === "reversal" ? (
                        <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">
                            취소 전표
                        </span>
                    ) : (
                        <TransferStatusChip reversed={reversed} />
                    )}
                </div>
            </div>

            <div className="mt-6 grid gap-3 border-y border-gray-200 py-4 md:grid-cols-2 md:gap-x-8">
                <div className="flex flex-col gap-2">
                    <InfoRow label="이동 일시">{formatMovedAt(detail.movedAt)}</InfoRow>
                    <InfoRow label="출발지">{detail.fromLabel}</InfoRow>
                    <InfoRow label="도착지">{detail.toLabel}</InfoRow>
                </div>
                <div className="flex flex-col gap-2">
                    <InfoRow label="처리자">{detail.createdByName}</InfoRow>
                    {detail.reverses ? (
                        <InfoRow label="원래 전표">{detail.reverses.transferNo}</InfoRow>
                    ) : null}
                </div>
            </div>

            <h2 className="mt-5 text-sm font-bold text-gray-900">이동 품목</h2>
            {/* 모바일: 품목을 한 줄씩(표는 옆으로 밀어야 보여서) */}
            <ul className="mt-2 divide-y divide-gray-100 rounded-lg border border-gray-200 md:hidden">
                {detail.lines.map((line) => (
                    <li key={line.lineNo} className="flex gap-3 px-3 py-2.5 text-sm">
                        <span className="w-5 shrink-0 text-center text-gray-400">{line.lineNo}</span>
                        <div className="min-w-0 flex-1">
                            <p className="break-words text-gray-900">
                                {line.itemName}
                                {line.itemSpec ? (
                                    <span className="ml-1.5 text-gray-500">{line.itemSpec}</span>
                                ) : null}
                            </p>
                            <p className="mt-0.5 break-words text-xs text-gray-500">
                                {line.fromPath}
                                {slotText(line.fromSlotCode)} → {line.toPath}
                                {slotText(line.toSlotCode)}
                            </p>
                        </div>
                        <span className="shrink-0 whitespace-nowrap text-gray-900">
                            {trimQuantity(line.quantity)} {line.unit}
                        </span>
                    </li>
                ))}
            </ul>
            <div className="mt-2 hidden overflow-x-auto rounded-lg border border-gray-200 md:block">
                <table className="w-full min-w-[560px] text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                        <tr>
                            <th className="w-12 px-3 py-2 text-center font-medium">No.</th>
                            <th className="px-3 py-2 text-left font-medium">품목명</th>
                            <th className="px-3 py-2 text-left font-medium">규격</th>
                            <th className="px-3 py-2 text-left font-medium">출발지 (보관 위치)</th>
                            <th className="px-3 py-2 text-left font-medium">도착지 (보관 위치)</th>
                            <th className="px-3 py-2 text-right font-medium">수량</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {detail.lines.map((line) => (
                            <tr key={line.lineNo}>
                                <td className="px-3 py-2 text-center text-gray-500">{line.lineNo}</td>
                                <td className="px-3 py-2 text-gray-900">{line.itemName}</td>
                                <td className="px-3 py-2 text-gray-600">{line.itemSpec}</td>
                                <td className="px-3 py-2 text-gray-600">
                                    {line.fromPath}
                                    {slotText(line.fromSlotCode)}
                                </td>
                                <td className="px-3 py-2 text-gray-600">
                                    {line.toPath}
                                    {slotText(line.toSlotCode)}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-right text-gray-900">
                                    {trimQuantity(line.quantity)} {line.unit}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-3 text-right text-sm font-bold text-gray-900">
                {formatUnitTotals(detail.lines.length, totals).replace(" · ", " · 총 ")}
            </p>

            <div className="mt-5 flex flex-col gap-2 border-t border-gray-200 pt-4">
                <InfoRow label="메모">{detail.memo.trim() || "—"}</InfoRow>
                {detail.reversedBy ? (
                    <>
                        <InfoRow label="취소">
                            {formatMovedAt(detail.reversedBy.movedAt)} · {detail.reversedBy.createdByName}{" "}
                            · 취소 전표 {detail.reversedBy.transferNo}
                        </InfoRow>
                        <InfoRow label="취소 사유">{detail.reversedBy.reason}</InfoRow>
                    </>
                ) : null}
            </div>
        </div>
    );
};

function CancelTransferModal({
    isOpen,
    transferNo,
    onClose,
    onConfirm,
}: {
    isOpen: boolean;
    transferNo: string;
    onClose: () => void;
    onConfirm: (reason: string) => Promise<void>;
}) {
    const [reason, setReason] = useState("");
    const [submitting, setSubmitting] = useState(false);
    useEffect(() => {
        if (isOpen) setReason("");
    }, [isOpen]);
    const trimmed = reason.trim();
    return (
        <BaseModal
            isOpen={isOpen}
            onClose={() => {
                if (!submitting) onClose();
            }}
            title="전표 취소"
            maxWidth="max-w-md"
            footer={
                <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={onClose} disabled={submitting}>
                        닫기
                    </Button>
                    <Button
                        variant="danger"
                        disabled={!trimmed}
                        loading={submitting}
                        onClick={async () => {
                            setSubmitting(true);
                            try {
                                await onConfirm(trimmed);
                            } finally {
                                setSubmitting(false);
                            }
                        }}
                    >
                        전표 취소
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-3 text-sm text-gray-700">
                <p>
                    {transferNo} 전표를 취소하시겠습니까?
                    <br />
                    품목을 이동 전 위치로 되돌리는 취소 전표가 새로 만들어집니다.
                </p>
                <label className="flex flex-col gap-1.5">
                    <span className="font-semibold text-gray-900">취소 사유</span>
                    <textarea
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        rows={3}
                        maxLength={500}
                        placeholder="취소 사유를 입력해 주세요"
                        className="resize-none rounded-lg border border-gray-200 px-3 py-2 outline-none focus:border-gray-400"
                    />
                </label>
            </div>
        </BaseModal>
    );
}
