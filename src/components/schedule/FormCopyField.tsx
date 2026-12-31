import { useEffect, useId, useRef, useState } from "react";
import Button from "../common/Button";
import Input from "../common/Input";
import { IconCopy } from "../icons/Icons";
import { useToast } from "../ui/ToastProvider";
import FormCombobox from "./FormCombobox";

type FormCopyFieldProps = {
    label: string;
    /** 같은 이름의 칸이 여럿일 때 구분하는 말 (「출입자 1」) */
    group?: string;
    value: string;
    onChange: (value: string) => void;
    /** 있으면 목록에서도 고를 수 있다 */
    names?: string[];
    inputMode?: "tel" | "numeric";
    /** 여러 줄을 적는 칸 */
    multiline?: boolean;
};

/** 다른 사이트에 붙여넣을 값 한 칸. 오른쪽 버튼으로 복사한다 */
export default function FormCopyField({
    label,
    group,
    value,
    onChange,
    names,
    inputMode,
    multiline = false,
}: FormCopyFieldProps) {
    const textareaId = useId();
    const fullLabel = group ? `${group} ${label}` : label;
    const { showError } = useToast();
    /** 방금 복사한 값. 칸의 값이 바뀌면 「복사됨」을 거둔다 */
    const [copied, setCopied] = useState<string | null>(null);
    const timerRef = useRef<number | undefined>(undefined);
    const isCopied = copied !== null && copied === value;

    useEffect(() => () => window.clearTimeout(timerRef.current), []);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(value);
        } catch (error) {
            console.error("복사 실패:", error);
            showError("복사하지 못했습니다.");
            return;
        }
        setCopied(value);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(null), 1500);
    };

    return (
        <div className="flex min-w-0 items-end gap-2">
            <div className="min-w-0 flex-1">
                {names ? (
                    <FormCombobox
                        label={label}
                        value={value}
                        onChange={onChange}
                        options={names.map((name) => ({ key: name, name }))}
                    />
                ) : multiline ? (
                    <div className="flex flex-col gap-2">
                        <label htmlFor={textareaId} className="text-sm font-medium text-gray-700">
                            {label}
                        </label>
                        <textarea
                            id={textareaId}
                            aria-label={fullLabel}
                            rows={3}
                            value={value}
                            spellCheck={false}
                            onChange={(event) => onChange(event.target.value)}
                            className="w-full resize-y rounded-xl border border-gray-200 bg-white px-4 py-3 text-base text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                        />
                    </div>
                ) : (
                    <Input
                        label={label}
                        aria-label={fullLabel}
                        inputMode={inputMode}
                        value={value}
                        onChange={onChange}
                    />
                )}
            </div>
            <Button
                type="button"
                variant={isCopied ? "secondary" : "outline"}
                size="lg"
                className="w-[104px] shrink-0"
                icon={<IconCopy className="h-4 w-4" />}
                disabled={!value.trim()}
                aria-label={`${fullLabel} 복사`}
                onClick={handleCopy}
            >
                <span aria-live="polite">{isCopied ? "복사됨" : "복사"}</span>
            </Button>
        </div>
    );
}
