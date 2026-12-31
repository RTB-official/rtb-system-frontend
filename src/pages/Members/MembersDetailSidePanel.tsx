import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Avatar from "../../components/common/Avatar";
import Button from "../../components/common/Button";
import Input from "../../components/common/Input";
import Select from "../../components/common/Select";
import { IconClose, IconCopy, IconDownload, IconEdit, IconEye, IconEyeOff, IconTrash } from "../../components/icons/Icons";
import Chip from "../../components/ui/Chip";
import DatePicker from "../../components/ui/DatePicker";
import ImagePreviewModal from "../../components/ui/ImagePreviewModal";
import { useToast } from "../../components/ui/ToastProvider";
import { useSidePanelHistory } from "../../hooks/useSidePanelHistory";
import { downloadFile } from "../../lib/fileStorage";
import type { Member, MemberEditPayload } from "./types";
import {
    getCachedPortSafetyAccount,
    getPortSafetyAccount,
    prefetchPortSafetyAccounts,
} from "./portSafetyAccountApi";
import { getPassportExpiryDdayInfo } from "./utils";

interface MembersDetailSidePanelProps {
    isOpen: boolean;
    member: Member | null;
    canEdit: boolean;
    canViewFiles: boolean;
    canViewPortSafety: boolean;
    canEditTeamPosition: boolean;
    startInEdit?: boolean;
    onClose: () => void;
    onSave: (payload: MemberEditPayload) => Promise<boolean>;
    downloadStorageFile: (bucket: string, path: string, fileName: string) => Promise<void>;
    showError: (msg: string) => void;
}

type FilePreviewState = {
    url: string | null;
    size: number | null;
    mime: string;
    loading: boolean;
};

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const TEAM_OPTIONS = [
    { value: "공무팀", label: "공무팀" },
    { value: "공사팀", label: "공사팀" },
];
const POSITION_OPTIONS = ["대표", "감사", "부장", "차장", "과장", "대리", "주임", "사원", "인턴"].map(
    (value) => ({ value, label: value })
);

function dash(value?: string | null) {
    const text = (value || "").trim();
    return text || "—";
}

function yymmddToISO(value?: string | null) {
    const raw = (value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    if (!/^\d{6}$/.test(raw)) return "";
    const yy = parseInt(raw.slice(0, 2), 10);
    const nowYY = new Date().getFullYear() % 100;
    const century = yy > nowYY ? 1900 : 2000;
    return `${century + yy}-${raw.slice(2, 4)}-${raw.slice(4, 6)}`;
}

function yymmddToDots(value?: string | null) {
    const iso = yymmddToISO(value);
    if (iso) return iso.replace(/-/g, ".");
    const raw = (value || "").trim();
    return raw || "—";
}

function isoToDots(iso?: string | null, fallback?: string | null) {
    const raw = (iso || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10).replace(/-/g, ".");
    return yymmddToDots(fallback);
}

function formatFileSize(bytes: number | null) {
    if (bytes == null) return "";
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function isPdfFile(name?: string, mime?: string) {
    return mime === "application/pdf" || /\.pdf$/i.test(name || "");
}

function isImageFile(name?: string, mime?: string) {
    return (mime || "").startsWith("image/") || IMAGE_EXT.test(name || "");
}

function SectionTitle({ children }: { children: ReactNode }) {
    return (
        <div className="mb-3 flex items-center gap-2">
            <span className="h-4 w-[3px] rounded-full bg-[#F04438]" />
            <h3 className="text-[15px] font-semibold text-gray-900">{children}</h3>
        </div>
    );
}

function copyableText(value?: string | null) {
    return (value || "").trim();
}

function CopyValueButton({ label, value }: { label: string; value: string }) {
    const { showError } = useToast();
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<number | undefined>(undefined);

    useEffect(() => () => window.clearTimeout(timerRef.current), []);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(value);
        } catch (error) {
            console.error("복사 실패:", error);
            showError("복사하지 못했습니다.");
            return;
        }
        setCopied(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1500);
    };

    return (
        <Button
            type="button"
            variant="ghost"
            size="xs"
            className={`h-7 w-7 shrink-0 px-0 ${copied ? "text-blue-600" : "text-gray-500"}`}
            icon={<IconCopy className="h-4 w-4" />}
            onClick={handleCopy}
            aria-label={copied ? `${label} 복사됨` : `${label} 복사`}
            title={copied ? "복사됨" : "복사"}
        />
    );
}

const UNIFIED_LABEL_GRID = "grid-cols-[76px_minmax(0,1fr)]";

