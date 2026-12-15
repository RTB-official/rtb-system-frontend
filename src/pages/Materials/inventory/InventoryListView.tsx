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
    onSelect: (itemId: string, stockId: string | null) => void;
    highlightItemId?: string | null;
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
    highlighted,
}: {
    row: InventoryItemStockListRow;
    onSelect: (itemId: string, stockId: string | null) => void;
    highlighted?: boolean;
}) {
    const status = inventoryStatusLabel(row.status, row.site);
    return (
        <button
            type="button"
            data-inventory-item-id={row.itemId}
            onClick={() => onSelect(row.itemId, row.stockId)}
            className={`w-full text-left px-3 py-3 flex gap-3 hover:bg-gray-50 active:bg-gray-50 transition-colors ${
                highlighted ? "bg-amber-50 ring-2 ring-inset ring-amber-400" : ""
            }`}
        >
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
        </button>
    );
}

export default function InventoryListView({
    rows,
    viewMode,
    page,
    pageSize,
    onPageChange,
    onSelect,
    highlightItemId = null,
}: InventoryListViewProps) {
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const pageRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

    const columns: TableColumn<InventoryItemStockListRow>[] = [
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
                            return (
                                <button
                                    key={row.rowKey}
                                    type="button"
                                    data-inventory-item-id={row.itemId}
                                    onClick={() => onSelect(row.itemId, row.stockId)}
                                    className={`text-left rounded-2xl border bg-white p-3 md:p-4 hover:border-gray-300 hover:shadow-sm transition ${
                                        highlighted
                                            ? "border-amber-400 ring-2 ring-amber-300 bg-amber-50"
                                            : "border-gray-200"
                                    }`}
                                >
                                    <div className="flex items-start justify-between gap-2 mb-3">
                                        <Chip color="gray-500" variant="solid" size="sm">
                                            {row.categoryName || "미분류"}
                                        </Chip>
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
                                </button>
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
                            highlighted={highlightItemId === row.itemId}
                        />
                    ))
                )}
            </div>

            <div className="hidden md:block">
                <Table
                    columns={columns}
                    data={pageRows}
                    rowKey="rowKey"
                    onRowClick={(row) => onSelect(row.itemId, row.stockId)}
                    rowClassName={(row) =>
                        highlightItemId === row.itemId
                            ? "!bg-amber-50 hover:!bg-amber-50 ring-2 ring-inset ring-amber-400"
                            : ""
                    }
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
