import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, RotateCcw, Search } from "lucide-react";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import PageContainer from "../../components/common/PageContainer";
import Input from "../../components/common/Input";
import Select from "../../components/common/Select";
import Table from "../../components/common/Table";
import Pagination from "../../components/common/Pagination";
import DatePicker from "../../components/ui/DatePicker";
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import useIsMobile from "../../hooks/useIsMobile";
import {
    fetchTransferList,
    formatUnitTotals,
    TRANSFER_KIND_LABEL,
    TRANSFER_LIST_PAGE_SIZE,
    TRANSFER_SITE_LABEL,
    TransferHistoryPermissionError,
    type TransferKind,
    type TransferListFilters,
    type TransferListRow,
    type TransferSite,
    type TransferStatusFilter,
} from "../../lib/inventoryTransferHistoryApi";
import { TransferKindChip, TransferStatusChip } from "./transferHistoryChips";

/**
 * 이동 이력 — 이동 전표 목록.
 * 필터 · 검색 · 페이지는 주소(?from=&to=&kind=&fs=&ts=&status=&q=&page=)에 남겨서
 * 상세에서 뒤로 오거나 새로고침해도 그대로 보이게 한다.
 */

function toIsoDate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

/** 기본 기간: 이번 달 1일 ~ 오늘 */
function defaultRange(): { from: string; to: string } {
    const now = new Date();
    return { from: toIsoDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: toIsoDate(now) };
}

