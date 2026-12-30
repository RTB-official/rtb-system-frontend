// 「영수증 읽기」 버튼 + 금액이 여러 개일 때 고르는 버튼 + 결과 안내
import Button from "../common/Button";
import type { ReceiptOcrItem } from "../../lib/receiptOcrApi";
import type { ReceiptReadMessage } from "../../utils/receiptRead";

type ReceiptReadControlsProps = {
    isReading: boolean;
    disabled?: boolean;
    onRead: () => void;
    items: ReceiptOcrItem[];
    /** 합칠 수 있을 때만. 고르는 버튼의 마지막에 「합계」로 놓는다 */
    total: ReceiptOcrItem | null;
    selectedIndex: number;
    onSelect: (item: ReceiptOcrItem, index: number) => void;
    message: ReceiptReadMessage | null;
};

export default function ReceiptReadControls({
    isReading,
    disabled = false,
    onRead,
    items,
    total,
    selectedIndex,
    onSelect,
    message,
}: ReceiptReadControlsProps) {
    return (
        <>
            <Button
                type="button"
                size="md"
                variant="secondary"
                onClick={onRead}
                loading={isReading}
                disabled={isReading || disabled}
                fullWidth
            >
                {isReading ? "읽는 중" : "영수증 읽기"}
            </Button>
            {items.length > 1 && (
                <div className="flex flex-wrap gap-2">
                    {(total ? [...items, total] : items).map((item, i) => {
                        const label =
                            item.amount === null
                                ? "금액 못 읽음"
                                : `${item.amount.toLocaleString()}${item.currency ?? ""}`;
                        return (
                            <Button
                                key={i}
                                type="button"
                                size="sm"
                                variant={selectedIndex === i ? "primary" : "outline"}
                                onClick={() => onSelect(item, i)}
                            >
                                {i === items.length ? `합계 ${label}` : label}
                            </Button>
                        );
                    })}
                </div>
            )}
            {message && (
                <p role="status" className={`text-[13px] ${message.isError ? "text-red-500" : "text-gray-500"}`}>
                    {message.text}
                </p>
            )}
        </>
    );
}
