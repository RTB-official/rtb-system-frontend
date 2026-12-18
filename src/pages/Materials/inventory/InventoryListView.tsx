import type { MouseEvent } from "react";
import Chip from "../../../components/ui/Chip";
import Table, { type TableColumn } from "../../../components/common/Table";
import Pagination from "../../../components/common/Pagination";
import {
    inventoryStatusLabel,
    type InventoryItemStockListRow,
} from "../../../lib/inventoryApi";
import InventorySignedImage from "./InventorySignedImage";

interface InventoryListViewProps {
    rows: InventoryItemStockListRow[];
    viewMode: "list" | "card";
    page: number;
    pageSize: number;
    onPageChange: (page: number) => void;
    onSelect: (itemId: string, stockId: string | null, event?: MouseEvent) => void;
    /** 있으면 본문 클릭 시 상세, 체크박스는 onSelect(이동 선택) */
    onOpenItem?: (itemId: string, stockId: string | null) => void;
    highlightItemId?: string | null;
    selectionMode?: boolean;
    selectedStockIds?: Set<string>;
}

function Thumb({ url, name }: { url: string | null; name: string }) {
    if (!url) {
        return (
            <div className="h-12 w-12 rounded-lg bg-gray-100 text-[10px] text-gray-400 flex items-center justify-center shrink-0">
                없음
            </div>
        );
    }
    return (
        <InventorySignedImage
            src={url}
            alt={name}
            className="h-12 w-12 rounded-lg object-contain bg-gray-100 shrink-0"
        />
    );
}

