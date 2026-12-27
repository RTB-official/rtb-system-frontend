import { useState } from "react";
import { downloadBlob } from "../../lib/formPdf";
import Button from "../common/Button";
import { IconDownload } from "../icons/Icons";
import { useToast } from "../ui/ToastProvider";

type FormDownloadButtonProps = {
    title: string;
    label: string;
    fileName: string;
    build: () => Promise<Blob>;
    disabled: boolean;
    variant?: "primary" | "outline";
};

export default function FormDownloadButton({
    title,
    label,
    fileName,
    build,
    disabled,
    variant = "primary",
}: FormDownloadButtonProps) {
    const { showSuccess, showError } = useToast();
    const [downloading, setDownloading] = useState(false);
    const blocked = disabled || downloading;

    const handleDownload = async () => {
        if (blocked) return;
        setDownloading(true);
        try {
            downloadBlob(await build(), fileName);
            showSuccess(`${title}를 내려받았습니다.`);
        } catch (err) {
            console.error(err);
            showError(err instanceof Error ? err.message : "파일을 만들지 못했습니다.");
        } finally {
            setDownloading(false);
        }
    };

    return (
        <Button
            type="button"
            variant={variant}
            size="lg"
            fullWidth
            icon={<IconDownload className="h-5 w-5" />}
            loading={downloading}
            disabled={blocked}
            onClick={() => void handleDownload()}
        >
            {label}
        </Button>
    );
}