export function formatMovedAtShort(value: string): string {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

const KIND_OPTIONS = [
    { value: "", label: "전체" },
    ...(Object.keys(TRANSFER_KIND_LABEL) as TransferKind[]).map((k) => ({
        value: k,
        label: TRANSFER_KIND_LABEL[k],
    })),
];
const SITE_OPTIONS = [
    { value: "", label: "전체" },
    ...(Object.keys(TRANSFER_SITE_LABEL) as TransferSite[]).map((s) => ({
        value: s,
        label: TRANSFER_SITE_LABEL[s],
    })),
];
const STATUS_OPTIONS = [
    { value: "", label: "전체" },
    { value: "confirmed", label: "확정" },
    { value: "reversed", label: "취소됨" },
];

function pick<T extends string>(value: string | null, allowed: readonly string[]): T | null {
    return value && allowed.includes(value) ? (value as T) : null;
}

type LoadState = "loading" | "ready" | "error" | "forbidden";

export default function MaterialTransferHistoryPage() {
    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const isMobile = useIsMobile();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();

    const range = useMemo(defaultRange, []);
    const filters: TransferListFilters = useMemo(
        () => ({
            from: searchParams.has("from") ? searchParams.get("from") || null : range.from,
            to: searchParams.has("to") ? searchParams.get("to") || null : range.to,
            kind: pick<TransferKind>(searchParams.get("kind"), Object.keys(TRANSFER_KIND_LABEL)),
            fromSite: pick<TransferSite>(searchParams.get("fs"), Object.keys(TRANSFER_SITE_LABEL)),
            toSite: pick<TransferSite>(searchParams.get("ts"), Object.keys(TRANSFER_SITE_LABEL)),
            status: pick<TransferStatusFilter>(searchParams.get("status"), ["confirmed", "reversed"]),
            query: searchParams.get("q") ?? "",
        }),
        [range, searchParams]
    );
    const page = Math.max(1, Number(searchParams.get("page")) || 1);

    /** 필터를 바꾸면 1쪽으로 */
    const updateParams = useCallback(
        (patch: Record<string, string | null>, keepPage = false) => {
            const next = new URLSearchParams(searchParams);
            for (const [key, value] of Object.entries(patch)) {
                if (value === null) next.delete(key);
                else next.set(key, value);
            }
            if (!keepPage) next.delete("page");
            setSearchParams(next, { replace: true });
        },
        [searchParams, setSearchParams]
    );

    // 검색어는 입력이 멈춘 뒤 주소에 반영한다
    const [searchText, setSearchText] = useState(filters.query);
    useEffect(() => {
        if (searchText === filters.query) return;
        const timer = window.setTimeout(() => updateParams({ q: searchText.trim() || null }), 300);
        return () => window.clearTimeout(timer);
    }, [filters.query, searchText, updateParams]);

    const [rows, setRows] = useState<TransferListRow[]>([]);
    const [total, setTotal] = useState(0);
    const [state, setState] = useState<LoadState>("loading");
    const [error, setError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setState("loading");
        fetchTransferList(filters, page)
            .then((result) => {
                if (cancelled) return;
                setRows(result.rows);
                setTotal(result.total);
                setState("ready");
            })
            .catch((err) => {
                if (cancelled) return;
                console.error(err);
                if (err instanceof TransferHistoryPermissionError) {
                    setState("forbidden");
                } else {
                    setError(err instanceof Error ? err.message : "이동 이력을 불러오지 못했습니다.");
                    setState("error");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [filters, page, reloadKey]);

    const totalPages = Math.max(1, Math.ceil(total / TRANSFER_LIST_PAGE_SIZE));
    const openDetail = (row: TransferListRow) =>
        navigate(`/materials/transfer-history/${row.transferId}`);

    const reset = () => {
        setSearchText("");
        setSearchParams(new URLSearchParams(), { replace: true });
    };

    return (
        <div className="flex h-screen overflow-hidden bg-white">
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
                    title="공구·자재 관리 · 이동 이력"
                    onMenuClick={() => setSidebarOpen(true)}
                />
                <div className="flex-1 overflow-y-auto">
                    <PageContainer className="flex flex-col gap-4 py-4 md:py-6">
                        {/* 넓은 화면(xl)은 한 줄, 그보다 좁으면 기간을 첫 줄에 넓게 */}
                        <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-[repeat(4,minmax(0,1fr))_auto] xl:grid-cols-[minmax(19rem,2fr)_repeat(4,minmax(0,1fr))_auto]">
                            <FilterField label="기간" className="col-span-2 md:col-span-5 xl:col-span-1">
                                <div className="flex items-center gap-1.5">
                                    <DatePicker
                                        value={filters.from ?? ""}
                                        onChange={(v) => updateParams({ from: v || "" })}
                                        displayFormat="iso"
                                        className="min-w-0 flex-1"
                                    />
                                    <span className="shrink-0 text-gray-400">~</span>
                                    <DatePicker
                                        value={filters.to ?? ""}
                                        onChange={(v) => updateParams({ to: v || "" })}
                                        displayFormat="iso"
                                        className="min-w-0 flex-1"
                                    />
                                </div>
                            </FilterField>
                            <FilterField label="이동 유형">
                                <Select
                                    options={KIND_OPTIONS}
                                    value={filters.kind ?? ""}
                                    onChange={(v) => updateParams({ kind: v || null })}
                                    fullWidth
                                />
                            </FilterField>
                            <FilterField label="출발지">
                                <Select
                                    options={SITE_OPTIONS}
                                    value={filters.fromSite ?? ""}
                                    onChange={(v) => updateParams({ fs: v || null })}
                                    fullWidth
                                />
                            </FilterField>
                            <FilterField label="도착지">
                                <Select
                                    options={SITE_OPTIONS}
                                    value={filters.toSite ?? ""}
                                    onChange={(v) => updateParams({ ts: v || null })}
                                    fullWidth
                                />
                            </FilterField>
                            <FilterField label="상태">
                                <Select
                                    options={STATUS_OPTIONS}
                                    value={filters.status ?? ""}
                                    onChange={(v) => updateParams({ status: v || null })}
                                    fullWidth
                                />
                            </FilterField>
                            <button
                                type="button"
                                onClick={reset}
                                className="col-span-2 inline-flex h-10 items-center justify-center gap-1 justify-self-end rounded-lg border border-gray-200 px-3 text-sm font-medium text-gray-600 hover:bg-gray-50 md:col-span-1"
                            >
                                <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                                초기화
                            </button>
                        </div>

                        <Input
                            value={searchText}
                            onChange={setSearchText}
                            placeholder="전표번호, 품목명, 규격 검색"
                            icon={<Search className="h-4 w-4" strokeWidth={2} />}
                            iconPosition="left"
                            className="w-full"
                        />

                        {state === "forbidden" ? (
                            <Notice>이동 이력을 볼 권한이 없습니다.</Notice>
                        ) : state === "error" ? (
                            <Notice>
                                <p>{error}</p>
                                <button
                                    type="button"
                                    onClick={() => setReloadKey((k) => k + 1)}
                                    className="mt-3 text-sm font-medium text-gray-900 underline"
                                >
                                    다시 불러오기
                                </button>
                            </Notice>
                        ) : state === "loading" && rows.length === 0 ? (
                            <Notice>불러오는 중...</Notice>
                        ) : (
                            <div
                                className={`flex flex-col gap-3 transition-opacity ${
                                    state === "loading" ? "opacity-60" : ""
                                }`}
                            >
                                <p className="text-xs text-gray-400">
                                    {total}건 · 최근 이동 순
                                </p>
                                {isMobile ? (
                                    <MobileList rows={rows} onOpen={openDetail} />
                                ) : (
                                    <Table<TransferListRow>
                                        className="text-[14px] [&_th]:whitespace-nowrap [&_th]:!px-2.5 [&_td]:!px-2.5"
                                        rowKey="transferId"
                                        data={rows}
                                        emptyText="조건에 맞는 이동 전표가 없습니다."
                                        onRowClick={openDetail}
                                        columns={[
                                            {
                                                key: "transferNo",
                                                cellClassName: "whitespace-nowrap",
                                                label: "전표번호",
                                                render: (_, row) => (
                                                    <span className="font-semibold text-slate-800">
                                                        {row.transferNo}
                                                    </span>
                                                ),
                                            },
                                            {
                                                key: "movedAt",
                                                cellClassName: "whitespace-nowrap",
                                                label: "이동 일시",
                                                render: (_, row) => formatMovedAtShort(row.movedAt),
                                            },
                                            {
                                                key: "kind",
                                                cellClassName: "whitespace-nowrap",
                                                label: "구분",
                                                render: (_, row) => <TransferKindChip kind={row.kind} />,
                                            },
                                            { key: "fromLabel", label: "출발지", width: "18%", cellClassName: "break-keep" },
                                            { key: "toLabel", label: "도착지", width: "18%", cellClassName: "break-keep" },
                                            {
                                                key: "lineCount",
                                                cellClassName: "whitespace-nowrap",
                                                label: "이동 품목",
                                                render: (_, row) =>
                                                    formatUnitTotals(row.lineCount, row.unitTotals),
                                            },
                                            { key: "createdByName", label: "처리자", cellClassName: "whitespace-nowrap" },
                                            {
                                                key: "reversed",
                                                cellClassName: "whitespace-nowrap",
                                                label: "상태",
                                                render: (_, row) => (
                                                    <TransferStatusChip reversed={row.reversed} />
                                                ),
                                            },
                                            {
                                                key: "open",
                                                label: "",
                                                width: "40px",
                                                render: () => (
                                                    <ChevronRight className="h-4 w-4 text-gray-400" />
                                                ),
                                            },
                                        ]}
                                    />
                                )}
                                {totalPages > 1 ? (
                                    <Pagination
                                        currentPage={Math.min(page, totalPages)}
                                        totalPages={totalPages}
                                        onPageChange={(p) => updateParams({ page: String(p) }, true)}
                                    />
                                ) : null}
                            </div>
                        )}
                    </PageContainer>
                </div>
            </div>
        </div>
    );
}

function FilterField({
    label,
    className = "",
    children,
}: {
    label: string;
    className?: string;
    children: ReactNode;
}) {
    return (
        <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
            <span className="text-sm font-semibold text-gray-900">{label}</span>
            {children}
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

function MobileList({
    rows,
    onOpen,
}: {
    rows: TransferListRow[];
    onOpen: (row: TransferListRow) => void;
}) {
    if (rows.length === 0) return <Notice>조건에 맞는 이동 전표가 없습니다.</Notice>;
    return (
        <ul className="flex flex-col gap-2">
            {rows.map((row) => (
                <li key={row.transferId}>
                    <button
                        type="button"
                        onClick={() => onOpen(row)}
                        className="flex w-full flex-col gap-1.5 rounded-2xl border border-gray-200 px-4 py-3 text-left active:bg-gray-50"
                    >
                        <span className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-800">
                                {row.transferNo}
                            </span>
                            <span className="ml-auto flex items-center gap-1">
                                <TransferKindChip kind={row.kind} />
                                <TransferStatusChip reversed={row.reversed} />
                            </span>
                        </span>
                        <span className="text-sm text-gray-900">
                            {row.fromLabel} → {row.toLabel}
                        </span>
                        <span className="text-xs text-gray-500">
                            {formatMovedAtShort(row.movedAt)} · {row.createdByName} ·{" "}
                            {formatUnitTotals(row.lineCount, row.unitTotals)}
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}
