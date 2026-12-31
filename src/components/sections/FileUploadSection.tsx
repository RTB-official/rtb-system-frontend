import { useState, useRef, useEffect, useMemo } from "react";
import { Bed, Folder, Utensils } from "lucide-react";
import { useWorkReportStore, FileCategory, UploadedFile } from "../../store/workReportStore";
import Button from "../common/Button";
import { getWorkLogReceipts } from "../../lib/workLogApi";
import ReceiptExpenseModal from "./ReceiptExpenseModal";
import { useToast } from "../ui/ToastProvider";
import useIsMobile from "../../hooks/useIsMobile";
import {
    RECEIPT_TYPE_ERROR,
    ReceiptDropArea,
    ReceiptDropHint,
    splitReceiptFiles,
    useReceiptPasteAndDropGuard,
} from "../receipt/receiptInput";

// 아이콘들
const IconBed = () => (
    <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path
            d="M7 13C8.66 13 10 11.66 10 10C10 8.34 8.66 7 7 7C5.34 7 4 8.34 4 10C4 11.66 5.34 13 7 13ZM19 7H11V14H3V5H1V20H3V17H21V20H23V11C23 8.79 21.21 7 19 7Z"
            fill="currentColor"
        />
    </svg>
);

const IconRestaurant = () => (
    <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path
            d="M11 9H9V2H7V9H5V2H3V9C3 11.12 4.66 12.84 6.75 12.97V22H9.25V12.97C11.34 12.84 13 11.12 13 9V2H11V9ZM16 6V14H18.5V22H21V2C18.24 2 16 4.24 16 6Z"
            fill="currentColor"
        />
    </svg>
);

const IconFolder = () => (
    <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path
            d="M10 4H4C2.9 4 2.01 4.9 2.01 6L2 18C2 19.1 2.9 20 4 20H20C21.1 20 22 19.1 22 18V8C22 6.9 21.1 6 20 6H12L10 4Z"
            fill="currentColor"
        />
    </svg>
);

const IconUpload = () => (
    <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path
            d="M14 2H6C4.9 2 4.01 2.9 4.01 4L4 20C4 21.1 4.89 22 5.99 22H18C19.1 22 20 21.1 20 20V8L14 2ZM18 20H6V4H13V9H18V20ZM8 15.01L9.41 16.42L11 14.84V19H13V14.84L14.59 16.43L16 15.01L12.01 11L8 15.01Z"
            fill="currentColor"
        />
    </svg>
);

const IconAdd = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path
            d="M19 13H13V19H11V13H5V11H11V5H13V11H19V13Z"
            fill="currentColor"
        />
    </svg>
);

const IconClose = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path
            d="M19 6.41L17.59 5L12 10.59L6.41 5L5 6.41L10.59 12L5 17.59L6.41 19L12 13.41L17.59 19L19 17.59L13.41 12L19 6.41Z"
            fill="currentColor"
        />
    </svg>
);

const IconPlusBadge = () => (
    <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
    >
        <path
            d="M19 13H13V19H11V13H5V11H11V5H13V11H19V13Z"
            fill="currentColor"
        />
    </svg>
);

function MobileUploadIcon({ children }: { children: React.ReactNode }) {
    return (
        <span className="relative inline-flex text-[#1e293b]">
            {children}
            <span className="absolute -right-[7px] -bottom-[4px] flex h-4 w-4 items-center justify-center rounded-full bg-[#3b82f6] text-white">
                <IconPlusBadge />
            </span>
        </span>
    );
}

interface FileCardProps {
    icon: React.ReactNode;
    title: string;
    category: FileCategory;
    onPreview: (url: string, name: string, type: string) => void;
    workLogId?: number | null;
    /** 이 칸에 파일을 넣는다 (이미지·PDF 거르기·알림은 부르는 쪽이 한다) */
    onAddFiles: (files: File[]) => void;
    /** 캡처 붙여넣기(Ctrl+V) 대상인지: 테두리·안내로 보여 준다 */
    isPasteTarget: boolean;
    /** 마우스를 올리면 이 칸이 붙여넣기 대상이 된다 */
    onHover: () => void;
    /** 방금 파일을 넣었을 때 잠깐 강조 */
    flash: boolean;
    /** 모바일: 카드 전체가 파일 선택 버튼 */
    compact?: boolean;
}

