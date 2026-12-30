// 지출 > 공무팀 법인카드 내역의 본문. 화면 틀(사이드바 · 헤더)은 CorporateCardPage 가 씌운다
// 엑셀 「출장 지출 내역서」의 지출 내역 리스트(일자 · 적요 · 세부 내용 · 금액 · 영수증)를 화면으로 옮겼다.
// 저장: lib/corporateCardApi.ts (표 corporate_card_* · 버킷 corporate-card-receipts). 지출은 각자 자기 것만 보인다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SectionCard from "../../../components/ui/SectionCard";
import DatePicker from "../../../components/ui/DatePicker";
import TextInput from "../../../components/ui/TextInput";
import Select from "../../../components/common/Select";
import Button from "../../../components/common/Button";
import YearMonthSelector from "../../../components/common/YearMonthSelector";
import RequiredIndicator from "../../../components/ui/RequiredIndicator";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import BaseModal from "../../../components/ui/BaseModal";
import { IconCalendar, IconClose, IconDownload, IconPlus, IconTrash } from "../../../components/icons/Icons";
import { buildCorporateCardPdf } from "../../../lib/corporateCardPdf";
import {
    addCorporateCardKind,
    createCorporateCardExpenses,
    deleteCorporateCardExpense,
    fetchCorporateCardKinds,
    fetchCorporateCardMonth,
    hideCorporateCardKind,
    type CorporateCardExpense,
    type CorporateCardKind,
} from "../../../lib/corporateCardApi";
import { useToast } from "../../../components/ui/ToastProvider";
import ReceiptReadBox from "../../../components/receipt/ReceiptReadBox";
import { useReceiptReads } from "../../../hooks/useReceiptReads";
import { isReceiptOcrEnabled } from "../../../lib/receiptOcrApi";
import {
    RECEIPT_TYPE_ERROR,
    ReceiptDropArea,
    ReceiptDropHint,
    ReceiptDropZone,
    splitReceiptFiles,
    useReceiptPasteAndDropGuard,
} from "../../../components/receipt/receiptInput";
import {
    EXPENSE_CURRENCY_OPTIONS,
    formatCurrency,
    parseCurrency,
    sanitizeDecimalAmountInput,
} from "../../../store/workReportStore";

/** 보기 · 미리보기에 쓰는 영수증 모양 (입력 중이면 blob: 주소, 저장된 것이면 서명된 주소) */
type ViewReceipt = { id: string; name: string; type: string; url: string };
type DraftReceipt = ViewReceipt & { file: File };

type DraftRow = {
    id: string;
    date: string;
    /** 윗줄에서 이어받은 날짜 */
    inheritedDate: string;
    kindId: string;
    detail: string;
    amount: string;
    currency: string;
    receipts: DraftReceipt[];
};

type RowErrors = { date?: boolean; kindId?: boolean; amount?: boolean; receipts?: boolean };
type LoadState = "loading" | "ready" | "error";

const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const emptyRow = (from?: Pick<DraftRow, "date">): DraftRow => ({
    id: newId("row"),
    // 같은 날 여러 건을 적는 일이 많아(엑셀도 같은 날은 날짜를 비워 둠) 윗줄의 날짜를 이어받는다
    date: from?.date ?? "",
    inheritedDate: from?.date ?? "",
    kindId: "",
    detail: "",
    amount: "",
    // 통화는 이어받지 않고 늘 원화로 시작한다 (달러 줄 다음 원화 지출이 달러로 잘못 들어가는 것을 막는다)
    currency: "원",
    receipts: [],
});

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 2025-06-04 → 2025. 6. 4 (수) */
function formatDay(value: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!match) return value;
    const [, y, m, d] = match;
    const weekday = WEEKDAYS[new Date(Number(y), Number(m) - 1, Number(d)).getDay()];
    return `${y}. ${Number(m)}. ${Number(d)} (${weekday})`;
}

const isBlankRow = (row: DraftRow) =>
    !row.kindId && !row.detail.trim() && !row.amount && row.receipts.length === 0;

const NOW = new Date();
const YEAR_OPTIONS = Array.from({ length: 5 }, (_, i) => NOW.getFullYear() - 2 + i).map((y) => ({
    value: `${y}년`,
    label: `${y}년`,
}));
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({ value: `${i + 1}월`, label: `${i + 1}월` }));

