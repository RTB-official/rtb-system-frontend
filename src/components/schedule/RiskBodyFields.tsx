import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createRiskItem, type RiskItem } from "../../lib/riskBody";
import { IconPlus, IconTrash } from "../icons/Icons";
import SortableList from "./SortableList";

const FIELD_CLASS =
    "min-w-0 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20";

/** 새로 더한 칸에 커서를 둔다 */
function useFocusOnAdd<T extends HTMLElement>(focused: boolean, onFocused?: () => void) {
    const ref = useRef<T>(null);
    useEffect(() => {
        if (!focused) return;
        ref.current?.focus();
        onFocused?.();
    }, [focused, onFocused]);
    return ref;
}

type GrowingTextareaProps = {
    value: string;
    label: string;
    placeholder?: string;
    /** Enter 를 눌렀을 때. 없으면 줄을 바꾼다 */
    onEnter?: () => void;
    focused?: boolean;
    onFocused?: () => void;
    onChange: (value: string) => void;
    className?: string;
};

/** 내용만큼 높이가 늘어나는 입력 칸 */
export function GrowingTextarea({
    value,
    label,
    placeholder,
    onEnter,
    focused = false,
    onFocused,
    onChange,
    className = "",
}: GrowingTextareaProps) {
    const ref = useFocusOnAdd<HTMLTextAreaElement>(focused, onFocused);
    const [width, setWidth] = useState(0);

    // 감춰 둔 동안에는 높이를 잴 수 없어, 보이거나 너비가 바뀔 때 다시 잰다
    useEffect(() => {
        const element = ref.current;
        if (!element) return;
        const observer = new ResizeObserver(() => setWidth(element.offsetWidth));
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element || width === 0) return;
        element.style.height = "auto";
        element.style.height = `${element.scrollHeight + 2}px`;
    }, [ref, value, width]);

    const handleKeyDown = (event: KeyboardEvent) => {
        // 한글을 조합하는 중의 Enter 는 글자를 확정하는 것이다
        if (!onEnter || event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onEnter();
    };

    return (
        <textarea
            ref={ref}
            rows={1}
            value={value}
            aria-label={label}
            placeholder={placeholder}
            spellCheck={false}
            onKeyDown={handleKeyDown}
            onChange={(event) => onChange(event.target.value)}
            className={`${FIELD_CLASS} w-full resize-none overflow-hidden py-[7px] leading-5 ${className}`}
        />
    );
}

/** 빈도 · 강도 · 평점 */
export function RiskNumberField({
    label,
    value,
    onChange,
}: {
    label: string;
    value: string;
    onChange: (value: string) => void;
}) {
    return (
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
            {label}
            <input
                inputMode="numeric"
                value={value}
                onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 2))}
                className={`${FIELD_CLASS} h-9 w-11 !px-1 text-center`}
            />
        </label>
    );
}

export function RiskDeleteButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            aria-label={`${label} 삭제`}
            title="삭제"
            onClick={onClick}
            className="flex h-9 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-gray-400 outline-none hover:bg-red-50 hover:text-red-600 focus-visible:ring-2 focus-visible:ring-blue-500"
        >
            <IconTrash className="h-4 w-4" />
        </button>
    );
}

export function RiskAddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="flex h-9 w-max cursor-pointer items-center gap-1 rounded-lg px-2 text-sm font-medium text-blue-600 outline-none hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500"
        >
            <IconPlus className="h-4 w-4" />
            {children}
        </button>
    );
}

type RiskItemListProps = {
    label: string;
    items: RiskItem[];
    addLabel: string;
    /** 줄 앞에 붙는 번호 */
    numberOf?: (item: RiskItem, index: number) => string;
    onChange: (items: RiskItem[]) => void;
};

/** 한 줄에 하나씩 적는 목록. Enter 를 누르면 다음 줄이 생긴다 */
export function RiskItemList({ label, items, addLabel, numberOf, onChange }: RiskItemListProps) {
    const [focusedId, setFocusedId] = useState<string | null>(null);

    const addAt = (index: number) => {
        const item = createRiskItem();
        setFocusedId(item.id);
        onChange([...items.slice(0, index), item, ...items.slice(index)]);
    };

    return (
        <div className="flex flex-col gap-1.5">
            <SortableList
                items={items}
                label={label}
                onReorder={onChange}
                className="flex flex-col gap-1.5"
            >
                {(item, index, handle) => (
                    <div className="flex items-start gap-1">
                        {handle}
                        {numberOf ? (
                            <span className="min-w-9 shrink-0 pt-2 text-sm tabular-nums text-gray-500">
                                {numberOf(item, index)}
                            </span>
                        ) : null}
                        <GrowingTextarea
                            label={`${label} ${index + 1}`}
                            value={item.text}
                            focused={item.id === focusedId}
                            onFocused={() => setFocusedId(null)}
                            onEnter={() => addAt(index + 1)}
                            onChange={(text) =>
                                onChange(
                                    items.map((other) => (other.id === item.id ? { ...other, text } : other))
                                )
                            }
                        />
                        <RiskDeleteButton
                            label={`${label} ${index + 1}`}
                            onClick={() => onChange(items.filter((other) => other.id !== item.id))}
                        />
                    </div>
                )}
            </SortableList>
            <RiskAddButton onClick={() => addAt(items.length)}>{addLabel}</RiskAddButton>
        </div>
    );
}
