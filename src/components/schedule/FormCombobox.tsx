import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type FormComboboxOption = {
    key: string;
    name: string;
    /** 이름 오른쪽에 흐리게 보이는 글자 (전화번호) */
    detail?: string;
};

type FormComboboxProps = {
    label: string;
    value: string;
    onChange: (name: string) => void;
    options: FormComboboxOption[];
    placeholder?: string;
    error?: string;
    maxLength?: number;
    /** 이름표 오른쪽에 두는 버튼 */
    action?: ReactNode;
};

/** 직접 적거나 목록에서 고르는 이름 칸 */
export default function FormCombobox({
    label,
    value,
    onChange,
    options,
    placeholder = "이름 입력",
    error,
    maxLength = 20,
    action,
}: FormComboboxProps) {
    const id = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    /** 목록을 연 뒤 글자를 고쳤을 때만 목록을 좁힌다 (처음에는 모두 보여 준다) */
    const [typed, setTyped] = useState(false);
    const [highlighted, setHighlighted] = useState(-1);

    const query = value.trim();
    const shown = typed ? options.filter(({ name }) => name.includes(query)) : options;
    const listOpen = open && shown.length > 0;

    useEffect(() => {
        if (!open) return;
        const closeOutside = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener("pointerdown", closeOutside);
        return () => document.removeEventListener("pointerdown", closeOutside);
    }, [open]);

    const openList = () => {
        setTyped(false);
        setHighlighted(-1);
        setOpen(true);
    };

    const pick = (name: string) => {
        onChange(name);
        setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        // 한글 조합 중의 Enter · 방향키는 글자 입력에 쓰인다
        if (event.nativeEvent.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!listOpen) {
                openList();
                return;
            }
            const step = event.key === "ArrowDown" ? 1 : -1;
            setHighlighted((prev) => (prev + step + shown.length) % shown.length);
        } else if (event.key === "Enter" && listOpen && shown[highlighted]) {
            event.preventDefault();
            pick(shown[highlighted].name);
        } else if (event.key === "Escape" || event.key === "Tab") {
            setOpen(false);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <label htmlFor={id} className="text-sm font-medium text-gray-700">
                    {label}
                </label>
                {action}
            </div>
            <div ref={rootRef} className="relative">
                <input
                    id={id}
                    type="text"
                    role="combobox"
                    aria-expanded={listOpen}
                    aria-controls={`${id}-list`}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={maxLength}
                    value={value}
                    placeholder={placeholder}
                    onChange={(event) => {
                        onChange(event.target.value);
                        setTyped(true);
                        setHighlighted(-1);
                        setOpen(true);
                    }}
                    onClick={openList}
                    onKeyDown={handleKeyDown}
                    className={`h-12 w-full rounded-xl border bg-white px-4 text-base text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                        error ? "border-red-300" : "border-gray-200"
                    }`}
                />
                {listOpen ? (
                    <ul
                        id={`${id}-list`}
                        role="listbox"
                        className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-lg"
                    >
                        {shown.map((option, index) => (
                            <li
                                key={option.key}
                                role="option"
                                aria-selected={option.name === query}
                                className={`flex items-center hover:bg-gray-100 ${
                                    index === highlighted ? "bg-gray-100" : ""
                                }`}
                            >
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => pick(option.name)}
                                    className={`min-w-0 flex-1 px-4 py-2.5 text-left text-base ${
                                        option.name === query
                                            ? "font-semibold text-gray-900"
                                            : "text-gray-700"
                                    }`}
                                >
                                    {option.name}
                                    {option.detail ? (
                                        <span className="ml-2 text-sm font-normal text-gray-500">
                                            {option.detail}
                                        </span>
                                    ) : null}
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </div>
            {error ? <p className="text-sm text-red-500">{error}</p> : null}
        </div>
    );
}