function UploadedFileList({
    files,
    onPreview,
    onDelete,
}: {
    files: UploadedFile[];
    onPreview: (url: string, name: string, type: string) => void;
    onDelete: (e: React.MouseEvent, id: number) => void;
}) {
    const handleThumbnailClick = (item: UploadedFile) => {
        if (item.isExisting && item.fileUrl) {
            const mimeType = item.mimeType || "image/jpeg";
            const fileName = item.originalName || "영수증";
            onPreview(item.fileUrl, fileName, mimeType);
        } else if (item.file) {
            if (item.preview) {
                onPreview(item.preview, item.file.name, item.file.type);
            } else if (item.file.type === "application/pdf") {
                const url = URL.createObjectURL(item.file);
                onPreview(url, item.file.name, item.file.type);
            }
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <p className="text-[12px] text-[#6b7280]">
                업로드 된 파일 ({files.length}개)
            </p>
            {files.map((item) => (
                <div
                    key={item.id}
                    className="flex items-center gap-3 p-2 bg-white border border-[#e5e7eb] rounded-lg"
                >
                    <div
                        className="w-12 h-12 bg-[#1f2937] rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center cursor-pointer hover:opacity-80 hover:ring-2 hover:ring-blue-400 transition-all"
                        onClick={() => handleThumbnailClick(item)}
                    >
                        {item.isExisting && item.fileUrl && (item.mimeType || "").startsWith("image/") ? (
                            <img
                                src={item.fileUrl}
                                alt={item.originalName || "영수증"}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                    e.currentTarget.style.display = "none";
                                }}
                            />
                        ) : item.isExisting && item.fileUrl ? (
                            <span className="text-white text-[10px] font-bold">
                                PDF
                            </span>
                        ) : item.preview ? (
                            <img
                                src={item.preview}
                                alt={item.file?.name || ""}
                                className="w-full h-full object-cover"
                            />
                        ) : (
                            <span className="text-white text-[10px] font-bold">
                                {item.isExisting ? "IMG" : "PDF"}
                            </span>
                        )}
                    </div>

                    <div className="flex-1 min-w-0">
                        <p className="text-[13px] text-[#374151] truncate">
                            {item.isExisting
                                ? item.originalName || "영수증"
                                : item.file?.name || ""}
                        </p>
                    </div>

                    <button
                        onClick={(e) => onDelete(e, item.id)}
                        className="w-6 h-6 flex items-center justify-center text-[#9ca3af] hover:text-[#ef4444] transition-colors"
                    >
                        <IconClose />
                    </button>
                </div>
            ))}
        </div>
    );
}

