import type { InventoryStats } from "../../../lib/inventoryApi";

interface InventoryStatsCardsProps {
    stats: InventoryStats;
    loading?: boolean;
}

const ITEMS = [
    { key: "total", label: "전체", getValue: (s: InventoryStats) => s.totalItems },
    {
        key: "low",
        label: "재고부족",
        getValue: (s: InventoryStats) => s.lowStockItems,
        emphasize: (v: number) => v > 0,
    },
    { key: "unlocated", label: "위치미정", getValue: (s: InventoryStats) => s.unlocatedItems },
    {
        key: "uncategorized",
        label: "미분류",
        getValue: (s: InventoryStats) => s.uncategorizedItems,
        emphasize: (v: number) => v > 0,
    },
] as const;

export default function InventoryStatsCards({ stats, loading }: InventoryStatsCardsProps) {
    if (loading) {
        return (
            <div className="h-14 md:h-[72px] rounded-xl border border-gray-200 bg-gray-50 animate-pulse" />
        );
    }

    return (
        <div className="grid grid-cols-4 overflow-hidden rounded-xl border border-gray-200 bg-white divide-x divide-gray-100">
            {ITEMS.map((item) => {
                const value = item.getValue(stats);
                const emphasize = "emphasize" in item && item.emphasize(value);
                return (
                    <div
                        key={item.key}
                        className="min-w-0 flex flex-col items-center justify-center gap-0.5 px-1.5 py-2.5 md:gap-1 md:px-4 md:py-4"
                    >
                        <p className="text-[10px] md:text-xs text-gray-500 truncate max-w-full">
                            {item.label}
                        </p>
                        <p
                            className={`text-base md:text-2xl font-semibold tracking-tight tabular-nums ${
                                emphasize ? "text-amber-600" : "text-gray-900"
                            }`}
                        >
                            {value}
                        </p>
                    </div>
                );
            })}
        </div>
    );
}
