import { useRef, useState } from "react";
import Button from "../../../components/common/Button";
import {
    nameCapturedImage,
    RECEIPT_DRAG_OVER_CLASS,
    ReceiptDropHint,
    useReceiptDropTarget,
    useReceiptPasteAndDropGuard,
} from "../../../components/receipt/receiptInput";
import { useToast } from "../../../components/ui/ToastProvider";

function isImageFile(file: File) {
    return file.type.startsWith("image/");
}

function pickFirstImage(files: File[]): File | null {
    const images = files.filter(isImageFile);
    return images[0] ?? null;
}

interface CategoryAppearanceImageBoxProps {
    imageUrl: string | null;
    /** 사진은 있는데 보기 주소를 받는 중 — 「등록된 사진이 없습니다」를 띄우지 않는다 */
    imageLoading?: boolean;
    alt: string;
    /** 관리 권한 — false면 보기만 */
    canEdit?: boolean;
    disabled?: boolean;
    /** 박스 비율 클래스 */
    boxClassName?: string;
    subtitle?: string;
    onUpload: (file: File) => void | Promise<void>;
    onRemove?: () => void | Promise<void>;
}

/** 카테고리 생김새 사진: 클릭·드래그·Ctrl+V (보고서 영수증 칸과 동일 패턴) */
export default function CategoryAppearanceImageBox({
    imageUrl,
    imageLoading = false,
    alt,
    canEdit = false,
    disabled = false,
    boxClassName = "aspect-[16/9] max-h-56",
    subtitle,
    onUpload,
    onRemove,
}: CategoryAppearanceImageBoxProps) {
    const { showError, showSuccess } = useToast();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [saving, setSaving] = useState(false);
    const [hovered, setHovered] = useState(false);
    const busy = disabled || saving;
    const editable = canEdit && !busy;

    const uploadImage = async (file: File) => {
        setSaving(true);
        try {
            await onUpload(file);
            showSuccess("카테고리 사진이 저장되었습니다.");
        } catch (error) {
            showError(error instanceof Error ? error.message : "사진 저장에 실패했습니다.");
        } finally {
            setSaving(false);
        }
    };

    const handleFiles = (files: File[]) => {
        if (!editable) return;
        const image = pickFirstImage(files);
        if (!image) {
            if (files.length > 0) showError("이미지만 첨부할 수 있습니다.");
            return;
        }
        void uploadImage(image);
    };

    const { dragging, dropHandlers } = useReceiptDropTarget(handleFiles, !editable);

    // 마우스가 이 칸 위에 있을 때만 Ctrl+V 수신 (다른 생김새 칸과 충돌 방지)
    useReceiptPasteAndDropGuard((files) => {
        if (!canEdit || busy || !hovered) return false;
        const images = files.filter(isImageFile).map(nameCapturedImage);
        if (images.length === 0) {
            showError("이미지만 첨부할 수 있습니다.");
            return true;
        }
        void uploadImage(images[0]);
        return true;
    }, canEdit && !busy);

    const handleRemove = async () => {
        if (!onRemove || busy) return;
        setSaving(true);
        try {
            await onRemove();
            showSuccess("카테고리 사진이 삭제되었습니다.");
        } catch (error) {
            showError(error instanceof Error ? error.message : "사진 삭제에 실패했습니다.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">생김새</p>
                    {subtitle ? (
                        <p className="text-xs text-gray-500 mt-0.5 truncate">{subtitle}</p>
                    ) : null}
                </div>
                {canEdit && imageUrl && onRemove ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRemove()}
                    >
                        삭제
                    </Button>
                ) : null}
            </div>

            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.currentTarget.value = "";
                    handleFiles(files);
                }}
            />

            <div
                className={`${boxClassName} relative w-full overflow-hidden rounded-xl bg-gray-50 transition-[outline-color,background-color] ${
                    dragging
                        ? `bg-blue-50 ${RECEIPT_DRAG_OVER_CLASS}`
                        : hovered && canEdit
                          ? "pointer-fine:outline-2 pointer-fine:outline-blue-400"
                          : "outline-2 outline-transparent"
                } ${editable ? "cursor-pointer" : ""}`}
                onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setHovered(true);
                }}
                onPointerLeave={() => setHovered(false)}
                onClick={() => {
                    if (!editable) return;
                    fileInputRef.current?.click();
                }}
                {...(editable ? dropHandlers : {})}
            >
                {imageUrl ? (
                    <img
                        src={imageUrl}
                        alt={alt}
                        className="h-full w-full object-contain pointer-events-none"
                    />
                ) : imageLoading ? (
                    <div className="h-full w-full pointer-events-none" aria-busy="true" />
                ) : (
                    <div className="h-full w-full flex flex-col items-center justify-center gap-1 px-3 text-sm text-gray-400 pointer-events-none">
                        <span>
                            {dragging
                                ? "여기에 놓으면 첨부됩니다"
                                : "등록된 사진이 없습니다."}
                        </span>
                        {canEdit && !dragging && (
                            <ReceiptDropHint active={hovered}>
                                {hovered
                                    ? "Ctrl+V로 여기에 붙여넣기 · 끌어다 놓기"
                                    : "끌어다 놓기 · 이 칸에 마우스를 올리고 Ctrl+V"}
                            </ReceiptDropHint>
                        )}
                    </div>
                )}
                {imageUrl && canEdit && !dragging && (
                    <div className="absolute inset-x-0 bottom-0 bg-black/45 px-2 py-1.5 text-center pointer-events-none">
                        <span className="hidden text-xs text-white/95 pointer-fine:block">
                            {hovered
                                ? "Ctrl+V · 끌어다 놓기로 교체"
                                : "끌어다 놓기 · Ctrl+V로 교체"}
                        </span>
                    </div>
                )}
                {dragging && imageUrl && (
                    <div className="absolute inset-0 flex items-center justify-center bg-blue-50/80 text-sm font-medium text-blue-600 pointer-events-none">
                        여기에 놓으면 첨부됩니다
                    </div>
                )}
            </div>
        </section>
    );
}