function FileCard({
    icon,
    title,
    category,
    onPreview,
    workLogId,
    onAddFiles,
    isPasteTarget,
    onHover,
    flash,
    compact = false,
}: FileCardProps) {
    const { uploadedFiles, removeFile, addExistingReceipt } = useWorkReportStore();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [loadedReceiptIds, setLoadedReceiptIds] = useState<Set<number>>(new Set());

    const categoryFiles = uploadedFiles.filter((f) => f.category === category);

    // 기존 영수증 로드 (한 번만 실행)
    useEffect(() => {
        if (!workLogId) return;

        const loadReceipts = async () => {
            try {
                const receipts = await getWorkLogReceipts(workLogId);
                const currentUploadedFiles = uploadedFiles; // 클로저로 현재 상태 캡처
                
                receipts.forEach((receipt) => {
                    // 이미 uploadedFiles에 있는지 확인 (중복 방지)
                    const alreadyExists = currentUploadedFiles.some(
                        (f) => f.isExisting && f.receiptId === receipt.id
                    );
                    
                    // 이미 로드된 영수증인지 확인
                    const alreadyLoaded = loadedReceiptIds.has(receipt.id);
                    
                    // 카테고리가 일치하고, 아직 추가되지 않은 경우만 추가
                    if (!alreadyExists && !alreadyLoaded && receipt.category === category) {
                        addExistingReceipt({
                            receiptId: receipt.id,
                            category: receipt.category as FileCategory,
                            storagePath: receipt.storage_path,
                            originalName: receipt.original_name,
                            fileUrl: receipt.file_url,
                            mimeType: receipt.mime_type,
                            createdAt: receipt.created_at,
                        });
                        setLoadedReceiptIds((prev) => new Set(prev).add(receipt.id));
                    }
                });
            } catch (error: any) {
                console.error("Error loading receipts:", error);
            }
        };

        loadReceipts();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [workLogId, category]); // uploadedFiles를 dependency에서 제거하여 무한 루프 방지

    const handleFiles = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        onAddFiles(Array.from(files));
    };

    const handleDelete = (e: React.MouseEvent, id: number) => {
        e.stopPropagation();
        removeFile(id);
    };

    if (compact) {
        return (
            <ReceiptDropArea
                onFiles={onAddFiles}
                onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") onHover();
                }}
                className={() =>
                    `flex h-[100px] rounded-[12px] border border-[#e5e7eb] transition-colors ${
                        flash ? "bg-blue-50" : "bg-[#f1f5f9]"
                    }`
                }
            >
                {() => (
                    <>
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="flex h-full w-full flex-col items-center justify-center gap-1 px-1"
                            aria-label={`${title} 파일 추가`}
                        >
                            <MobileUploadIcon>{icon}</MobileUploadIcon>
                            <span className="whitespace-nowrap text-[13px] font-bold leading-tight text-[#1f2937]">
                                {title}
                            </span>
                            <span className="text-[12px] leading-none text-[#9ca3af]">
                                {categoryFiles.length}개
                            </span>
                        </button>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*,.pdf"
                            multiple
                            onChange={(e) => {
                                handleFiles(e.target.files);
                                e.currentTarget.value = "";
                            }}
                            className="hidden"
                        />
                    </>
                )}
            </ReceiptDropArea>
        );
    }

    return (
        // 회색 칸 어디에 떨어뜨려도 이 칸(영수증 종류)에 들어간다
        <ReceiptDropArea
            onFiles={onAddFiles}
            onPointerEnter={(event) => {
                if (event.pointerType === "mouse") onHover();
            }}
            className={(dragging) =>
                `border border-[#e5e7eb] rounded-2xl p-4 flex flex-col gap-3 transition-[outline-color,background-color] ${
                    flash ? "bg-blue-50" : "bg-[#f8fafc]"
                } ${
                    dragging
                        ? ""
                        : isPasteTarget
                          ? "pointer-fine:outline-2 pointer-fine:outline-blue-400"
                          : "outline-2 outline-transparent"
                }`
            }
        >
            {(dragging) => (
            <>
            {/* 헤더 */}
            <div className="flex items-center gap-2 text-[#374151]">
                {icon}
                <span className="font-semibold text-[14px]">{title}</span>
            </div>

            {/* 파일 추가 버튼 */}
            <Button
                onClick={() => fileInputRef.current?.click()}
                variant="primary"
                size="md"
                fullWidth
                icon={<IconAdd />}
            >
                {dragging ? "여기에 놓으면 첨부됩니다" : "파일 추가"}
            </Button>
            {!dragging && (
                <div className="-mt-1 flex justify-center">
                    {isPasteTarget ? (
                        <ReceiptDropHint active>Ctrl+V로 여기에 붙여넣기 · 끌어다 놓기</ReceiptDropHint>
                    ) : (
                        <ReceiptDropHint>끌어다 놓기 · 이 칸에 마우스를 올리고 Ctrl+V</ReceiptDropHint>
                    )}
                </div>
            )}

            <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf"
                multiple
                onChange={(e) => {
                    handleFiles(e.target.files);
                    e.currentTarget.value = "";
                }}
                className="hidden"
            />

            {categoryFiles.length > 0 ? (
                <UploadedFileList
                    files={categoryFiles}
                    onPreview={onPreview}
                    onDelete={handleDelete}
                />
            ) : (
                <p className="text-[12px] text-[#9ca3af] text-center py-2">
                    업로드 된 파일이 없습니다.
                </p>
            )}
            </>
            )}
        </ReceiptDropArea>
    );
}

interface FileUploadSectionProps {
    workLogId?: number | null;
}

/** 첨부 칸 이름 (안내 문구용) */
const CATEGORY_TITLE: Record<FileCategory, string> = {
    숙박영수증: "숙박 영수증",
    자재구매영수증: "자재구매 영수증",
    식비및유대영수증: "식비 및 유대 영수증",
    기타: "기타",
};

const MOBILE_CATEGORY_TITLE: Record<FileCategory, string> = {
    숙박영수증: "숙박",
    자재구매영수증: "자재구매",
    식비및유대영수증: "식비 및 유대",
    기타: "기타",
};

const MOBILE_CATEGORY_ICON: Record<FileCategory, React.ReactNode> = {
    숙박영수증: <Bed size={28} strokeWidth={1.75} />,
    자재구매영수증: <Folder size={28} strokeWidth={1.75} />,
    식비및유대영수증: <Utensils size={28} strokeWidth={1.75} />,
    기타: <Folder size={28} strokeWidth={1.75} />,
};

