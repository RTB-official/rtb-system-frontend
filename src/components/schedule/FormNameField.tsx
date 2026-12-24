import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { FormStaff } from "../../hooks/useFormStaff";
import Button from "../common/Button";

type FormNameFieldProps = {
    /** 「책임자」 「작성자」 */
    label: string;
    value: string;
    onChange: (name: string) => void;
    /** 고를 수 있는 이름의 부서 */
    department: "공사팀" | "공무팀";
    staff: FormStaff;
};

/** 양식에 적는 사람. 직접 적거나 직원 목록에서 고른다. */
export default function FormNameField({
    label,
    value,
    onChange,
    department,
    staff,
}: FormNameFieldProps) {
    const id = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    /** 목록을 연 뒤 글자를 고쳤을 때만 목록을 좁힌다 (처음에는 모두 보여 준다) */
    const [typed, setTyped] = useState(false);
    const [highlighted, setHighlighted] = useState(-1);

    const query = value.trim();
    const names = staff.namesOf(department);
    const options = typed ? names.filter((name) => name.includes(query)) : names;
    const listOpen = open && options.length > 0;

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
            setHighlighted((prev) => (prev + step + options.length) % options.length);
        } else if (event.key === "Enter" && listOpen && options[highlighted]) {
            event.preventDefault();
            pick(options[highlighted]);
        } else if (event.key === "Escape" || event.key === "Tab") {
            setOpen(false);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <label htmlFor={id} className="text-sm font-medium text-gray-700">
                {label}
            </label>
            <div ref={rootRef} className="relative">
                <input
                    id={id}
                    type="text"
                    role="combobox"
                    aria-expanded={listOpen}
                    aria-controls={`${id}-list`}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={20}
                    value={value}
                    placeholder="이름 입력"
                    onChange={(event) => {
                        onChange(event.target.value);
                        setTyped(true);
                        setHighlighted(-1);
                        setOpen(true);
                    }}
                    onClick={openList}
                    onKeyDown={handleKeyDown}
                    className={`h-12 w-full rounded-xl border bg-white px-4 text-base text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
                        query ? "border-gray-200" : "border-red-300"
                    }`}
                />
                {listOpen ? (
                    <ul
                        id={`${id}-list`}
                        role="listbox"
                        className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-lg"
                    >
                        {options.map((name, index) => (
                            <li key={name} role="option" aria-selected={name === query}>
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => pick(name)}
                                    className={`w-full px-4 py-2.5 text-left text-base hover:bg-gray-100 ${
                                        index === highlighted ? "bg-gray-100" : ""
                                    } ${name === query ? "font-semibold text-gray-900" : "text-gray-700"}`}
                                >
                                    {name}
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </div>
            {!query ? <p className="text-sm text-red-500">{label}를 입력하세요.</p> : null}
            {staff.failed ? (
                <div className="flex items-center gap-2 text-sm text-red-500">
                    직원 명단을 불러오지 못했습니다.
                    <Button type="button" variant="outline" size="sm" onClick={() => void staff.reload()}>
                        다시 시도
                    </Button>
                </div>
            ) : null}
        </div>
    );
}
