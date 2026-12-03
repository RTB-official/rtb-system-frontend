// 자재 영수증 첨부 공용 부품: 클릭해서 고르기 · 끌어다 놓기 · 캡처 붙여넣기(Ctrl+V)
// 자재 작성(MaterialPurchasePage)·자재 상세(MaterialPurchaseDetailSidePanel)·보고서 첨부(FileUploadSection)가 같이 쓴다.
import {
    useEffect,
    useRef,
    useState,
    type DragEvent as ReactDragEvent,
    type MouseEvent as ReactMouseEvent,
    type PointerEvent as ReactPointerEvent,
    type ReactNode,
} from "react";
import { IconUpload } from "../icons/Icons";

export const RECEIPT_ACCEPT = "image/*,.pdf";
export const RECEIPT_TYPE_ERROR = "영수증은 이미지나 PDF만 첨부할 수 있습니다.";

/** 영수증으로 받는 파일: 이미지·PDF (RECEIPT_ACCEPT 와 같음). 끌어놓기·붙여넣기는 accept 가 걸러 주지 않는다 */
export function isReceiptFile(file: File) {
    return (
        file.type.startsWith("image/") ||
        file.type === "application/pdf" ||
        /\.pdf$/i.test(file.name)
    );
}

/** 받을 수 있는 파일과 아닌 파일 나누기 */
export function splitReceiptFiles(files: FileList | File[] | null | undefined) {
    const all = Array.from(files ?? []);
    const accepted = all.filter(isReceiptFile);
    return { accepted, rejectedCount: all.length - accepted.length };
}

/** 파일을 끌고 있는지 (글자·링크를 끄는 것과 구분) */
export function isFileDrag(event: { dataTransfer: DataTransfer | null }) {
    return !!event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files");
}