function MobileListRow({
    row,
    onSelect,
    onOpenItem,
    highlighted,
    selectionMode,
    selected,
}: {
    row: InventoryItemStockListRow;
    onSelect: (itemId: string, stockId: string | null, event?: MouseEvent) => void;
    onOpenItem?: (itemId: string, stockId: string | null) => void;
    highlighted?: boolean;
    selectionMode?: boolean;
    selected?: boolean;
}) {
    const status = inventoryStatusLabel(row.status, row.site);
    const disabledSelect = selectionMode && row.quantity <= 0;
    return (
        <div
            role="button"
            tabIndex={0}
            data-inventory-item-id={row.itemId}
            onClick={(e) => {
                if (onOpenItem) {
                    onOpenItem(row.itemId, row.stockId);
                    return;
                }
                if (disabledSelect) return;
                onSelect(row.itemId, row.stockId, e);
            }}
            onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                if (onOpenItem) {
                    onOpenItem(row.itemId, row.stockId);
                    return;
                }
                if (disabledSelect) return;
                onSelect(row.itemId, row.stockId);
            }}
            className={`flex w-full cursor-pointer gap-3 px-3 py-3 text-left transition-colors ${
                selected
                    ? "bg-sky-50 ring-2 ring-inset ring-sky-400"
                    : highlighted
                      ? "bg-amber-50 ring-2 ring-inset ring-amber-400"
                      : "hover:bg-gray-50 active:bg-gray-50"
            } ${disabledSelect && !onOpenItem ? "opacity-50" : ""}`}
        >
            {selectionMode ? (
                <button
                    type="button"
                    aria-label={selected ? "이동 선택 해제" : "이동 선택"}
                    aria-pressed={!!selected}
                    disabled={disabledSelect}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (disabledSelect) return;
                        onSelect(row.itemId, row.stockId, e);
                    }}
                    className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded border disabled:opacity-40 ${
                        selected
                            ? "border-sky-500 bg-sky-500 text-white"
                            : "border-gray-300 bg-white"
                    }`}
                >
                    {selected ? "✓" : null}
                </button>
            ) : null}
            <Thumb url={row.thumbUrl} name={row.name} />
            <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 font-medium text-gray-900 truncate">
                        {row.name}{" "}
                        <span className="tabular-nums">
                            {row.quantity}
                            {row.unit}
                        </span>
                    </p>
                    <Chip color={status.color} variant="solid" size="sm">
                        {status.label}
                    </Chip>
                </div>
                {row.spec ? (
                    <p className="mt-0.5 text-xs text-gray-500 truncate">{row.spec}</p>
                ) : null}
                <p className="mt-0.5 text-xs text-gray-500 truncate">
                    {row.locationLabel}
                </p>
            </div>
        </div>
    );
}

export default function InventoryListView({
    rows,
    viewMode,
    page,
    pageSize,
    onPageChange,
    onSelect,
    onOpenItem,
    highlightItemId = null,
    selectionMode = false,
    selectedStockIds,
}: InventoryListViewProps) {
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const pageRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

    const columns: TableColumn<InventoryItemStockListRow>[] = [
        ...(selectionMode && onOpenItem
            ? ([
                  {
                      key: "select",
                      label: "",
                      width: "4%",
                      render: (_, row) => {
                          const selected =
                              !!row.stockId && selectedStockIds?.has(row.stockId);
                          const disabledSelect = row.quantity <= 0;
                          return (
                              <button
                                  type="button"
                                  aria-label={selected ? "이동 선택 해제" : "이동 선택"}
                                  aria-pressed={!!selected}
                                  disabled={disabledSelect}
                                  onClick={(e) => {
                                      e.stopPropagation();
                                      if (disabledSelect) return;
                                      onSelect(row.itemId, row.stockId, e);
                                  }}
                                  className={`flex h-5 w-5 items-center justify-center rounded border text-[10px] disabled:opacity-40 ${
                                      selected
                                          ? "border-sky-500 bg-sky-500 text-white"
                                          : "border-gray-300 bg-white"
                                  }`}
                              >
                                  {selected ? "✓" : ""}
                              </button>
                          );
                      },
                  },
              ] as TableColumn<InventoryItemStockListRow>[])
            : []),
        {
            key: "thumb",
            label: "사진",
            width: "8%",
            render: (_, row) => <Thumb url={row.thumbUrl} name={row.name} />,
        },
        {
            key: "name",
            label: "자재명",
            width: "16%",
            render: (_, row) => (
                <div className="min-w-0" data-inventory-item-id={row.itemId}>
                    <p className="font-medium text-gray-900 truncate">{row.name}</p>
                    {row.spec ? (
                        <p className="text-xs text-gray-500 truncate mt-0.5">{row.spec}</p>
                    ) : null}
                </div>
            ),
        },
        {
            key: "categoryName",
            label: "카테고리",
            width: "12%",
            render: (value) => value || "—",
        },
        {
            key: "spec",
            label: "규격",
            width: "12%",
            render: (value) => value || "—",
        },
        {
            key: "quantity",
            label: "수량",
            width: "8%",
            align: "right",
        },
        {
            key: "unit",
            label: "단위",
            width: "7%",
        },
        {
            key: "locationLabel",
            label: "현재 위치",
            width: "16%",
            render: (value) => <span className="text-gray-700">{value}</span>,
        },
        {
            key: "status",
            label: "상태",
            width: "11%",
            render: (_, row) => {
                const status = inventoryStatusLabel(row.status, row.site);
                return (
                    <Chip color={status.color} variant="solid" size="md">
                        {status.label}
                    </Chip>
                );
            },
        },
        {
            key: "updatedAtLabel",
            label: "최근 수정일",
            width: "10%",
        },
    ];

    const pagination =
        rows.length > pageSize ? (
            <Pagination
                currentPage={safePage}
                totalPages={totalPages}
                onPageChange={onPageChange}
            />
        ) : null;

    if (viewMode === "card") {
        return (
            <div className="flex flex-col gap-4">
                {pageRows.length === 0 ? (
                    <div className="rounded-2xl border border-gray-200 px-4 py-12 text-center text-gray-400">
                        등록된 자재가 없습니다.
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4">
                        {pageRows.map((row) => {
                            const status = inventoryStatusLabel(row.status, row.site);
                            const highlighted = highlightItemId === row.itemId;
                            const selected =
                                selectionMode &&
                                !!row.stockId &&
                                selectedStockIds?.has(row.stockId);
                            const disabledSelect = selectionMode && row.quantity <= 0;
                            return (
                                <div
                                    key={row.rowKey}
                                    role="button"
                                    tabIndex={0}
                                    data-inventory-item-id={row.itemId}
                                    onClick={(e) => {
                                        if (onOpenItem) {
                                            onOpenItem(row.itemId, row.stockId);
                                            return;
                                        }
                                        if (disabledSelect) return;
                                        onSelect(row.itemId, row.stockId, e);
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key !== "Enter" && e.key !== " ") return;
                                        e.preventDefault();
                                        if (onOpenItem) {
                                            onOpenItem(row.itemId, row.stockId);
                                            return;
                                        }
                                        if (disabledSelect) return;
                                        onSelect(row.itemId, row.stockId);
                                    }}
                                    className={`cursor-pointer rounded-2xl border p-3 text-left transition md:p-4 ${
                                        selected
                                            ? "border-sky-500 bg-sky-50 ring-2 ring-sky-300"
                                            : highlighted
                                              ? "border-amber-400 ring-2 ring-amber-300 bg-amber-50"
                                              : "border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm"
                                    } ${disabledSelect && !onOpenItem ? "opacity-50" : ""}`}
                                >
                                    <div className="flex items-start justify-between gap-2 mb-3">
                                        <div className="flex items-center gap-2">
                                            {selectionMode ? (
                                                <button
                                                    type="button"
                                                    aria-label={selected ? "이동 선택 해제" : "이동 선택"}
                                                    aria-pressed={!!selected}
                                                    disabled={disabledSelect}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (disabledSelect) return;
                                                        onSelect(row.itemId, row.stockId, e);
                                                    }}
                                                    className={`flex h-5 w-5 items-center justify-center rounded border text-[10px] disabled:opacity-40 ${
                                                        selected
                                                            ? "border-sky-500 bg-sky-500 text-white"
                                                            : "border-gray-300"
                                                    }`}
                                                >
                                                    {selected ? "✓" : ""}
                                                </button>
                                            ) : null}
                                        <Chip color="gray-500" variant="solid" size="sm">
                                            {row.categoryName || "미분류"}
                                        </Chip>
                                        </div>
                                        <Chip color={status.color} variant="solid" size="sm">
                                            {status.label}
                                        </Chip>
                                    </div>
                                    <div className="aspect-[4/3] rounded-xl bg-gray-50 overflow-hidden mb-3">
                                        {row.thumbUrl ? (
                                            <InventorySignedImage
                                                src={row.thumbUrl}
                                                alt={row.name}
                                                className="h-full w-full object-contain"
                                            />
                                        ) : (
                                            <div className="h-full w-full flex items-center justify-center text-sm text-gray-400">
                                                사진 없음
                                            </div>
                                        )}
                                    </div>
                                    <p className="font-semibold text-gray-900 truncate">
                                        {row.name}
                                    </p>
                                    <p className="text-xs text-gray-500 mt-1 truncate">
                                        {row.spec || "규격 없음"}
                                    </p>
                                    <div className="mt-3 flex items-center justify-between text-sm">
                                        <span className="text-gray-700">
                                            수량 {row.quantity} {row.unit}
                                        </span>
                                    </div>
                                    <p className="mt-1 text-xs text-gray-500 truncate">
                                        {row.locationLabel}
                                    </p>
                                </div>
                            );
                        })}
                    </div>
                )}
                {pagination}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="md:hidden rounded-2xl border border-gray-200 bg-white overflow-hidden divide-y divide-gray-100">
                {pageRows.length === 0 ? (
                    <div className="px-4 py-12 text-center text-gray-400">
                        등록된 자재가 없습니다.
                    </div>
                ) : (
                    pageRows.map((row) => (
                        <MobileListRow
                            key={row.rowKey}
                            row={row}
                            onSelect={onSelect}
                            onOpenItem={onOpenItem}
                            highlighted={highlightItemId === row.itemId}
                            selectionMode={selectionMode}
                            selected={
                                !!row.stockId && selectedStockIds?.has(row.stockId)
                            }
                        />
                    ))
                )}
            </div>

            <div className="hidden md:block">
                <Table
                    columns={columns}
                    data={pageRows}
                    rowKey="rowKey"
                    onRowClick={(row) =>
                        onOpenItem
                            ? onOpenItem(row.itemId, row.stockId)
                            : onSelect(row.itemId, row.stockId)
                    }
                    rowClassName={(row) => {
                        const selected =
                            selectionMode &&
                            !!row.stockId &&
                            selectedStockIds?.has(row.stockId);
                        if (selected) {
                            return "!bg-sky-50 hover:!bg-sky-50 ring-2 ring-inset ring-sky-400";
                        }
                        return highlightItemId === row.itemId
                            ? "!bg-amber-50 hover:!bg-amber-50 ring-2 ring-inset ring-amber-400"
                            : "";
                    }}
                    emptyText="등록된 자재가 없습니다."
                    pagination={
                        rows.length > pageSize
                            ? {
                                  currentPage: safePage,
                                  totalPages,
                                  onPageChange,
                              }
                            : undefined
                    }
                />
            </div>

            {pageRows.length > 0 ? <div className="md:hidden">{pagination}</div> : null}
        </div>
    );
}
