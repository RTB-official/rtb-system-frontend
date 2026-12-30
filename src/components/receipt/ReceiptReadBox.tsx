// 지출 한 건의 입력 칸에 붙이는 「영수증 읽기」. 첨부한 사진을 읽어 날짜 · 금액 · 종류를 채운다. 읽은 값은 고쳐 쓰는 기본값이다.
import { useEffect, useRef, useState } from "react";
import ReceiptReadControls from "./ReceiptReadControls";
import type { ReceiptOcrItem } from "../../lib/receiptOcrApi";
import type { ReadableReceipt } from "../../hooks/useReceiptReads";
import { parseCurrency } from "../../store/workReportStore";
import { getReadErrorMessage, getReadMessage, sumReceipts, type ReceiptReadMessage } from "../../utils/receiptRead";

export type ReceiptReadValues = { date: string; amount: string; currency: string; kind: string };

type ReceiptReadBoxProps = {
    receipts: (ReadableReceipt & { file: File })[];
    values: ReceiptReadValues;
    /** 사람이 넣지 않아도 들어 있던 날짜 (윗줄에서 이어받은 날짜 등). 읽은 날짜로 바꿔도 된다 */
    defaultDate: string;
    /** 고를 수 있는 종류. 읽은 종류가 여기 있을 때만 채운다 */
    kinds: string[];
    startRead: (receipt: ReadableReceipt) => Promise<ReceiptOcrItem[]> | null;
    onFill: (patch: Partial<ReceiptReadValues>) => void;
};

const NOT_READ: ReceiptOcrItem = { date: null, amount: null, currency: null, kind: null };
const isPhoto = (file: File) => file.type.startsWith("image/");

/** 다른 사진에 날짜 · 금액이 같은 것이 있으면 한 번 낸 돈의 전표와 영수증일 수 있다 */
function hasSamePaymentInOtherPhoto(photos: ReceiptOcrItem[][]) {
    return photos.some((items, i) =>
        items.some((item) =>
            photos.slice(i + 1).some((others) =>
                others.some((other) => other.amount === item.amount && other.date === item.date)
            )
        )
    );
}

export default function ReceiptReadBox({
    receipts,
    values,
    defaultDate,
    kinds,
    startRead,
    onFill,
}: ReceiptReadBoxProps) {
    const [isReading, setIsReading] = useState(false);
    const [message, setMessage] = useState<ReceiptReadMessage | null>(null);
    const [items, setItems] = useState<ReceiptOcrItem[]>([]);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const runRef = useRef(0);
    const filledRef = useRef<Partial<ReceiptReadValues>>({});
    const latestRef = useRef({ values, defaultDate, kinds, onFill });
    latestRef.current = { values, defaultDate, kinds, onFill };

    const photos = receipts.filter((receipt) => isPhoto(receipt.file));
    const hasPdf = photos.length < receipts.length;
    const total = sumReceipts(items);

    // 비어 있거나 앞서 읽어서 채운 칸만 바꾼다. 사람이 넣은 값은 덮어쓰지 않는다
    const canFill = (key: "date" | "amount" | "kind") => {
        const { values: now, defaultDate: base } = latestRef.current;
        const filled = filledRef.current[key];
        if (now[key] === "" || (key === "date" && now.date === base)) return true;
        if (!filled) return false;
        return key === "amount" ? parseCurrency(now.amount) === parseCurrency(filled) : now[key] === filled;
    };

    const fill = (item: ReceiptOcrItem, isChoice: boolean) => {
        const { defaultDate: base, kinds: names, onFill: apply } = latestRef.current;
        const previous = filledRef.current;
        const patch: Partial<ReceiptReadValues> = {};
        const canDate = canFill("date");
        const canAmount = canFill("amount");

        if (canDate) patch.date = item.date ?? base;
        if (canAmount) {
            patch.amount = item.amount === null ? "" : String(item.amount);
            if (item.amount !== null && item.currency) patch.currency = item.currency;
            else if (previous.currency) patch.currency = "원";
        }
        if (canFill("kind")) {
            const kind = item.kind && names.includes(item.kind) ? item.kind : "";
            if (kind || previous.kind) patch.kind = kind;
        }
        filledRef.current = {
            date: canDate && item.date ? item.date : "",
            amount: patch.amount ?? "",
            currency: item.amount !== null && canAmount ? (item.currency ?? "") : "",
            kind: patch.kind ?? "",
        };
        apply(patch);

        const missing = {
            date: canDate && !item.date,
            amount: canAmount && item.amount === null,
            currency: canAmount && item.amount !== null && !item.currency,
        };
        if (hasPdf && !missing.amount) {
            setMessage({ text: "PDF는 읽지 못합니다. 금액을 확인해주세요.", isError: true });
        } else if (isChoice && !missing.date && !missing.amount && !missing.currency) {
            setMessage({ text: "금액이 여러 개입니다. 맞는 금액을 골라주세요.", isError: false });
        } else {
            setMessage(getReadMessage(missing));
        }
    };

    // 사진이 바뀌면 앞 사진에서 읽은 값이 남지 않게 비운다
    const receiptKey = receipts.map((receipt) => receipt.id).join("|");
    useEffect(() => {
        return () => {
            runRef.current += 1;
            setIsReading(false);
            setMessage(null);
            setItems([]);

            const { values: now, defaultDate: base, onFill: apply } = latestRef.current;
            const filled = filledRef.current;
            const patch: Partial<ReceiptReadValues> = {};
            if (filled.date && now.date === filled.date && now.date !== base) patch.date = base;
            if (filled.amount && parseCurrency(now.amount) === parseCurrency(filled.amount)) {
                patch.amount = "";
                if (filled.currency && now.currency === filled.currency) patch.currency = "원";
            }
            if (filled.kind && now.kind === filled.kind) patch.kind = "";
            filledRef.current = {};
            if (Object.keys(patch).length > 0) apply(patch);
        };
    }, [receiptKey]);

    if (photos.length === 0) return null;

    const handleRead = async () => {
        if (isReading) return;
        const run = ++runRef.current;
        setIsReading(true);
        setMessage(null);
        setItems([]);
        try {
            const results = await Promise.all(photos.map((photo) => startRead(photo) ?? []));
            if (runRef.current !== run) return;

            const found = results.flat();
            const sum = sumReceipts(found);
            // 지출 한 건에 붙인 영수증이라 합계를 먼저 넣는다. 같은 결제로 보이는 것이 있으면 하나만 넣고 고르게 한다
            const useSum = sum !== null && !hasSamePaymentInOtherPhoto(results);
            setItems(found);
            setSelectedIndex(useSum ? found.length : 0);
            fill((useSum ? sum : found[0]) ?? NOT_READ, found.length > 1);
        } catch (err) {
            if (runRef.current !== run) return;
            console.error("영수증 읽기 실패:", err);
            setMessage(getReadErrorMessage(err));
        } finally {
            if (runRef.current === run) setIsReading(false);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <ReceiptReadControls
                isReading={isReading}
                onRead={handleRead}
                items={items}
                total={total}
                selectedIndex={selectedIndex}
                onSelect={(item, index) => {
                    setSelectedIndex(index);
                    fill(item, true);
                }}
                message={message}
            />
        </div>
    );
}