/** 캡처를 붙여넣으면 이름이 image.png 로 들어와 구분이 안 되므로 캡처_날짜_시각 으로 바꾼다 */
export function nameCapturedImage(file: File, index: number): File {
    if (!/^image\.\w+$/i.test(file.name)) return file;
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(
        d.getMinutes()
    )}${pad(d.getSeconds())}`;
    const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
    const suffix = index > 0 ? `_${index + 1}` : "";
    return new File([file], `캡처_${stamp}${suffix}.${ext}`, { type: file.type, lastModified: Date.now() });
}

/**
 * 영수증 붙여넣기(Ctrl+V) + 칸 밖에 떨어뜨린 파일 막기.
 * - onPasteFiles 는 클립보드에 이미지·PDF 가 있을 때만 불린다 (캡처 이름은 바꿔서 넘김).
 *   true 를 돌려주면 붙인 것으로 보고 브라우저 기본 동작을 막는다.
 * - 글자 입력칸에서 글자를 붙여넣는 경우는 건드리지 않는다.
 * - 칸 밖에 파일을 떨어뜨리면 브라우저가 파일을 열어 작성 중인 내용이 날아가므로 막는다.
 */
export function useReceiptPasteAndDropGuard(onPasteFiles: (files: File[]) => boolean, enabled = true) {
    const handlerRef = useRef(onPasteFiles);
    handlerRef.current = onPasteFiles;

    useEffect(() => {
        if (!enabled) return;

        const onPaste = (event: ClipboardEvent) => {
            const clipboard = event.clipboardData;
            const files = Array.from(clipboard?.files ?? []).filter(isReceiptFile);
            if (files.length === 0) return;

            const target = event.target as HTMLElement | null;
            const inTextField =
                !!target &&
                (target.isContentEditable ||
                    (target instanceof HTMLInputElement && target.type !== "file") ||
                    target instanceof HTMLTextAreaElement);
            if (inTextField && Array.from(clipboard?.types ?? []).includes("text/plain")) return;

            if (handlerRef.current(files.map(nameCapturedImage))) {
                event.preventDefault();
            }
        };
        const blockFileDrop = (event: DragEvent) => {
            if (isFileDrag(event)) event.preventDefault();
        };

        document.addEventListener("paste", onPaste);
        window.addEventListener("dragover", blockFileDrop);
        window.addEventListener("drop", blockFileDrop);
        return () => {
            document.removeEventListener("paste", onPaste);
            window.removeEventListener("dragover", blockFileDrop);
            window.removeEventListener("drop", blockFileDrop);
        };
    }, [enabled]);
}

/** 파일을 끌어 올렸을 때 받는 곳(회색 품목 칸 등)에 씌우는 모양 */
export const RECEIPT_DRAG_OVER_CLASS = "outline-2 outline-dashed outline-blue-400";

/**
 * 끌어다 놓기를 받는 곳으로 만든다. 돌려받은 dropHandlers 를 원하는 요소(회색 품목 칸 등)에 펼쳐 넣는다.
 * 안쪽의 ReceiptDropZone 에는 dragging 을 넘기고 handleDrop={false} 로 둔다.
 */
export function useReceiptDropTarget(onFiles: (files: File[]) => void, disabled = false) {
    const [dragging, setDragging] = useState(false);
    const onFilesRef = useRef(onFiles);
    onFilesRef.current = onFiles;

    // 끄는 도중 취소(Esc)·다른 곳에 놓기 → 강조 끄기
    useEffect(() => {
        if (!dragging) return;
        const clear = () => setDragging(false);
        window.addEventListener("drop", clear);
        window.addEventListener("dragend", clear);
        return () => {
            window.removeEventListener("drop", clear);
            window.removeEventListener("dragend", clear);
        };
    }, [dragging]);

    const dropHandlers = {
        // 브라우저 기본(파일 칸에 직접 넣기) 대신 여기서 받아, 받는 쪽이 이미지·PDF만 붙이게 한다
        onDragEnter: (event: ReactDragEvent<HTMLElement>) => {
            if (disabled || !isFileDrag(event)) return;
            event.preventDefault();
            setDragging(true);
        },
        onDragOver: (event: ReactDragEvent<HTMLElement>) => {
            if (disabled || !isFileDrag(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            if (!dragging) setDragging(true);
        },
        onDragLeave: (event: ReactDragEvent<HTMLElement>) => {
            const next = event.relatedTarget as Node | null;
            if (next && event.currentTarget.contains(next)) return;
            setDragging(false);
        },
        onDrop: (event: ReactDragEvent<HTMLElement>) => {
            if (!isFileDrag(event)) return;
            event.preventDefault();
            event.stopPropagation();
            setDragging(false);
            if (disabled) return;
            onFilesRef.current(Array.from(event.dataTransfer.files));
        },
    };

    return { dragging, dropHandlers };
}

type ReceiptDropZoneProps = {
    /** 고르거나 끌어다 놓은 파일 (거르기 전 전부). 걸러내기는 받는 쪽에서 splitReceiptFiles 로 한다 */
    onFiles: (files: File[]) => void;
    /** 칸 모양 (배경·높이·테두리). 끌고 있는 동안·방금 붙였을 때 모양은 이 부품이 덧씌운다 */
    className: string;
    /** 아래 작은 안내 (마우스 기기에서만 보임) */
    hint?: ReactNode;
    /** 방금 붙였을 때 잠깐 강조 */
    flash?: boolean;
    disabled?: boolean;
    label?: ReactNode;
    /** 파일 칸을 칸 전체에 덮을지(overlay) 숨길지(sr-only) */
    inputMode?: "overlay" | "sr-only";
    onMouseDown?: (event: ReactMouseEvent<HTMLLabelElement>) => void;
    /**
     * 끌어다 놓기를 이 칸이 직접 받을지. 바깥(회색 품목 칸)이 useReceiptDropTarget 으로 받으면 false 로 두고
     * 바깥의 dragging 을 넘겨 "여기에 놓으면 첨부됩니다" 표시만 맞춘다.
     */
    handleDrop?: boolean;
    dragging?: boolean;
};

/** 영수증 첨부 칸: 클릭해서 고르기 + 끌어다 놓기 */
export function ReceiptDropZone({
    onFiles,
    className,
    hint,
    flash = false,
    disabled = false,
    label = "영수증 첨부",
    inputMode = "overlay",
    onMouseDown,
    handleDrop = true,
    dragging: outerDragging = false,
}: ReceiptDropZoneProps) {
    const own = useReceiptDropTarget(onFiles, disabled || !handleDrop);
    const dragging = handleDrop ? own.dragging : outerDragging;

    const stateClass = dragging
        ? `bg-blue-50! text-blue-600! ${handleDrop ? RECEIPT_DRAG_OVER_CLASS : ""}`
        : flash
          ? "bg-blue-50! text-blue-600! outline-2 outline-blue-500"
          : "";

    return (
        <label
            className={`relative flex flex-col items-center justify-center overflow-hidden transition-colors ${className} ${stateClass} ${
                disabled ? "pointer-events-none opacity-60" : "cursor-pointer"
            }`}
            {...(handleDrop ? own.dropHandlers : {})}
            onMouseDown={onMouseDown}
        >
            <span className="flex items-center gap-2">
                <IconUpload />
                {dragging ? "여기에 놓으면 첨부됩니다" : label}
            </span>
            {!dragging && hint}
            <input
                type="file"
                accept={RECEIPT_ACCEPT}
                multiple
                disabled={disabled}
                className={
                    inputMode === "overlay"
                        ? "absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                        : "sr-only"
                }
                onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.currentTarget.value = "";
                    if (files.length > 0) onFiles(files);
                }}
            />
        </label>
    );
}

/**
 * 회색 품목 칸 전체를 끌어다 놓기 받는 곳으로 만드는 감싸개.
 * 끄는 동안 칸 전체에 파란 점선을 씌우고, children 에 dragging 을 넘겨 안쪽 영수증 칸 글자를 맞춘다.
 */
export function ReceiptDropArea({
    onFiles,
    disabled = false,
    className,
    onPointerEnter,
    children,
}: {
    onFiles: (files: File[]) => void;
    disabled?: boolean;
    /** 끄는 중이면 RECEIPT_DRAG_OVER_CLASS 를 쓰도록, 다른 테두리(붙여넣기 대상 등)는 끄지 않을 때만 주면 된다 */
    className: (dragging: boolean) => string;
    onPointerEnter?: (event: ReactPointerEvent<HTMLDivElement>) => void;
    children: (dragging: boolean) => ReactNode;
}) {
    const { dragging, dropHandlers } = useReceiptDropTarget(onFiles, disabled);
    return (
        <div
            className={`${className(dragging)} ${dragging ? RECEIPT_DRAG_OVER_CLASS : ""}`}
            onPointerEnter={onPointerEnter}
            {...dropHandlers}
        >
            {children(dragging)}
        </div>
    );
}

/** 안내 문구: 마우스 기기에서만 보인다 (휴대폰에는 끌어놓기·Ctrl+V 가 없음) */
export function ReceiptDropHint({ children, active = false }: { children: ReactNode; active?: boolean }) {
    return (
        <span
            className={`hidden text-xs pointer-fine:block ${active ? "font-medium text-blue-500" : "text-gray-400"}`}
        >
            {children}
        </span>
    );
}