function InfoCell({
    label,
    value,
    valueClassName = "",
    copyValue,
    className = "",
    labelGridClass = UNIFIED_LABEL_GRID,
    wrap = "words",
}: {
    label: string;
    value: ReactNode;
    valueClassName?: string;
    copyValue?: string | null;
    className?: string;
    labelGridClass?: string;
    wrap?: "words" | "email" | "address" | "nowrap";
}) {
    const textToCopy = copyableText(copyValue);
    const wrapClass =
        wrap === "email"
            ? "break-all"
            : wrap === "address"
              ? "break-keep"
              : wrap === "nowrap"
                ? "whitespace-nowrap"
                : "break-words";

    return (
        <div className={`grid ${labelGridClass} overflow-hidden rounded-lg border border-gray-100 ${className}`}>
            <div className="flex h-full items-center bg-[#F5F6F8] px-3 py-2.5 text-[13px] text-gray-500">
                {label}
            </div>
            <div className={`flex h-full min-w-0 items-center gap-1.5 px-3 py-2.5 text-[13px] font-medium text-gray-900 ${valueClassName}`}>
                <div className="min-w-0 flex-1">
                    {typeof value === "string" ? (
                        <span className={`block whitespace-normal ${wrapClass}`}>{value}</span>
                    ) : (
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">{value}</div>
                    )}
                </div>
                {textToCopy ? (
                    <div className="shrink-0 self-center">
                        <CopyValueButton label={label} value={textToCopy} />
                    </div>
                ) : null}
            </div>
        </div>
    );
}

function PdfThumbIcon() {
    return (
        <svg width="28" height="28" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <path
                d="M10 3.5h11.2L28 10.3V30.5A2 2 0 0 1 26 32.5H10A2 2 0 0 1 8 30.5V5.5A2 2 0 0 1 10 3.5Z"
                fill="#F04438"
            />
            <path d="M21.2 3.5V9.2A1.3 1.3 0 0 0 22.5 10.5H28L21.2 3.5Z" fill="#FDB4AE" />
            <text x="18" y="23.5" textAnchor="middle" fill="white" fontSize="8" fontWeight="700" fontFamily="Arial, sans-serif">
                PDF
            </text>
        </svg>
    );
}

function PersonThumbIcon() {
    return (
        <svg width="28" height="28" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <circle cx="18" cy="13" r="6" fill="#98A2B3" />
            <path d="M7.5 29.5c1.4-5.2 5.4-8 10.5-8s9.1 2.8 10.5 8" stroke="#98A2B3" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
    );
}

function SignatureThumbIcon() {
    return (
        <svg width="32" height="20" viewBox="0 0 40 24" fill="none" aria-hidden="true">
            <path
                d="M3 16c4.2-8.4 7.4-9.6 9.2-4.2 1.2 3.6 2.4 4.4 4.8.6 2.2-3.5 4-4.4 6.4-1.2 1.6 2.1 3.2 2.4 5.4.4 2.4-2.2 5.4-2.6 8.2.2"
                stroke="#98A2B3"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

function RefreshIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M20 12a8 8 0 1 1-2.2-5.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
            <path d="M20 4v5h-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function useMemberFile(bucket: string, path: string, enabled: boolean): FilePreviewState {
    const [state, setState] = useState<FilePreviewState>({
        url: null,
        size: null,
        mime: "",
        loading: false,
    });

    useEffect(() => {
        let objectUrl: string | null = null;
        let cancelled = false;

        if (!enabled || !bucket || !path) {
            setState({ url: null, size: null, mime: "", loading: false });
            return;
        }

        setState((prev) => ({ ...prev, loading: true }));
        downloadFile(bucket, path)
            .then((blob) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                setState({
                    url: objectUrl,
                    size: blob.size,
                    mime: blob.type || "",
                    loading: false,
                });
            })
            .catch(() => {
                if (!cancelled) {
                    setState({ url: null, size: null, mime: "", loading: false });
                }
            });

        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [bucket, path, enabled]);

    return state;
}

function useLocalFilePreview(file: File | null) {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!file || !(file.type.startsWith("image/") || IMAGE_EXT.test(file.name))) {
            setUrl(null);
            return;
        }
        const objectUrl = URL.createObjectURL(file);
        setUrl(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
    }, [file]);
    return url;
}

