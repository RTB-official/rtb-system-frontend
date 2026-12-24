import { useRef, useState } from "react";
import { createImageSignature, type FormSignature } from "../../lib/formSignature";
import Button from "../common/Button";
import { IconImage } from "../icons/Icons";
import { useToast } from "../ui/ToastProvider";

type FormSignatureImageButtonProps = {
    disabled?: boolean;
    onLoad: (signature: FormSignature) => void;
};

/** 서명 이미지 파일을 골라 넣는다. 흰 바탕과 여백은 지운다. */
export default function FormSignatureImageButton({
    disabled = false,
    onLoad,
}: FormSignatureImageButtonProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [loading, setLoading] = useState(false);
    const { showError } = useToast();

    const handleFile = async (file: File | undefined) => {
        if (!file) return;
        setLoading(true);
        try {
            onLoad(await createImageSignature(file));
        } catch (err) {
            console.error("서명 이미지 열기 실패:", err);
            showError("서명 이미지를 열 수 없습니다. PNG나 JPG 파일을 선택하세요.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <>
            <input
                ref={inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    // 같은 파일을 다시 골라도 불러오도록 비운다
                    event.target.value = "";
                    void handleFile(file);
                }}
            />
            <Button
                type="button"
                variant="outline"
                icon={<IconImage className="h-4 w-4" />}
                loading={loading}
                disabled={disabled || loading}
                onClick={() => inputRef.current?.click()}
            >
                이미지 불러오기
            </Button>
        </>
    );
}