export default function FileUploadSection({ workLogId }: FileUploadSectionProps) {
    const { reportType, uploadedFiles, addFiles, removeFile } = useWorkReportStore();
    const { showError, showSuccess, showInfo } = useToast();
    const isMobile = useIsMobile();
    /** 캡처 붙여넣기(Ctrl+V) 대상 칸 = 마우스를 올린 칸 (칸 밖으로 나가도 유지) */
    const [pasteTarget, setPasteTarget] = useState<FileCategory | null>(null);
    /** 방금 파일을 넣은 칸 (잠깐 강조) */
    const [flashCategory, setFlashCategory] = useState<FileCategory | null>(null);

    /** 칸에 파일 넣기: 이미지·PDF만. 넣은 개수를 돌려준다 */
    const addCategoryFiles = (category: FileCategory, files: File[]): number => {
        const { accepted, rejectedCount } = splitReceiptFiles(files);
        if (rejectedCount > 0) showError(RECEIPT_TYPE_ERROR);
        if (accepted.length === 0) return 0;
        addFiles(accepted, category);
        setPasteTarget(category);
        setFlashCategory(category);
        return accepted.length;
    };

    // 보이는 칸이 아닌 곳(교육 보고서의 숙박 등)이 대상으로 남아 있으면 버린다
    const visibleCategories: FileCategory[] =
        reportType === "education" ? ["식비및유대영수증", "기타"] : ["숙박영수증", "식비및유대영수증", "기타"];
    const effectivePasteTarget = pasteTarget && visibleCategories.includes(pasteTarget) ? pasteTarget : null;

    // 캡처 붙여넣기(Ctrl+V): 마우스를 올린 칸에 넣는다. 영수증 종류가 섞이지 않도록 대상이 없으면 넣지 않는다
    useReceiptPasteAndDropGuard((files) => {
        if (!effectivePasteTarget) {
            showInfo("영수증을 넣을 칸에 마우스를 올리고 Ctrl+V를 눌러 주세요.");
            return true;
        }
        const added = addCategoryFiles(effectivePasteTarget, files);
        if (added > 0) {
            showSuccess(`'${CATEGORY_TITLE[effectivePasteTarget]}'에 ${added}장을 붙였습니다.`);
        }
        return true;
    });

    useEffect(() => {
        if (!flashCategory) return;
        const timer = window.setTimeout(() => setFlashCategory(null), 1200);
        return () => window.clearTimeout(timer);
    }, [flashCategory]);

    const cardProps = (category: FileCategory) => ({
        category,
        onAddFiles: (files: File[]) => {
            addCategoryFiles(category, files);
        },
        isPasteTarget: effectivePasteTarget === category,
        onHover: () => setPasteTarget(category),
        flash: flashCategory === category,
    });
    const [previewFile, setPreviewFile] = useState<{
        url: string;
        name: string;
        type: string;
    } | null>(null);
    const [modalOpen, setModalOpen] = useState(false);

    const openPreview = (url: string, name: string, type: string) => {
        setPreviewFile({ url, name, type });
    };

    const closePreview = () => {
        setPreviewFile(null);
    };

    // 출장 보고서일 때만 표시할 영수증 카테고리
    const receiptCategories: FileCategory[] = useMemo(() => {
        if (reportType === "education") return [];
        return ["숙박영수증", "식비및유대영수증"];
    }, [reportType]);

    // 각 카테고리별 영수증 필터링
    const receiptsByCategory = useMemo(() => {
        const result: Record<FileCategory, UploadedFile[]> = {
            숙박영수증: [],
            자재구매영수증: [],
            식비및유대영수증: [],
            기타: [],
        };

        receiptCategories.forEach((category) => {
            result[category] = uploadedFiles.filter(
                (file) => file.category === category
            );
        });
        
        // "기타" 카테고리도 항상 포함
        result.기타 = uploadedFiles.filter(
            (file) => file.category === "기타"
        );

        return result;
    }, [uploadedFiles, receiptCategories]);

    return (
        <div className="bg-white border border-[#e5e7eb] rounded-2xl p-4 md:p-7 overflow-hidden flex flex-col gap-4 md:gap-5">
            {/* 헤더 */}
            <div className="flex items-center gap-2">
                <IconUpload />
                <div>
                    <h2 className="text-[18px] md:text-[22px] font-semibold text-[#364153] leading-[1.364] tracking-[-0.43px]">
                        첨부파일 업로드
                    </h2>
                </div>
            </div>

            {/* 첨부파일 카드 그리드 */}
            <div
                className={
                    isMobile
                        ? `grid gap-[6px] ${reportType === "education" ? "grid-cols-2" : "grid-cols-3"}`
                        : "grid grid-cols-1 sm:grid-cols-2 gap-3"
                }
            >
                {reportType !== "education" && (
                    <>
                        <FileCard
                            icon={isMobile ? MOBILE_CATEGORY_ICON.숙박영수증 : <IconBed />}
                            title={isMobile ? MOBILE_CATEGORY_TITLE.숙박영수증 : CATEGORY_TITLE.숙박영수증}
                            onPreview={openPreview}
                            workLogId={workLogId}
                            compact={isMobile}
                            {...cardProps("숙박영수증")}
                        />
                    </>
                )}
                <FileCard
                    icon={isMobile ? MOBILE_CATEGORY_ICON.식비및유대영수증 : <IconRestaurant />}
                    title={isMobile ? MOBILE_CATEGORY_TITLE.식비및유대영수증 : CATEGORY_TITLE.식비및유대영수증}
                    onPreview={openPreview}
                    workLogId={workLogId}
                    compact={isMobile}
                    {...cardProps("식비및유대영수증")}
                />
                <FileCard
                    icon={isMobile ? MOBILE_CATEGORY_ICON.기타 : <IconFolder />}
                    title={isMobile ? MOBILE_CATEGORY_TITLE.기타 : CATEGORY_TITLE.기타}
                    onPreview={openPreview}
                    workLogId={workLogId}
                    compact={isMobile}
                    {...cardProps("기타")}
                />
            </div>

            {isMobile &&
                visibleCategories.some(
                    (category) => uploadedFiles.some((file) => file.category === category)
                ) && (
                    <div className="flex flex-col gap-3">
                        {visibleCategories.map((category) => {
                            const categoryFiles = uploadedFiles.filter(
                                (file) => file.category === category
                            );
                            if (categoryFiles.length === 0) return null;
                            return (
                                <div key={category} className="flex flex-col gap-2">
                                    <p className="text-[13px] font-semibold text-[#374151]">
                                        {MOBILE_CATEGORY_TITLE[category]}
                                    </p>
                                    <UploadedFileList
                                        files={categoryFiles}
                                        onPreview={openPreview}
                                        onDelete={(e, id) => {
                                            e.stopPropagation();
                                            removeFile(id);
                                        }}
                                    />
                                </div>
                            );
                        })}
                    </div>
                )}

            {/* 영수증으로 지출내역 추가 버튼 */}
            {reportType === "work" && (
                <div className="pt-2">
                    <Button
                        onClick={() => setModalOpen(true)}
                        variant="primary"
                        size="lg"
                        fullWidth
                    >
                        영수증 보면서 지출내역 추가
                    </Button>
                </div>
            )}

            {/* 미리보기 모달 */}
            {previewFile && (
                <div
                    onClick={closePreview}
                    className="fixed inset-0 bg-black/80 flex items-center justify-center z-[9999] p-4"
                >
                    {/* 닫기 버튼 */}
                    <button
                        onClick={closePreview}
                        className="absolute top-4 right-4 w-10 h-10 bg-white/20 hover:bg-white/30 rounded-full flex items-center justify-center text-white transition-colors"
                    >
                        <svg
                            width="24"
                            height="24"
                            viewBox="0 0 24 24"
                            fill="none"
                        >
                            <path
                                d="M19 6.41L17.59 5L12 10.59L6.41 5L5 6.41L10.59 12L5 17.59L6.41 19L12 13.41L17.59 19L19 17.59L13.41 12L19 6.41Z"
                                fill="currentColor"
                            />
                        </svg>
                    </button>

                    {/* 이미지/PDF - 클릭해도 모달 안닫힘 */}
                    <div
                        className="max-w-[90vw] max-h-[90vh]"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {previewFile.type.startsWith("image/") ? (
                            <img
                                src={previewFile.url}
                                alt={previewFile.name}
                                className="max-w-full max-h-[85vh] rounded-xl shadow-2xl bg-white object-contain"
                            />
                        ) : (
                            <iframe
                                src={previewFile.url}
                                title={previewFile.name}
                                className="w-[85vw] h-[85vh] bg-white rounded-xl shadow-2xl"
                            />
                        )}
                        {/* 파일명 */}
                        <p className="text-white text-center mt-3 text-[14px] truncate">
                            {previewFile.name}
                        </p>
                    </div>
                </div>
            )}

            {/* 영수증으로 지출내역 추가 모달 */}
            <ReceiptExpenseModal
                isOpen={modalOpen}
                onClose={() => setModalOpen(false)}
                receiptsByCategory={receiptsByCategory}
            />
        </div>
    );
}