function FileThumb({
    title,
    kind,
    fileName,
    previewUrl,
    mime,
}: {
    title: string;
    kind: "passport" | "profile" | "signature";
    fileName: string;
    previewUrl: string | null;
    mime?: string;
}) {
    const showImage = !!previewUrl && isImageFile(fileName, mime);
    const showPdf = !!fileName && (kind === "passport" || isPdfFile(fileName, mime)) && !showImage;
    return (
        <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg ${
                showPdf ? "bg-[#FDECEE]" : "bg-[#F2F4F7]"
            }`}
        >
            {showImage ? (
                <img
                    src={previewUrl}
                    alt={`${title} 미리보기`}
                    className={`h-full w-full ${kind === "signature" ? "object-contain bg-white p-1" : "object-cover"}`}
                />
            ) : showPdf ? (
                <PdfThumbIcon />
            ) : kind === "signature" ? (
                <SignatureThumbIcon />
            ) : (
                <PersonThumbIcon />
            )}
        </div>
    );
}

function AttachmentCard({
    title,
    fileName,
    kind,
    file,
    canAct,
    onPreview,
    onDownload,
}: {
    title: string;
    fileName: string;
    kind: "passport" | "profile" | "signature";
    file: FilePreviewState;
    canAct: boolean;
    onPreview: () => void;
    onDownload: () => void;
}) {
    const hasFile = !!fileName || !!file.url;
    const sizeLabel = formatFileSize(file.size);
    const meta = hasFile
        ? [fileName || "파일 등록됨", sizeLabel ? `(${sizeLabel})` : ""].filter(Boolean).join(" ")
        : "등록된 파일 없음";

    return (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-3">
            <FileThumb title={title} kind={kind} fileName={fileName} previewUrl={file.url} mime={file.mime} />
            <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-gray-900">{title}</div>
                <div className="mt-0.5 truncate text-[12px] text-gray-500">{meta}</div>
            </div>
            {hasFile && canAct && (
                <div className="flex shrink-0 items-center justify-end gap-1.5">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        icon={<IconEye className="h-3.5 w-3.5" />}
                        className="h-8 rounded-lg px-2.5 text-[12px]"
                        onClick={onPreview}
                        disabled={!file.url || file.loading}
                    >
                        미리보기
                    </Button>
                    <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        icon={<IconDownload className="h-3.5 w-3.5" />}
                        className="h-8 rounded-lg px-2.5 text-[12px]"
                        onClick={onDownload}
                    >
                        다운로드
                    </Button>
                </div>
            )}
        </div>
    );
}

function EditAttachmentCard({
    title,
    kind,
    accept,
    fileName,
    previewUrl,
    mime,
    size,
    hasFile,
    onSelect,
    onRemove,
}: {
    title: string;
    kind: "passport" | "profile" | "signature";
    accept: string;
    fileName: string;
    previewUrl: string | null;
    mime?: string;
    size: number | null;
    hasFile: boolean;
    onSelect: (file: File | null) => void;
    onRemove: () => void;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const sizeLabel = formatFileSize(size);
    const meta = hasFile
        ? [fileName || "파일 등록됨", sizeLabel ? `(${sizeLabel})` : ""].filter(Boolean).join(" ")
        : "등록된 파일 없음";

    return (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-3">
            <FileThumb title={title} kind={kind} fileName={fileName} previewUrl={previewUrl} mime={mime} />
            <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-gray-900">{title}</div>
                <div className="mt-0.5 truncate text-[12px] text-gray-500">{meta}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
                <input
                    ref={inputRef}
                    type="file"
                    accept={accept}
                    className="hidden"
                    onChange={(e) => {
                        onSelect(e.target.files?.[0] ?? null);
                        e.target.value = "";
                    }}
                />
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={<RefreshIcon />}
                    className="h-8 rounded-lg px-2.5 text-[12px]"
                    onClick={() => inputRef.current?.click()}
                >
                    {hasFile ? "변경" : "등록"}
                </Button>
                {hasFile && (
                    <button
                        type="button"
                        onClick={onRemove}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                        aria-label={`${title} 삭제`}
                        title="삭제"
                    >
                        <IconTrash className="h-[18px] w-[18px]" />
                    </button>
                )}
            </div>
        </div>
    );
}

export default function MembersDetailSidePanel({
    isOpen,
    member,
    canEdit,
    canViewFiles,
    canViewPortSafety,
    canEditTeamPosition,
    startInEdit = false,
    onClose,
    onSave,
    downloadStorageFile,
    showError,
}: MembersDetailSidePanelProps) {
    useSidePanelHistory(isOpen, onClose);
    const [preview, setPreview] = useState<{
        url: string;
        fileName: string;
        fileType: string;
    } | null>(null);
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);

    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [phone, setPhone] = useState("");
    const [address, setAddress] = useState("");
    const [team, setTeam] = useState("");
    const [position, setPosition] = useState("");
    const [joinDate, setJoinDate] = useState("");
    const [birthDate, setBirthDate] = useState("");
    const [passportLastName, setPassportLastName] = useState("");
    const [passportFirstName, setPassportFirstName] = useState("");
    const [passportNo, setPassportNo] = useState("");
    const [passportExpiry, setPassportExpiry] = useState("");
    const [portSafetyLoginId, setPortSafetyLoginId] = useState("");
    const [portSafetyPassword, setPortSafetyPassword] = useState("");
    const [savedPortSafetyLoginId, setSavedPortSafetyLoginId] = useState("");
    const [savedPortSafetyPassword, setSavedPortSafetyPassword] = useState("");
    const [portSafetyMemberId, setPortSafetyMemberId] = useState<string | null>(null);
    const [showPortSafetyPassword, setShowPortSafetyPassword] = useState(false);
    const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
    const [passportPhotoFile, setPassportPhotoFile] = useState<File | null>(null);
    const [signatureFile, setSignatureFile] = useState<File | null>(null);
    const [removeProfilePhoto, setRemoveProfilePhoto] = useState(false);
    const [removePassportPhoto, setRemovePassportPhoto] = useState(false);
    const [removeSignature, setRemoveSignature] = useState(false);

    const passportFile = useMemberFile(
        member?.passportPhotoBucket || "",
        member?.passportPhotoPath || "",
        isOpen && canViewFiles
    );
    const profileFile = useMemberFile(
        member?.profilePhotoBucket || "",
        member?.profilePhotoPath || "",
        isOpen && canViewFiles
    );
    const signatureFileState = useMemberFile(
        member?.signatureBucket || "",
        member?.signaturePath || "",
        isOpen && canViewFiles
    );
    const localPassportUrl = useLocalFilePreview(passportPhotoFile);
    const localProfileUrl = useLocalFilePreview(profilePhotoFile);
    const localSignatureUrl = useLocalFilePreview(signatureFile);

    const resetEditForm = (next: Member) => {
        setName(next.name || "");
        setEmail(next.email || "");
        setPhone(next.phone || "");
        setAddress(next.address1 || "");
        setTeam(next.team || "");
        setPosition(next.role || "");
        setJoinDate(yymmddToISO(next.joinDate));
        setBirthDate(yymmddToISO(next.birth));
        setPassportLastName(next.passportLastName || "");
        setPassportFirstName(next.passportFirstName || "");
        setPassportNo(next.passportNo || "");
        setPassportExpiry(next.passportExpiryISO || yymmddToISO(next.passportExpiry));
        setPortSafetyLoginId(savedPortSafetyLoginId);
        setPortSafetyPassword(savedPortSafetyPassword);
        setShowPortSafetyPassword(false);
        setProfilePhotoFile(null);
        setPassportPhotoFile(null);
        setSignatureFile(null);
        setRemoveProfilePhoto(false);
        setRemovePassportPhoto(false);
        setRemoveSignature(false);
    };

    useEffect(() => {
        if (!isOpen || !member) {
            setEditing(false);
            setPreview(null);
            return;
        }
        resetEditForm(member);
        const cached = canViewPortSafety ? getCachedPortSafetyAccount(member.id) : null;
        const loginId = cached?.loginId ?? "";
        const password = cached?.password ?? "";
        setSavedPortSafetyLoginId(loginId);
        setSavedPortSafetyPassword(password);
        setPortSafetyLoginId(loginId);
        setPortSafetyPassword(password);
        setPortSafetyMemberId(canViewPortSafety ? member.id : null);
        setShowPortSafetyPassword(false);
        setEditing(!!startInEdit && canEdit);
        // 구성원이 바뀔 때만 폼을 다시 채운다. 포털 계정은 아래 조회 effect에서 넣는다.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, member?.id, startInEdit, canEdit, canViewPortSafety]);

    useEffect(() => {
        if (!isOpen || !member || !canViewPortSafety) {
            setSavedPortSafetyLoginId("");
            setSavedPortSafetyPassword("");
            setPortSafetyLoginId("");
            setPortSafetyPassword("");
            setPortSafetyMemberId(null);
            setShowPortSafetyPassword(false);
            return;
        }

        const applyAccount = (loginId: string, password: string) => {
            setSavedPortSafetyLoginId(loginId);
            setSavedPortSafetyPassword(password);
            setPortSafetyLoginId(loginId);
            setPortSafetyPassword(password);
            setPortSafetyMemberId(member.id);
        };

        const cached = getCachedPortSafetyAccount(member.id);
        if (cached) {
            applyAccount(cached.loginId, cached.password);
            setShowPortSafetyPassword(false);
            return;
        }

        let cancelled = false;
        applyAccount("", "");
        setShowPortSafetyPassword(false);
        prefetchPortSafetyAccounts()
            .catch(() => {})
            .then(() => (cancelled ? null : getPortSafetyAccount(member.id)))
            .then((account) => {
                if (cancelled || !account) return;
                applyAccount(account.loginId, account.password);
            })
            .catch((error: any) => {
                if (cancelled) return;
                applyAccount("", "");
                showError(error?.message || "항만안전교육 포털 계정을 불러오지 못했습니다.");
            });

        return () => {
            cancelled = true;
        };
    }, [isOpen, member?.id, canViewPortSafety, showError]);

    useEffect(() => {
        if (!isOpen) return;
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || preview) return;
            if (editing) {
                setEditing(false);
                return;
            }
            onClose();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = prev;
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [isOpen, onClose, preview, editing]);

    const openPreview = (url: string | null, fileName: string, mime?: string) => {
        if (!url) return;
        setPreview({
            url,
            fileName,
            fileType: isPdfFile(fileName, mime) ? "application/pdf" : mime || "image/*",
        });
    };

    const handleDownload = async (bucket: string, path: string, fileName: string, fallback: string) => {
        try {
            await downloadStorageFile(bucket, path, fileName || fallback);
        } catch (error: any) {
            showError(error?.message || "파일 다운로드에 실패했습니다.");
        }
    };

    const beginEdit = () => {
        if (!member || !canEdit) return;
        resetEditForm(member);
        setPortSafetyLoginId(savedPortSafetyLoginId);
        setPortSafetyPassword(savedPortSafetyPassword);
        setEditing(true);
    };

    const handleSave = async () => {
        if (!member || saving) return;
        setSaving(true);
        try {
            const ok = await onSave({
                name: name.trim(),
                email: email.trim(),
                phone: phone.trim(),
                address: address.trim(),
                team,
                position,
                joinDate,
                birthDate,
                passportLastName: passportLastName.trim().toUpperCase(),
                passportFirstName: passportFirstName.trim().toUpperCase(),
                passportNo: passportNo.trim().toUpperCase(),
                passportExpiry,
                portSafetyLoginId: portSafetyLoginId.trim(),
                portSafetyPassword,
                profilePhotoFile,
                passportPhotoFile,
                signatureFile,
                removeProfilePhoto: removeProfilePhoto && !profilePhotoFile,
                removePassportPhoto: removePassportPhoto && !passportPhotoFile,
                removeSignature: removeSignature && !signatureFile,
            });
            if (ok) {
                if (canViewPortSafety) {
                    try {
                        const account = getCachedPortSafetyAccount(member.id) ?? (await getPortSafetyAccount(member.id));
                        setSavedPortSafetyLoginId(account.loginId);
                        setSavedPortSafetyPassword(account.password);
                        setPortSafetyLoginId(account.loginId);
                        setPortSafetyPassword(account.password);
                        setPortSafetyMemberId(member.id);
                    } catch {
                        setSavedPortSafetyLoginId(portSafetyLoginId.trim());
                        setSavedPortSafetyPassword(portSafetyPassword);
                        setPortSafetyMemberId(member.id);
                    }
                }
                setShowPortSafetyPassword(false);
                setEditing(false);
            }
        } finally {
            setSaving(false);
        }
    };

    if (!member) return null;

    const cachedPortSafetyAccount =
        canViewPortSafety ? getCachedPortSafetyAccount(member.id) : null;
    const viewPortSafetyLoginId = cachedPortSafetyAccount
        ? cachedPortSafetyAccount.loginId
        : portSafetyMemberId === member.id
          ? savedPortSafetyLoginId
          : "";
    const viewPortSafetyPassword = cachedPortSafetyAccount
        ? cachedPortSafetyAccount.password
        : portSafetyMemberId === member.id
          ? savedPortSafetyPassword
          : "";

    const teamRole = [member.team, member.role].filter(Boolean).join(" · ") || "—";
    const expiryLabel = isoToDots(member.passportExpiryISO, member.passportExpiry);
    const hasExpiry = expiryLabel !== "—";
    const expiryISO = member.passportExpiryISO || yymmddToISO(member.passportExpiry);
    const expiryDday = hasExpiry ? getPassportExpiryDdayInfo(expiryISO) : null;
    const expiryDdayColor =
        expiryDday?.status === "expired"
            ? "red-500"
            : expiryDday?.status === "soon"
              ? "orange-500"
              : "green-500";
    const currentYear = new Date().getFullYear();

    const passportHasFile =
        !!passportPhotoFile ||
        (!removePassportPhoto && !!(member.passportPhotoPath || member.passportPhotoName));
    const profileHasFile =
        !!profilePhotoFile ||
        (!removeProfilePhoto && !!(member.profilePhotoPath || member.profilePhotoName));
    const signatureHasFile =
        !!signatureFile ||
        (!removeSignature && !!(member.signaturePath || member.signatureName));

    return createPortal(
        <>
            {isOpen && (
                <button
                    type="button"
                    className="fixed inset-0 z-[9998] bg-black/20 md:hidden"
                    aria-label="상세 닫기"
                    onClick={onClose}
                />
            )}
            <aside
                className={`fixed inset-y-0 right-0 z-[9999] flex h-screen w-full max-w-[100vw] flex-col border-l border-gray-200 bg-[#F7F8FA] shadow-2xl transition-transform duration-300 ease-in-out sm:w-[600px] ${
                    isOpen ? "translate-x-0" : "translate-x-full"
                }`}
                aria-hidden={!isOpen}
            >
                <div className="flex shrink-0 items-center justify-between border-b border-gray-200 bg-white px-5 py-4">
                    <div className="flex items-center gap-2">
                        <span className="h-4 w-[3px] rounded-full bg-[#F04438]" />
                        <h2 className="text-[18px] font-semibold text-gray-900">
                            {editing ? "구성원 정보 수정" : "구성원 상세정보"}
                        </h2>
                    </div>
                    <div className="flex items-center gap-1">
                        {canEdit && !editing && (
                            <button
                                type="button"
                                onClick={beginEdit}
                                className="flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100"
                                aria-label="정보 수정"
                            >
                                <IconEdit className="h-5 w-5" />
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100"
                            aria-label="닫기"
                        >
                            <IconClose className="h-5 w-5" />
                        </button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-5">
                    <div className="mb-4 flex items-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3">
                        <Avatar email={member.avatarEmail} size={48} position={editing ? position || member.role : member.role} />
                        <div className="min-w-0 flex-1">
                            <div className="truncate text-[20px] font-bold text-gray-900">
                                {dash(editing ? name || member.name : member.name)}
                            </div>
                            <div className="mt-1 inline-flex rounded-full bg-[#F5F6F8] px-2.5 py-0.5 text-[12px] text-gray-500">
                                {editing
                                    ? [team, position].filter(Boolean).join(" · ") || "—"
                                    : teamRole}
                            </div>
                        </div>
                    </div>

                    {!editing ? (
                        <>
                            <section className="mb-3 rounded-2xl border border-gray-200 bg-white p-4">
                                <SectionTitle>기본 정보</SectionTitle>
                                <div className="flex flex-col gap-2">
                                    <div className="grid grid-cols-2 gap-2">
                                        <InfoCell
                                            label="이름"
                                            value={dash(member.name)}
                                            className="min-h-[50px]"
                                            wrap="nowrap"
                                        />
                                        <InfoCell
                                            label="아이디"
                                            value={dash(member.username)}
                                            className="min-h-[50px]"
                                            wrap="nowrap"
                                        />
                                        <InfoCell
                                            label="팀 구분"
                                            value={dash(member.team)}
                                            className="min-h-[50px]"
                                            wrap="nowrap"
                                        />
                                        <InfoCell
                                            label="직급"
                                            value={dash(member.role)}
                                            className="min-h-[50px]"
                                            wrap="nowrap"
                                        />
                                        <InfoCell
                                            label="입사일"
                                            value={yymmddToDots(member.joinDate)}
                                            className="min-h-[50px]"
                                            wrap="nowrap"
                                        />
                                        <InfoCell
                                            label="생년월일"
                                            value={yymmddToDots(member.birth)}
                                            className="min-h-[50px]"
                                            wrap="nowrap"
                                        />
                                    </div>
                                    <InfoCell
                                        label="이메일"
                                        value={dash(member.email)}
                                        copyValue={member.email}
                                        className="min-h-[50px]"
                                        wrap="email"
                                    />
                                    <InfoCell
                                        label="전화번호"
                                        value={dash(member.phone)}
                                        copyValue={member.phone}
                                        className="min-h-[50px]"
                                        wrap="nowrap"
                                    />
                                    <InfoCell
                                        label="주소"
                                        value={dash(member.address1 || member.address2)}
                                        copyValue={member.address1 || member.address2}
                                        className="min-h-[50px]"
                                        wrap="address"
                                    />
                                </div>
                            </section>

                            <section className="mb-3 rounded-2xl border border-gray-200 bg-white p-4">
                                <SectionTitle>여권 정보</SectionTitle>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <InfoCell label="영문 성" value={dash(member.passportLastName)} />
                                    <InfoCell label="영문 이름" value={dash(member.passportFirstName)} />
                                    <InfoCell
                                        label="여권 번호"
                                        value={dash(member.passportNo)}
                                        copyValue={member.passportNo}
                                    />
                                    <InfoCell
                                        label="만료 기간"
                                        value={
                                            hasExpiry ? (
                                                <>
                                                    <span className="rounded-md bg-red-50 px-2 py-0.5 text-[12px] font-semibold text-red-600">
                                                        {expiryLabel}
                                                    </span>
                                                    {expiryDday && (
                                                        <Chip color={expiryDdayColor} variant="solid" size="sm">
                                                            {expiryDday.label}
                                                        </Chip>
                                                    )}
                                                </>
                                            ) : (
                                                "—"
                                            )
                                        }
                                    />
                                </div>
                            </section>

                            {canViewPortSafety && (
                                <section className="mb-3 rounded-2xl border border-gray-200 bg-white p-4">
                                    <SectionTitle>항만안전교육</SectionTitle>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        <InfoCell
                                            label="포털 ID"
                                            value={dash(viewPortSafetyLoginId)}
                                            copyValue={viewPortSafetyLoginId}
                                        />
                                        <InfoCell
                                            label="비밀번호"
                                            copyValue={viewPortSafetyPassword}
                                            value={
                                                viewPortSafetyPassword ? (
                                                    <span className="inline-flex items-center gap-2">
                                                        <span>{showPortSafetyPassword ? viewPortSafetyPassword : "••••••••"}</span>
                                                        <button
                                                            type="button"
                                                            className="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100"
                                                            onClick={() => setShowPortSafetyPassword((prev) => !prev)}
                                                            aria-label={showPortSafetyPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
                                                        >
                                                            {showPortSafetyPassword ? (
                                                                <IconEyeOff className="h-4 w-4" />
                                                            ) : (
                                                                <IconEye className="h-4 w-4" />
                                                            )}
                                                        </button>
                                                    </span>
                                                ) : (
                                                    "—"
                                                )
                                            }
                                        />
                                    </div>
                                </section>
                            )}

                            <section className="rounded-2xl border border-gray-200 bg-white p-4">
                                <SectionTitle>첨부파일</SectionTitle>
                                <div className="flex flex-col gap-2.5">
                                    <AttachmentCard
                                        title="여권사진"
                                        fileName={canViewFiles ? member.passportPhotoName : ""}
                                        kind="passport"
                                        file={passportFile}
                                        canAct={canViewFiles && !!(member.passportPhotoBucket && member.passportPhotoPath)}
                                        onPreview={() =>
                                            openPreview(passportFile.url, member.passportPhotoName || "여권사진", passportFile.mime)
                                        }
                                        onDownload={() =>
                                            handleDownload(
                                                member.passportPhotoBucket,
                                                member.passportPhotoPath,
                                                member.passportPhotoName,
                                                "passport-photo"
                                            )
                                        }
                                    />
                                    <AttachmentCard
                                        title="증명사진"
                                        fileName={canViewFiles ? member.profilePhotoName : ""}
                                        kind="profile"
                                        file={profileFile}
                                        canAct={canViewFiles && !!(member.profilePhotoBucket && member.profilePhotoPath)}
                                        onPreview={() =>
                                            openPreview(profileFile.url, member.profilePhotoName || "증명사진", profileFile.mime)
                                        }
                                        onDownload={() =>
                                            handleDownload(
                                                member.profilePhotoBucket,
                                                member.profilePhotoPath,
                                                member.profilePhotoName,
                                                "profile-photo"
                                            )
                                        }
                                    />
                                    <AttachmentCard
                                        title="서명"
                                        fileName={canViewFiles ? member.signatureName : ""}
                                        kind="signature"
                                        file={signatureFileState}
                                        canAct={canViewFiles && !!(member.signatureBucket && member.signaturePath)}
                                        onPreview={() =>
                                            openPreview(signatureFileState.url, member.signatureName || "서명", signatureFileState.mime)
                                        }
                                        onDownload={() =>
                                            handleDownload(
                                                member.signatureBucket,
                                                member.signaturePath,
                                                member.signatureName,
                                                "signature"
                                            )
                                        }
                                    />
                                </div>
                            </section>
                        </>
                    ) : (
                        <>
                            <section className="mb-3 rounded-2xl border border-gray-200 bg-white p-4">
                                <SectionTitle>기본 정보</SectionTitle>
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Input
                                        label="이름"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={name}
                                        onChange={setName}
                                    />
                                    <Input
                                        label="아이디"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={member.username}
                                        disabled
                                        inputClassName="bg-gray-50 text-gray-500"
                                    />
                                    <Select
                                        label="팀 구분"
                                        fullWidth
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={team}
                                        onChange={setTeam}
                                        disabled={!canEditTeamPosition}
                                        options={TEAM_OPTIONS}
                                        placeholder="팀 선택"
                                    />
                                    <Select
                                        label="직급"
                                        fullWidth
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={position}
                                        onChange={setPosition}
                                        disabled={!canEditTeamPosition}
                                        options={POSITION_OPTIONS}
                                        placeholder="직급 선택"
                                    />
                                    <Input
                                        label="이메일"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={email}
                                        onChange={setEmail}
                                    />
                                    <Input
                                        label="전화번호"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={phone}
                                        onChange={setPhone}
                                    />
                                    <div className="sm:col-span-2">
                                        <Input
                                            label="주소"
                                            labelClassName="text-[12px] font-medium text-gray-900"
                                            value={address}
                                            onChange={setAddress}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-2 block text-[12px] font-medium text-gray-900">입사일</label>
                                        <DatePicker
                                            value={joinDate}
                                            onChange={setJoinDate}
                                            displayFormat="dot"
                                            className="w-full"
                                            maxYear={currentYear}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-2 block text-[12px] font-medium text-gray-900">생년월일</label>
                                        <DatePicker
                                            value={birthDate}
                                            onChange={setBirthDate}
                                            displayFormat="dot"
                                            className="w-full"
                                            maxYear={currentYear}
                                        />
                                    </div>
                                </div>
                            </section>

                            <section className="mb-3 rounded-2xl border border-gray-200 bg-white p-4">
                                <SectionTitle>여권 정보</SectionTitle>
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Input
                                        label="영문 성"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={passportLastName}
                                        onChange={(v) => setPassportLastName(v.toUpperCase())}
                                    />
                                    <Input
                                        label="영문 이름"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={passportFirstName}
                                        onChange={(v) => setPassportFirstName(v.toUpperCase())}
                                    />
                                    <Input
                                        label="여권 번호"
                                        labelClassName="text-[12px] font-medium text-gray-900"
                                        value={passportNo}
                                        onChange={(v) => setPassportNo(v.toUpperCase())}
                                    />
                                    <div>
                                        <label className="mb-2 block text-[12px] font-medium text-gray-900">만료 기간</label>
                                        <DatePicker
                                            value={passportExpiry}
                                            onChange={setPassportExpiry}
                                            displayFormat="dot"
                                            className="w-full"
                                            minYear={currentYear - 1}
                                            maxYear={currentYear + 20}
                                        />
                                    </div>
                                </div>
                            </section>

                            {canViewPortSafety && (
                                <section className="mb-3 rounded-2xl border border-gray-200 bg-white p-4">
                                    <SectionTitle>항만안전교육</SectionTitle>
                                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                        <Input
                                            label="포털 ID"
                                            labelClassName="text-[12px] font-medium text-gray-900"
                                            value={portSafetyLoginId}
                                            onChange={setPortSafetyLoginId}
                                        />
                                        <Input
                                            label="비밀번호"
                                            labelClassName="text-[12px] font-medium text-gray-900"
                                            type={showPortSafetyPassword ? "text" : "password"}
                                            value={portSafetyPassword}
                                            onChange={setPortSafetyPassword}
                                            autoComplete="new-password"
                                            icon={
                                                showPortSafetyPassword ? (
                                                    <IconEyeOff className="h-4 w-4" />
                                                ) : (
                                                    <IconEye className="h-4 w-4" />
                                                )
                                            }
                                            iconClickable
                                            onIconClick={() => setShowPortSafetyPassword((prev) => !prev)}
                                            iconAriaLabel={showPortSafetyPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
                                        />
                                    </div>
                                </section>
                            )}

                            <section className="rounded-2xl border border-gray-200 bg-white p-4">
                                <SectionTitle>첨부파일</SectionTitle>
                                <div className="flex flex-col gap-2.5">
                                    <EditAttachmentCard
                                        title="여권사진"
                                        kind="passport"
                                        accept="image/*,.pdf"
                                        fileName={passportPhotoFile?.name || (!removePassportPhoto ? member.passportPhotoName : "")}
                                        previewUrl={localPassportUrl || (!removePassportPhoto ? passportFile.url : null)}
                                        mime={passportPhotoFile?.type || passportFile.mime}
                                        size={passportPhotoFile?.size ?? (!removePassportPhoto ? passportFile.size : null)}
                                        hasFile={passportHasFile}
                                        onSelect={(file) => {
                                            setPassportPhotoFile(file);
                                            if (file) setRemovePassportPhoto(false);
                                        }}
                                        onRemove={() => {
                                            if (passportPhotoFile) {
                                                setPassportPhotoFile(null);
                                                return;
                                            }
                                            setRemovePassportPhoto(true);
                                        }}
                                    />
                                    <EditAttachmentCard
                                        title="증명사진"
                                        kind="profile"
                                        accept="image/*"
                                        fileName={profilePhotoFile?.name || (!removeProfilePhoto ? member.profilePhotoName : "")}
                                        previewUrl={localProfileUrl || (!removeProfilePhoto ? profileFile.url : null)}
                                        mime={profilePhotoFile?.type || profileFile.mime}
                                        size={profilePhotoFile?.size ?? (!removeProfilePhoto ? profileFile.size : null)}
                                        hasFile={profileHasFile}
                                        onSelect={(file) => {
                                            setProfilePhotoFile(file);
                                            if (file) setRemoveProfilePhoto(false);
                                        }}
                                        onRemove={() => {
                                            if (profilePhotoFile) {
                                                setProfilePhotoFile(null);
                                                return;
                                            }
                                            setRemoveProfilePhoto(true);
                                        }}
                                    />
                                    <EditAttachmentCard
                                        title="서명"
                                        kind="signature"
                                        accept="image/*"
                                        fileName={signatureFile?.name || (!removeSignature ? member.signatureName : "")}
                                        previewUrl={localSignatureUrl || (!removeSignature ? signatureFileState.url : null)}
                                        mime={signatureFile?.type || signatureFileState.mime}
                                        size={signatureFile?.size ?? (!removeSignature ? signatureFileState.size : null)}
                                        hasFile={signatureHasFile}
                                        onSelect={(file) => {
                                            setSignatureFile(file);
                                            if (file) setRemoveSignature(false);
                                        }}
                                        onRemove={() => {
                                            if (signatureFile) {
                                                setSignatureFile(null);
                                                return;
                                            }
                                            setRemoveSignature(true);
                                        }}
                                    />
                                </div>
                            </section>
                        </>
                    )}
                </div>

                {editing && (
                    <div className="flex shrink-0 gap-2 border-t border-gray-200 bg-white px-5 py-4">
                        <Button
                            type="button"
                            variant="outline"
                            size="lg"
                            className="flex-1"
                            onClick={() => {
                                setPortSafetyLoginId(savedPortSafetyLoginId);
                                setPortSafetyPassword(savedPortSafetyPassword);
                                setShowPortSafetyPassword(false);
                                setEditing(false);
                            }}
                            disabled={saving}
                        >
                            취소
                        </Button>
                        <Button
                            type="button"
                            variant="primary"
                            size="lg"
                            className="flex-[1.4]"
                            onClick={handleSave}
                            loading={saving}
                        >
                            수정 완료
                        </Button>
                    </div>
                )}
            </aside>

            <ImagePreviewModal
                isOpen={!!preview}
                onClose={() => setPreview(null)}
                imageSrc={preview?.url ?? null}
                fileName={preview?.fileName}
                fileType={preview?.fileType}
                zIndex={10020}
            />
        </>,
        document.body
    );
}