export default function CorporateCardContent({
    authorName,
    department,
}: {
    authorName: string;
    department: string;
}) {
    const { showSuccess, showError } = useToast();
    const [rows, setRows] = useState<DraftRow[]>(() => [emptyRow()]);

    // ── 종류 ──
    const [kinds, setKinds] = useState<CorporateCardKind[]>([]);
    const [kindsState, setKindsState] = useState<LoadState>("loading");
    const [kindsError, setKindsError] = useState("");
    const [kindModalOpen, setKindModalOpen] = useState(false);
    const loadKinds = useCallback(async () => {
        try {
            const next = await fetchCorporateCardKinds();
            setKinds(next);
            setKindsState("ready");
            // 방금 숨긴 종류를 고른 입력 줄은 비운다
            const activeIds = new Set(next.filter((kind) => kind.isActive).map((kind) => kind.id));
            setRows((prev) => prev.map((row) => (row.kindId && !activeIds.has(row.kindId) ? { ...row, kindId: "" } : row)));
        } catch (error) {
            console.error(error);
            setKindsError(error instanceof Error ? error.message : "");
            setKindsState("error");
        }
    }, []);
    useEffect(() => {
        void loadKinds();
    }, [loadKinds]);
    const kindOptions = useMemo(
        () => kinds.filter((kind) => kind.isActive).map((kind) => ({ value: kind.id, label: kind.name })),
        [kinds]
    );

    // ── 입력 줄 ──
    const [errors, setErrors] = useState<Record<string, RowErrors>>({});
    const [focusedAmountRowId, setFocusedAmountRowId] = useState<string | null>(null);
    const [pasteTargetRowId, setPasteTargetRowId] = useState<string | null>(null);
    const [flashRowId, setFlashRowId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [progress, setProgress] = useState<string | null>(null);

    // ── 지출 내역 (연 · 월) ──
    // 처음에는 이번 달 (개인 지출 기록과 같은 기본값)
    const [viewYear, setViewYear] = useState(`${NOW.getFullYear()}년`);
    const [viewMonth, setViewMonth] = useState(`${NOW.getMonth() + 1}월`);
    const [items, setItems] = useState<CorporateCardExpense[]>([]);
    const [listState, setListState] = useState<LoadState>("loading");
    const [listError, setListError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);
    const year = parseInt(viewYear, 10);
    const month = parseInt(viewMonth, 10);

    useEffect(() => {
        let cancelled = false;
        setListState("loading");
        fetchCorporateCardMonth(year, month)
            .then((next) => {
                if (cancelled) return;
                setItems(next);
                setListState("ready");
            })
            .catch((error: unknown) => {
                if (cancelled) return;
                console.error(error);
                setListError(error instanceof Error ? error.message : "지출 내역을 불러오지 못했습니다.");
                setListState("error");
            });
        return () => {
            cancelled = true;
        };
    }, [year, month, reloadKey]);

    const [preview, setPreview] = useState<ViewReceipt | null>(null);
    const [gallery, setGallery] = useState<{ item: CorporateCardExpense; index: number } | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<CorporateCardExpense | null>(null);
    const [deleting, setDeleting] = useState(false);

    // 입력 중인 영수증 미리보기 주소(blob:)는 지울 때 · 등록할 때 · 화면을 떠날 때 돌려준다
    const blobUrls = useRef(new Set<string>());
    useEffect(() => {
        const urls = blobUrls.current;
        return () => {
            urls.forEach((url) => URL.revokeObjectURL(url));
            urls.clear();
        };
    }, []);
    const releaseReceipts = (receipts: DraftReceipt[]) => {
        receipts.forEach((receipt) => {
            URL.revokeObjectURL(receipt.url);
            blobUrls.current.delete(receipt.url);
        });
    };

    const updateRow = (rowId: string, patch: Partial<DraftRow>) => {
        setRows((prev) => prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
        const keys = Object.keys(patch) as (keyof RowErrors)[];
        if (keys.some((key) => errors[rowId]?.[key])) {
            setErrors((prev) => {
                const next = { ...prev[rowId] };
                keys.forEach((key) => delete next[key]);
                return { ...prev, [rowId]: next };
            });
        }
    };

    const addReceipts = (rowId: string, files: FileList | File[] | null): number => {
        if (saving) return 0;
        const { accepted, rejectedCount } = splitReceiptFiles(files);
        if (rejectedCount > 0) showError(RECEIPT_TYPE_ERROR);
        if (accepted.length === 0) return 0;
        const next: DraftReceipt[] = accepted.map((file) => {
            const url = URL.createObjectURL(file);
            blobUrls.current.add(url);
            return { id: newId("receipt"), name: file.name, type: file.type || "application/octet-stream", url, file };
        });
        setRows((prev) => prev.map((row) => (row.id === rowId ? { ...row, receipts: [...row.receipts, ...next] } : row)));
        if (errors[rowId]?.receipts) {
            setErrors((prev) => ({ ...prev, [rowId]: { ...prev[rowId], receipts: false } }));
        }
        return next.length;
    };

    const removeReceipt = (rowId: string, receiptId: string) => {
        const target = rows.find((row) => row.id === rowId)?.receipts.find((receipt) => receipt.id === receiptId);
        if (target) releaseReceipts([target]);
        setRows((prev) =>
            prev.map((row) =>
                row.id === rowId ? { ...row, receipts: row.receipts.filter((receipt) => receipt.id !== receiptId) } : row
            )
        );
    };

    const addRow = () => {
        const last = rows[rows.length - 1];
        const row = emptyRow(last);
        setRows((prev) => [...prev, row]);
        setPasteTargetRowId(row.id);
    };

    const removeRow = (rowId: string) => {
        const target = rows.find((row) => row.id === rowId);
        if (target) releaseReceipts(target.receipts);
        setRows((prev) => (prev.length > 1 ? prev.filter((row) => row.id !== rowId) : [emptyRow()]));
        setErrors((prev) => {
            const next = { ...prev };
            delete next[rowId];
            return next;
        });
    };

    const allReceipts = useMemo(() => rows.flatMap((row) => row.receipts), [rows]);
    const startRead = useReceiptReads(allReceipts, undefined, isReceiptOcrEnabled);

    // 붙여넣기 대상: 마우스를 올린 줄. 정해 둔 줄이 없거나 지워졌으면 마지막 줄 (자재 작성과 같은 방식)
    const effectivePasteTargetId = rows.some((row) => row.id === pasteTargetRowId)
        ? pasteTargetRowId
        : (rows[rows.length - 1]?.id ?? null);

    useReceiptPasteAndDropGuard((files) => {
        // 저장 중에는 받지 않는다 (붙여넣은 것이 저장되지 않고 사라지는 것을 막는다)
        if (saving) return true;
        const index = rows.findIndex((row) => row.id === effectivePasteTargetId);
        if (index < 0) return false;
        const added = addReceipts(rows[index].id, files);
        if (added > 0) {
            setFlashRowId(rows[index].id);
            showSuccess(`${rows.length > 1 ? `${index + 1}번째 줄에 ` : ""}영수증 ${added}장을 붙였습니다.`);
        }
        return true;
    });

    useEffect(() => {
        if (!flashRowId) return;
        const timer = window.setTimeout(() => setFlashRowId(null), 1200);
        return () => window.clearTimeout(timer);
    }, [flashRowId]);

    const filledRows = rows.filter((row) => !isBlankRow(row));

    const handleRegister = async () => {
        if (saving) return;
        if (filledRows.length === 0) {
            showError("등록할 지출을 입력해 주세요.");
            return;
        }
        const nextErrors: Record<string, RowErrors> = {};
        filledRows.forEach((row) => {
            const rowErrors: RowErrors = {};
            if (!row.date) rowErrors.date = true;
            if (!row.kindId) rowErrors.kindId = true;
            if (parseCurrency(row.amount) <= 0) rowErrors.amount = true;
            // 영수증은 필수: 한 장 이상
            if (row.receipts.length === 0) rowErrors.receipts = true;
            if (Object.keys(rowErrors).length > 0) nextErrors[row.id] = rowErrors;
        });
        if (Object.keys(nextErrors).length > 0) {
            setErrors(nextErrors);
            const firstRow = rows.find((row) => nextErrors[row.id]);
            const first = rows.findIndex((row) => row === firstRow) + 1;
            const firstErrors = firstRow ? nextErrors[firstRow.id] : {};
            const onlyReceipt = Object.keys(firstErrors).every((key) => key === "receipts");
            showError(
                onlyReceipt
                    ? `${first}번째 줄에 영수증이 없습니다. 영수증은 필수입니다.`
                    : `${first}번째 줄에 비어 있는 칸이 있습니다.`
            );
            return;
        }

        setSaving(true);
        try {
            const count = await createCorporateCardExpenses(
                filledRows.map((row) => ({
                    date: row.date,
                    kindId: row.kindId,
                    detail: row.detail,
                    amount: parseCurrency(row.amount),
                    currency: row.currency,
                    receipts: row.receipts.map((receipt) => receipt.file),
                })),
                (done, total) => setProgress(`영수증 올리는 중 ${done}/${total}`)
            );

            rows.forEach((row) => releaseReceipts(row.receipts));
            const last = rows[rows.length - 1];
            setRows([emptyRow({ date: last.date })]);
            setErrors({});

            // 방금 등록한 건이 보이도록 첫 줄의 달로 옮긴다 (개인 지출 기록과 같은 동작)
            const [y, m] = filledRows[0].date.split("-").map(Number);
            const shownKey = `${y}-${String(m).padStart(2, "0")}`;
            setViewYear(`${y}년`);
            setViewMonth(`${m}월`);
            setReloadKey((key) => key + 1);
            const elsewhere = filledRows.filter((row) => !row.date.startsWith(shownKey)).length;
            showSuccess(`지출 ${count}건을 등록했습니다.${elsewhere > 0 ? ` (${elsewhere}건은 다른 달에 있습니다)` : ""}`);
        } catch (error) {
            console.error("법인카드 내역 등록 실패:", error);
            showError(error instanceof Error ? error.message : "등록하지 못했습니다.");
        } finally {
            setSaving(false);
            setProgress(null);
        }
    };

    const [exporting, setExporting] = useState(false);
    const handleExportPdf = async () => {
        if (exporting || items.length === 0) return;
        // 생성이 끝난 뒤 window.open 을 부르면 팝업 차단에 걸리므로, 누른 순간 빈 창을 먼저 연다
        const win = window.open("", "_blank");
        setExporting(true);
        try {
            const blob = await buildCorporateCardPdf({ authorName, department, year, month, items });
            const url = URL.createObjectURL(blob);
            if (win) {
                win.location.href = url;
            } else {
                const link = document.createElement("a");
                link.href = url;
                link.download = `공무팀_법인카드내역_${authorName}_${year}년${month}월.pdf`;
                link.click();
            }
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (error) {
            win?.close();
            console.error("PDF 만들기 실패:", error);
            showError("PDF를 만들지 못했습니다.");
        } finally {
            setExporting(false);
        }
    };

    const confirmDelete = async () => {
        if (!deleteTarget || deleting) return;
        setDeleting(true);
        try {
            await deleteCorporateCardExpense(deleteTarget);
            setItems((prev) => prev.filter((item) => item.id !== deleteTarget.id));
            showSuccess("지출을 삭제했습니다.");
            setDeleteTarget(null);
        } catch (error) {
            showError(error instanceof Error ? error.message : "삭제하지 못했습니다.");
        } finally {
            setDeleting(false);
        }
    };

    // 통화가 섞이면 통화마다 따로 더한다 (원과 달러를 한 숫자로 합치지 않는다)
    const totals = useMemo(() => {
        const map = new Map<string, number>();
        items.forEach((item) => map.set(item.currency, (map.get(item.currency) ?? 0) + item.amount));
        return Array.from(map.entries());
    }, [items]);

    if (kindsState === "loading") {
        return <p className="py-16 text-center text-sm text-gray-400">불러오는 중…</p>;
    }
    if (kindsState === "error") {
        return (
            <div className="flex flex-col items-center gap-3 py-16">
                <p className="text-sm text-gray-600">{kindsError || "법인카드 내역을 불러오지 못했습니다."}</p>
                <Button
                    variant="outline"
                    size="md"
                    onClick={() => {
                        setKindsState("loading");
                        void loadKinds();
                    }}
                >
                    다시 불러오기
                </Button>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3">
            {/* 1. 여러 건 한 번에 입력 */}
            <SectionCard
                title="지출 등록"
                className="border-gray-200"
                headerContent={
                    <button
                        type="button"
                        onClick={() => setKindModalOpen(true)}
                        disabled={saving}
                        className="h-9 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-gray-100 disabled:opacity-40"
                    >
                        종류 관리
                    </button>
                }
            >
                <fieldset disabled={saving} className="contents">
                    <div className="flex flex-col gap-3">
                        {rows.map((row, index) => {
                            const rowErrors = errors[row.id] ?? {};
                            const isPasteTarget = rows.length > 1 && effectivePasteTargetId === row.id;
                            return (
                                <ReceiptDropArea
                                    key={row.id}
                                    onFiles={(files) => {
                                        setPasteTargetRowId(row.id);
                                        if (addReceipts(row.id, files) > 0) setFlashRowId(row.id);
                                    }}
                                    onPointerEnter={(event) => {
                                        if (event.pointerType === "mouse") setPasteTargetRowId(row.id);
                                    }}
                                    className={(dragging) =>
                                        `rounded-2xl bg-gray-100 p-3 md:p-4 flex flex-col gap-3 transition-[outline-color] ${
                                            dragging
                                                ? ""
                                                : isPasteTarget
                                                  ? "pointer-fine:outline-2 pointer-fine:outline-blue-400"
                                                  : "outline-2 outline-transparent"
                                        }`
                                    }
                                >
                                    {(dragging) => (
                                        <>
                                            <div className="flex items-center justify-between">
                                                <span className="text-sm font-semibold text-gray-700">{index + 1}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => removeRow(row.id)}
                                                    className="flex h-8 items-center gap-1 rounded-lg px-2 text-sm text-gray-500 hover:bg-gray-200"
                                                >
                                                    <IconTrash className="h-4 w-4" />
                                                    {rows.length > 1 ? "줄 삭제" : "비우기"}
                                                </button>
                                            </div>

                                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-[200px_160px_minmax(0,1fr)_240px]">
                                                <div>
                                                    <DatePicker
                                                        label="일자"
                                                        value={row.date}
                                                        onChange={(value) => updateRow(row.id, { date: value })}
                                                        placeholder="연도. 월. 일"
                                                        icon={<IconCalendar className="w-5 h-5" />}
                                                        iconPosition="right"
                                                        error={rowErrors.date ? "일자를 고르십시오." : undefined}
                                                    />
                                                </div>
                                                <Select
                                                    label="종류"
                                                    fullWidth
                                                    placeholder={kindOptions.length > 0 ? "종류 선택" : "종류 관리에서 추가"}
                                                    options={kindOptions}
                                                    value={row.kindId}
                                                    onChange={(value) => updateRow(row.id, { kindId: value })}
                                                    error={rowErrors.kindId ? "종류를 고르십시오." : undefined}
                                                />
                                                <TextInput
                                                    label="내용"
                                                    placeholder="예: 상민 외 2명 중식"
                                                    value={row.detail}
                                                    onChange={(value) => updateRow(row.id, { detail: value.slice(0, 200) })}
                                                />
                                                <div className="flex flex-col gap-2">
                                                    <span className="text-sm text-gray-600">금액</span>
                                                    <div className="flex gap-2">
                                                        <div className="min-w-0 flex-1">
                                                            <TextInput
                                                                placeholder="0"
                                                                inputMode="decimal"
                                                                value={
                                                                    focusedAmountRowId === row.id || !row.amount
                                                                        ? row.amount
                                                                        : formatCurrency(parseCurrency(row.amount))
                                                                }
                                                                onChange={(value) =>
                                                                    updateRow(row.id, { amount: sanitizeDecimalAmountInput(value) })
                                                                }
                                                                onFocus={() => {
                                                                    setFocusedAmountRowId(row.id);
                                                                    const num = parseCurrency(row.amount);
                                                                    updateRow(row.id, { amount: num > 0 ? String(num) : "" });
                                                                }}
                                                                onBlur={() => setFocusedAmountRowId(null)}
                                                                error={rowErrors.amount ? "금액을 넣으십시오." : undefined}
                                                            />
                                                        </div>
                                                        <div className="w-24 shrink-0">
                                                            <Select
                                                                options={[...EXPENSE_CURRENCY_OPTIONS]}
                                                                value={row.currency}
                                                                onChange={(value) => updateRow(row.id, { currency: value })}
                                                                aria-label="통화"
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="flex flex-col gap-2">
                                                <span className="text-sm text-gray-600">
                                                    영수증
                                                    <RequiredIndicator />
                                                </span>
                                                <ReceiptDropZone
                                                    className={`min-h-12 rounded-xl bg-white px-4 py-2 text-sm text-gray-500 ${
                                                        rowErrors.receipts ? "outline-2 outline-red-400" : ""
                                                    }`}
                                                    flash={flashRowId === row.id}
                                                    handleDrop={false}
                                                    dragging={dragging}
                                                    onFiles={(files) => {
                                                        setPasteTargetRowId(row.id);
                                                        if (addReceipts(row.id, files) > 0) setFlashRowId(row.id);
                                                    }}
                                                    hint={
                                                        rows.length === 1 ? (
                                                            <ReceiptDropHint>끌어다 놓거나 캡처를 붙여넣기(Ctrl+V)</ReceiptDropHint>
                                                        ) : isPasteTarget ? (
                                                            <ReceiptDropHint active>Ctrl+V로 여기에 붙여넣기 · 끌어다 놓기</ReceiptDropHint>
                                                        ) : (
                                                            <ReceiptDropHint>끌어다 놓기 · 이 줄에 마우스를 올리고 Ctrl+V</ReceiptDropHint>
                                                        )
                                                    }
                                                />
                                                {rowErrors.receipts && (
                                                    <p className="text-xs text-red-500">영수증을 첨부하십시오.</p>
                                                )}
                                                {row.receipts.length > 0 && (
                                                    <div className="flex flex-wrap gap-2">
                                                        {row.receipts.map((receipt) => (
                                                            <div
                                                                key={receipt.id}
                                                                className="flex max-w-full items-center gap-2 rounded-xl bg-white py-1.5 pl-1.5 pr-1"
                                                            >
                                                                <ReceiptThumb receipt={receipt} onOpen={() => setPreview(receipt)} />
                                                                <span className="min-w-0 max-w-[180px] truncate text-sm text-gray-700">
                                                                    {receipt.name}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    aria-label="영수증 삭제"
                                                                    onClick={() => removeReceipt(row.id, receipt.id)}
                                                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                                                                >
                                                                    <IconClose className="h-4 w-4" />
                                                                </button>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                                {isReceiptOcrEnabled && (
                                                    <ReceiptReadBox
                                                        receipts={row.receipts}
                                                        values={{
                                                            date: row.date,
                                                            amount: row.amount,
                                                            currency: row.currency,
                                                            kind: kindOptions.find((kind) => kind.value === row.kindId)?.label ?? "",
                                                        }}
                                                        defaultDate={row.inheritedDate}
                                                        kinds={kindOptions.map((kind) => kind.label)}
                                                        startRead={startRead}
                                                        onFill={({ kind, ...patch }) =>
                                                            updateRow(row.id, {
                                                                ...patch,
                                                                ...(kind !== undefined && {
                                                                    kindId: kindOptions.find((option) => option.label === kind)?.value ?? "",
                                                                }),
                                                            })
                                                        }
                                                    />
                                                )}
                                            </div>
                                        </>
                                    )}
                                </ReceiptDropArea>
                            );
                        })}

                        <button
                            type="button"
                            onClick={addRow}
                            className="flex h-12 items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 text-sm font-medium text-gray-600 hover:bg-gray-50"
                        >
                            <IconPlus className="h-4 w-4" />줄 추가
                        </button>
                    </div>
                </fieldset>

                <Button
                    variant={filledRows.length > 0 ? "primary" : "disabled"}
                    size="lg"
                    fullWidth
                    disabled={filledRows.length === 0}
                    loading={saving}
                    onClick={handleRegister}
                >
                    {saving ? (progress ?? "등록 중…") : filledRows.length > 0 ? `${filledRows.length}건 등록` : "등록"}
                </Button>
            </SectionCard>

            {/* 2. 지출 내역 (엑셀의 리스트) */}
            <SectionCard title="지출 내역" className="border-gray-200">
                <div className="flex flex-wrap items-center gap-3">
                    <YearMonthSelector
                        year={viewYear}
                        month={viewMonth}
                        onYearChange={setViewYear}
                        onMonthChange={setViewMonth}
                        yearOptions={YEAR_OPTIONS}
                        monthOptions={MONTH_OPTIONS}
                    />
                    {listState === "ready" && <span className="text-sm text-gray-500">{items.length}건</span>}
                    <div className="ml-auto">
                        <Button
                            variant={listState === "ready" && items.length > 0 ? "outline" : "disabled"}
                            size="md"
                            disabled={listState !== "ready" || items.length === 0}
                            loading={exporting}
                            onClick={handleExportPdf}
                        >
                            <span className="flex items-center gap-1.5">
                                <IconDownload className="h-4 w-4" />
                                PDF 내보내기
                            </span>
                        </Button>
                    </div>
                </div>
                {listState === "loading" ? (
                    <p className="py-10 text-center text-sm text-gray-400">불러오는 중…</p>
                ) : listState === "error" ? (
                    <div className="flex flex-col items-center gap-3 py-10">
                        <p className="text-sm text-gray-600">{listError}</p>
                        <Button variant="outline" size="md" onClick={() => setReloadKey((key) => key + 1)}>
                            다시 불러오기
                        </Button>
                    </div>
                ) : items.length === 0 ? (
                    <p className="py-10 text-center text-sm text-gray-400">
                        {year}년 {month}월 지출 없음
                    </p>
                ) : (
                    <>
                        {/* 넓은 화면: 엑셀과 같은 표 */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-gray-200 text-left text-gray-500">
                                        {/* PDF 와 같은 지출 번호: 그 달을 날짜순으로 센 1, 2, 3 … */}
                                        <th className="w-10 py-2 pr-3 font-medium whitespace-nowrap">No.</th>
                                        <th className="py-2 pr-3 font-medium whitespace-nowrap">일자</th>
                                        <th className="py-2 pr-3 font-medium whitespace-nowrap">종류</th>
                                        <th className="py-2 pr-3 font-medium">내용</th>
                                        <th className="py-2 pr-3 text-right font-medium whitespace-nowrap">금액</th>
                                        <th className="py-2 pr-3 font-medium whitespace-nowrap">영수증</th>
                                        <th className="w-10 py-2" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {items.map((item, index) => (
                                        <tr key={item.id} className="border-b border-gray-100 align-middle">
                                            <td className="py-3 pr-3 font-semibold text-gray-500">{index + 1}</td>
                                            <td className="py-3 pr-3 whitespace-nowrap text-gray-700">{formatDay(item.date)}</td>
                                            <td className="py-3 pr-3 whitespace-nowrap">
                                                <span className="rounded-md bg-gray-100 px-2 py-1 text-gray-700">{item.kind}</span>
                                            </td>
                                            <td className="py-3 pr-3 text-gray-900">{item.detail || "-"}</td>
                                            <td className="py-3 pr-3 text-right whitespace-nowrap font-medium text-gray-900">
                                                {formatCurrency(item.amount)}
                                                {item.currency}
                                            </td>
                                            <td className="py-3 pr-3">
                                                <ReceiptCell item={item} onOpen={(index) => setGallery({ item, index })} />
                                            </td>
                                            <td className="py-3">
                                                <button
                                                    type="button"
                                                    aria-label="지출 삭제"
                                                    onClick={() => setDeleteTarget(item)}
                                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                                                >
                                                    <IconTrash className="h-4 w-4" />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* 좁은 화면: 한 건씩 카드 */}
                        <div className="flex flex-col gap-2 md:hidden">
                            {items.map((item, index) => (
                                <div key={item.id} className="rounded-xl border border-gray-200 p-3">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-xs text-gray-500">
                                                <span className="mr-1.5 font-semibold text-gray-700">No.{index + 1}</span>
                                                {formatDay(item.date)}
                                            </p>
                                            <p className="mt-1 text-sm text-gray-900">
                                                <span className="mr-2 rounded-md bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700">
                                                    {item.kind}
                                                </span>
                                                {item.detail || "-"}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            aria-label="지출 삭제"
                                            onClick={() => setDeleteTarget(item)}
                                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100"
                                        >
                                            <IconTrash className="h-4 w-4" />
                                        </button>
                                    </div>
                                    <div className="mt-2 flex items-center justify-between gap-2">
                                        <ReceiptCell item={item} onOpen={(index) => setGallery({ item, index })} />
                                        <span className="font-semibold text-gray-900">
                                            {formatCurrency(item.amount)}
                                            {item.currency}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 border-t border-gray-200 pt-3">
                            <span className="text-sm text-gray-500">합계</span>
                            {totals.map(([currency, sum]) => (
                                <span key={currency} className="text-lg font-semibold text-gray-900">
                                    {formatCurrency(sum)}
                                    {currency}
                                </span>
                            ))}
                        </div>
                    </>
                )}
            </SectionCard>

            {(preview || gallery) && (
                <ReceiptViewer
                    receipts={gallery ? gallery.item.receipts : [preview as ViewReceipt]}
                    startIndex={gallery ? gallery.index : 0}
                    caption={gallery ? `${formatDay(gallery.item.date)} · ${gallery.item.kind}` : undefined}
                    onClose={() => {
                        setPreview(null);
                        setGallery(null);
                    }}
                />
            )}

            <ConfirmDialog
                isOpen={deleteTarget !== null}
                onClose={() => {
                    if (!deleting) setDeleteTarget(null);
                }}
                onConfirm={confirmDelete}
                title="지출 삭제"
                message={
                    deleteTarget
                        ? `${formatDay(deleteTarget.date)} ${deleteTarget.kind} ${formatCurrency(deleteTarget.amount)}${deleteTarget.currency} 지출과 영수증 ${deleteTarget.receipts.length}장을 삭제하시겠습니까? 되돌릴 수 없습니다.`
                        : ""
                }
                confirmText="삭제"
                confirmVariant="danger"
                isLoading={deleting}
            />

            <KindManageModal
                isOpen={kindModalOpen}
                onClose={() => setKindModalOpen(false)}
                kinds={kinds}
                onChanged={loadKinds}
            />
        </div>
    );
}

/** 종류 관리: 공무팀 admin 이 함께 쓰는 목록. 삭제는 숨기기라 지난 내역의 종류는 그대로 남는다 */
function KindManageModal({
    isOpen,
    onClose,
    kinds,
    onChanged,
}: {
    isOpen: boolean;
    onClose: () => void;
    kinds: CorporateCardKind[];
    onChanged: () => Promise<void>;
}) {
    const { showSuccess, showError } = useToast();
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const activeKinds = kinds.filter((kind) => kind.isActive);

    const run = async (task: () => Promise<void>, done: string) => {
        if (busy) return;
        setBusy(true);
        try {
            await task();
            await onChanged();
            showSuccess(done);
        } catch (error) {
            showError(error instanceof Error ? error.message : "저장하지 못했습니다.");
        } finally {
            setBusy(false);
        }
    };

    const handleAdd = () =>
        run(async () => {
            await addCorporateCardKind(name, kinds);
            setName("");
        }, `「${name.trim()}」 종류를 추가했습니다.`);

    return (
        <BaseModal isOpen={isOpen} onClose={onClose} title="종류 관리">
            <div className="flex flex-col gap-4">
                <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void handleAdd();
                    }}
                >
                    <div className="min-w-0 flex-1">
                        <TextInput placeholder="새 종류 (예: 세차비)" value={name} onChange={(value) => setName(value.slice(0, 20))} />
                    </div>
                    <Button type="submit" variant={name.trim() ? "primary" : "disabled"} size="md" disabled={!name.trim()} loading={busy}>
                        추가
                    </Button>
                </form>

                {activeKinds.length === 0 ? (
                    <p className="py-6 text-center text-sm text-gray-400">종류 없음</p>
                ) : (
                    <ul className="flex max-h-[50vh] flex-col overflow-y-auto">
                        {activeKinds.map((kind) => (
                            <li key={kind.id} className="flex items-center justify-between border-b border-gray-100 py-2">
                                <span className="text-sm text-gray-800">{kind.name}</span>
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => run(() => hideCorporateCardKind(kind.id), `「${kind.name}」 종류를 삭제했습니다.`)}
                                    className="flex h-8 items-center gap-1 rounded-lg px-2 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-40"
                                >
                                    <IconTrash className="h-4 w-4" />
                                    삭제
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="text-xs text-gray-500">삭제한 종류도 지난 내역에는 그대로 남습니다.</p>
            </div>
        </BaseModal>
    );
}

function ReceiptThumb({ receipt, onOpen }: { receipt: ViewReceipt; onOpen: () => void }) {
    return receipt.type.startsWith("image/") ? (
        <button
            type="button"
            onClick={onOpen}
            className="h-10 w-10 shrink-0 overflow-hidden rounded-lg"
            title="크게 보기"
        >
            <img src={receipt.url} alt={receipt.name} className="h-full w-full object-cover" />
        </button>
    ) : (
        <button
            type="button"
            onClick={onOpen}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-800 text-[10px] font-bold text-white"
            title="크게 보기"
        >
            PDF
        </button>
    );
}

/** 목록의 영수증 칸: 첫 장 썸네일 + 장 수 */
function ReceiptCell({ item, onOpen }: { item: CorporateCardExpense; onOpen: (index: number) => void }) {
    if (item.receipts.length === 0) {
        return <span className="text-sm text-gray-400">없음</span>;
    }
    return (
        <button
            type="button"
            onClick={() => onOpen(0)}
            className="flex items-center gap-2 rounded-lg py-1 pr-2 text-sm text-gray-700 hover:bg-gray-100"
        >
            <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-gray-800">
                {item.receipts[0].type.startsWith("image/") ? (
                    <img src={item.receipts[0].url} alt="" className="h-full w-full object-cover" />
                ) : (
                    <span className="flex h-full w-full items-center justify-center text-[10px] font-bold text-white">PDF</span>
                )}
            </span>
            {item.receipts.length}장
        </button>
    );
}

/** 영수증 크게 보기. 여러 장이면 좌우로 넘긴다 */
function ReceiptViewer({
    receipts,
    startIndex,
    caption,
    onClose,
}: {
    receipts: ViewReceipt[];
    startIndex: number;
    caption?: string;
    onClose: () => void;
}) {
    const [index, setIndex] = useState(startIndex);
    const current = receipts[Math.min(index, receipts.length - 1)];

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
            if (event.key === "ArrowRight") setIndex((i) => Math.min(i + 1, receipts.length - 1));
            if (event.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose, receipts.length]);

    if (!current) return null;
    const navButton =
        "absolute top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-white/20 text-2xl text-white hover:bg-white/30 disabled:opacity-30";

    return (
        <div onClick={onClose} className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 p-4">
            <button
                type="button"
                onClick={onClose}
                className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/30"
                aria-label="닫기"
            >
                <IconClose className="h-6 w-6" />
            </button>
            {receipts.length > 1 && (
                <>
                    <button
                        type="button"
                        aria-label="이전 영수증"
                        disabled={index === 0}
                        onClick={(event) => {
                            event.stopPropagation();
                            setIndex((i) => Math.max(i - 1, 0));
                        }}
                        className={`${navButton} left-4`}
                    >
                        ‹
                    </button>
                    <button
                        type="button"
                        aria-label="다음 영수증"
                        disabled={index === receipts.length - 1}
                        onClick={(event) => {
                            event.stopPropagation();
                            setIndex((i) => Math.min(i + 1, receipts.length - 1));
                        }}
                        className={`${navButton} right-4`}
                    >
                        ›
                    </button>
                </>
            )}
            <div className="max-h-[92vh] max-w-[92vw]" onClick={(event) => event.stopPropagation()}>
                {current.type.startsWith("image/") ? (
                    <img
                        src={current.url}
                        alt={current.name}
                        className="max-h-[80vh] max-w-full rounded-xl bg-white object-contain shadow-2xl"
                    />
                ) : (
                    <iframe src={current.url} title={current.name} className="h-[80vh] w-[92vw] rounded-xl bg-white shadow-2xl" />
                )}
                <p className="mt-3 truncate text-center text-[14px] text-white">
                    {caption ? `${caption} · ` : ""}
                    {current.name}
                    {receipts.length > 1 ? ` (${index + 1}/${receipts.length})` : ""}
                </p>
            </div>
        </div>
    );
}
