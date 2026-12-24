// src/components/modals/AddMemberModal.tsx
import { useState, useEffect, useRef } from "react";
import BaseModal from "../ui/BaseModal";
import Button from "../common/Button";
import DatePicker from "../ui/DatePicker";
import Input from "../common/Input";
import Select from "../common/Select";
import Avatar from "../common/Avatar";
import { IconTrash } from "../icons/Icons";
import { useToast } from "../ui/ToastProvider";
import {
    createSignedUrl as createStorageSignedUrl,
    downloadFile,
} from "../../lib/fileStorage";

type Props = {
    isOpen: boolean;
    onClose: () => void;
    member?: any;
    /** 팀 · 직급을 바꿀 수 있는지. 관리자(role = admin)만 true. */
    canEditTeamPosition?: boolean;
    onSubmit?: (payload: {
        selectedMember: string;
        joinDate: string;
        birthDate: string;
        emailPrefix: string;
        phone: string;
        address: string;
        team: string;
        position: string;
        passportLastName: string;
        passportFirstName: string;
        passportNo: string;
        passportExpiry: string; // YYMMDD (예: 251227)
        profilePhotoFile?: File | null;
        passportPhotoFile?: File | null;
        signatureFile?: File | null;
        removeProfilePhoto?: boolean;
        removePassportPhoto?: boolean;
        removeSignature?: boolean;
    }) => void;
};

type AttachmentKind = "passport" | "profile" | "signature";

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

const isImageName = (name?: string | null) => IMAGE_EXT.test(name || "");
const isPdfName = (name?: string | null) => /\.pdf$/i.test(name || "");
const isImageFile = (file?: File | null) =>
    !!file && (file.type.startsWith("image/") || isImageName(file.name));

const triggerBrowserDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || "download";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
};

function PdfThumbIcon() {
    return (
        <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <path
                d="M10 3.5h11.2L28 10.3V30.5A2 2 0 0 1 26 32.5H10A2 2 0 0 1 8 30.5V5.5A2 2 0 0 1 10 3.5Z"
                fill="#F04438"
            />
            <path d="M21.2 3.5V9.2A1.3 1.3 0 0 0 22.5 10.5H28L21.2 3.5Z" fill="#FDB4AE" />
            <text
                x="18"
                y="23.5"
                textAnchor="middle"
                fill="white"
                fontSize="8"
                fontWeight="700"
                fontFamily="Arial, sans-serif"
            >
                PDF
            </text>
        </svg>
    );
}

function PersonThumbIcon() {
    return (
        <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <circle cx="18" cy="13" r="6" fill="#98A2B3" />
            <path
                d="M7.5 29.5c1.4-5.2 5.4-8 10.5-8s9.1 2.8 10.5 8"
                stroke="#98A2B3"
                strokeWidth="3.2"
                strokeLinecap="round"
            />
        </svg>
    );
}

function SignatureThumbIcon() {
    return (
        <svg width="40" height="24" viewBox="0 0 40 24" fill="none" aria-hidden="true">
            <path
                d="M3 16c4.2-8.4 7.4-9.6 9.2-4.2 1.2 3.6 2.4 4.4 4.8.6 2.2-3.5 4-4.4 6.4-1.2 1.6 2.1 3.2 2.4 5.4.4 2.4-2.2 5.4-2.6 8.2.2"
                stroke="#98A2B3"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

function MemberAttachmentCard({
    title,
    fileName,
    hasFile,
    previewUrl,
    kind,
    accept,
    onSelect,
    onRemove,
    onDownload,
    downloading = false,
}: {
    title: string;
    fileName: string;
    hasFile: boolean;
    previewUrl: string | null;
    kind: AttachmentKind;
    accept?: string;
    onSelect: (file: File | null) => void;
    onRemove: () => void;
    onDownload?: () => void;
    downloading?: boolean;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const showImage = !!previewUrl;
    const showPdf = hasFile && !showImage && (kind === "passport" || isPdfName(fileName));
    const canDownload = hasFile && !!onDownload;

    const thumbBg = showPdf ? "bg-[#FDECEE]" : "bg-[#F2F4F7]";

    return (
        <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white px-3 py-3">
            <div
                className={`flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl ${thumbBg}`}
            >
                {showImage ? (
                    <img
                        src={previewUrl}
                        alt={`${title} 미리보기`}
                        className={`h-full w-full ${kind === "signature" ? "object-contain bg-white p-1" : "object-cover"}`}
                    />
                ) : showPdf ? (
                    <PdfThumbIcon />
                ) : kind === "profile" ? (
                    <PersonThumbIcon />
                ) : kind === "signature" ? (
                    <SignatureThumbIcon />
                ) : (
                    <PdfThumbIcon />
                )}
            </div>

            <div className="min-w-0 flex-1 border-l border-gray-200 pl-3">
                <div className="text-[15px] font-semibold text-gray-900">{title}</div>
                {canDownload ? (
                    <button
                        type="button"
                        onClick={onDownload}
                        disabled={downloading}
                        title="다운로드"
                        className="mt-0.5 block max-w-full cursor-pointer truncate text-left text-[13px] text-gray-500 transition-colors hover:text-gray-900 hover:underline disabled:cursor-wait disabled:opacity-60"
                    >
                        {fileName || "파일 등록됨"}
                    </button>
                ) : (
                    <div className="mt-0.5 truncate text-[13px] text-gray-500">
                        {hasFile ? fileName || "파일 등록됨" : "현재 파일 없음"}
                    </div>
                )}
                {hasFile && (
                    <div className="mt-1 flex items-center gap-1.5 text-[12px] text-gray-600">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        등록됨
                    </div>
                )}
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
                    className="h-8 min-w-[56px] rounded-lg !border-[#F04438] !bg-white px-3 text-[13px] font-medium !text-[#F04438] hover:!bg-red-50"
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

export default function AddMemberModal({
    isOpen,
    onClose,
    member,
    canEditTeamPosition = true,
    onSubmit,
}: Props) {
    const { showSuccess, showError } = useToast();
    const [joinDate, setJoinDate] = useState("");
    const [downloadingKind, setDownloadingKind] = useState<AttachmentKind | null>(null);
    const [birthDate, setBirthDate] = useState("");
    const [emailPrefix, setEmailPrefix] = useState("");
    const [phone, setPhone] = useState("");
    const [address, setAddress] = useState("");

    const [team, setTeam] = useState("");
    const [position, setPosition] = useState("");

    const [passportLastName, setPassportLastName] = useState("");
    const [passportFirstName, setPassportFirstName] = useState("");
    const [passportNo, setPassportNo] = useState("");
    const [passportExpiry, setPassportExpiry] = useState("");
    const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
    const [passportPhotoFile, setPassportPhotoFile] = useState<File | null>(null);
    const [signatureFile, setSignatureFile] = useState<File | null>(null);
    const [removeProfilePhoto, setRemoveProfilePhoto] = useState(false);
    const [removePassportPhoto, setRemovePassportPhoto] = useState(false);
    const [removeSignature, setRemoveSignature] = useState(false);
    const [profilePhotoUrl, setProfilePhotoUrl] = useState<string | null>(null);
    const [passportPhotoUrl, setPassportPhotoUrl] = useState<string | null>(null);
    const [signatureUrl, setSignatureUrl] = useState<string | null>(null);

    const passportPhotoName =
        passportPhotoFile?.name ||
        (!removePassportPhoto ? member?.passportPhotoName : "") ||
        "";
    const profilePhotoName =
        profilePhotoFile?.name ||
        (!removeProfilePhoto ? member?.profilePhotoName : "") ||
        "";
    const signatureName =
        signatureFile?.name ||
        (!removeSignature ? member?.signatureName : "") ||
        "";

    const hasPassportPhoto =
        !!passportPhotoFile ||
        (!removePassportPhoto && !!(member?.passportPhotoPath || member?.passportPhotoName));
    const hasProfilePhoto =
        !!profilePhotoFile ||
        (!removeProfilePhoto && !!(member?.profilePhotoPath || member?.profilePhotoName));
    const hasSignature =
        !!signatureFile ||
        (!removeSignature && !!(member?.signaturePath || member?.signatureName));

    const normalizeDateForPicker = (v?: string | null) => {
        const s = (v || "").trim();
        if (!s) return "";

        // 이미 ISO면 그대로
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

        // "YYYY. MM. DD." -> ISO
        const dot = s.match(/^(\d{4})\.\s?(\d{1,2})\.\s?(\d{1,2})\.?$/);
        if (dot) {
            const y = dot[1];
            const m = String(dot[2]).padStart(2, "0");
            const d = String(dot[3]).padStart(2, "0");
            return `${y}-${m}-${d}`;
        }

        // YYMMDD -> ISO(세기 자동판별: 현재 연도 기준)
        if (/^\d{6}$/.test(s)) {
            const yy = parseInt(s.slice(0, 2), 10);
            const mm = s.slice(2, 4);
            const dd = s.slice(4, 6);

            const nowYY = new Date().getFullYear() % 100;
            const century = yy > nowYY ? 1900 : 2000;

            const yyyy = String(century + yy);
            return `${yyyy}-${mm}-${dd}`;
        }

        // YYYYMMDD -> ISO
        if (/^\d{8}$/.test(s)) {
            const y = s.slice(0, 4);
            const m = s.slice(4, 6);
            const d = s.slice(6, 8);
            return `${y}-${m}-${d}`;
        }

        // 그 외는 빈값 처리( NaN 방지 )
        return "";
    };

    useEffect(() => {
        if (member) {
            setJoinDate(normalizeDateForPicker(member.joinDate));
            setBirthDate(normalizeDateForPicker(member.birth));
            setEmailPrefix(member.email || "");
            setPhone(member.phone || "");
            setAddress(member.address1 || "");
            setTeam(member.team || "");
            setPosition(member.role || "");
            setPassportLastName(member.passportLastName || "");
            setPassportFirstName(member.passportFirstName || "");
            setPassportNo(member.passportNo || "");
            setPassportExpiry(member.passportExpiry || "");
            setProfilePhotoFile(null);
            setPassportPhotoFile(null);
            setSignatureFile(null);
            setRemoveProfilePhoto(false);
            setRemovePassportPhoto(false);
            setRemoveSignature(false);
        } else {
            setJoinDate("");
            setBirthDate("");
            setEmailPrefix("");
            setPhone("");
            setAddress("");
            setTeam("");
            setPosition("");
            setPassportLastName("");
            setPassportFirstName("");
            setPassportNo("");
            setPassportExpiry("");
            setProfilePhotoFile(null);
            setPassportPhotoFile(null);
            setSignatureFile(null);
            setRemoveProfilePhoto(false);
            setRemovePassportPhoto(false);
            setRemoveSignature(false);
        }
    }, [member, isOpen]);

    // 여권사진 썸네일 URL 관리
    useEffect(() => {
        let objectUrl: string | null = null;
        let cancelled = false;

        const loadThumbnail = async () => {
            if (passportPhotoFile) {
                if (isImageFile(passportPhotoFile)) {
                    objectUrl = URL.createObjectURL(passportPhotoFile);
                    setPassportPhotoUrl(objectUrl);
                } else {
                    setPassportPhotoUrl(null);
                }
                return;
            }

            const existingName = member?.passportPhotoName || member?.passportPhotoPath || "";
            if (
                !removePassportPhoto &&
                member?.passportPhotoBucket &&
                member?.passportPhotoPath &&
                isImageName(existingName)
            ) {
                try {
                    const signedUrl = await createStorageSignedUrl(
                        member.passportPhotoBucket,
                        member.passportPhotoPath,
                        60 * 60
                    );
                    if (!cancelled) setPassportPhotoUrl(signedUrl);
                } catch (error) {
                    console.error("여권사진 URL 로드 실패:", error);
                    if (!cancelled) setPassportPhotoUrl(null);
                }
            } else {
                setPassportPhotoUrl(null);
            }
        };

        loadThumbnail();

        return () => {
            cancelled = true;
            if (objectUrl) {
                URL.revokeObjectURL(objectUrl);
            }
        };
    }, [
        passportPhotoFile,
        removePassportPhoto,
        member?.passportPhotoBucket,
        member?.passportPhotoPath,
        member?.passportPhotoName,
    ]);

    // 증명사진 썸네일 URL 관리
    useEffect(() => {
        let objectUrl: string | null = null;
        let cancelled = false;

        const loadThumbnail = async () => {
            if (profilePhotoFile) {
                objectUrl = URL.createObjectURL(profilePhotoFile);
                setProfilePhotoUrl(objectUrl);
                return;
            }

            if (
                !removeProfilePhoto &&
                member?.profilePhotoBucket &&
                member?.profilePhotoPath
            ) {
                try {
                    const signedUrl = await createStorageSignedUrl(
                        member.profilePhotoBucket,
                        member.profilePhotoPath,
                        60 * 60
                    );
                    if (!cancelled) setProfilePhotoUrl(signedUrl);
                } catch (error) {
                    console.error("증명사진 URL 로드 실패:", error);
                    if (!cancelled) setProfilePhotoUrl(null);
                }
            } else {
                setProfilePhotoUrl(null);
            }
        };

        loadThumbnail();

        return () => {
            cancelled = true;
            if (objectUrl) {
                URL.revokeObjectURL(objectUrl);
            }
        };
    }, [
        profilePhotoFile,
        removeProfilePhoto,
        member?.profilePhotoBucket,
        member?.profilePhotoPath,
    ]);

    // 서명 썸네일 URL 관리
    useEffect(() => {
        let objectUrl: string | null = null;
        let cancelled = false;

        const loadThumbnail = async () => {
            if (signatureFile) {
                objectUrl = URL.createObjectURL(signatureFile);
                setSignatureUrl(objectUrl);
                return;
            }

            if (!removeSignature && member?.signatureBucket && member?.signaturePath) {
                try {
                    const signedUrl = await createStorageSignedUrl(
                        member.signatureBucket,
                        member.signaturePath,
                        60 * 60
                    );
                    if (!cancelled) setSignatureUrl(signedUrl);
                } catch (error) {
                    console.error("서명 URL 로드 실패:", error);
                    if (!cancelled) setSignatureUrl(null);
                }
            } else {
                setSignatureUrl(null);
            }
        };

        loadThumbnail();

        return () => {
            cancelled = true;
            if (objectUrl) {
                URL.revokeObjectURL(objectUrl);
            }
        };
    }, [signatureFile, removeSignature, member?.signatureBucket, member?.signaturePath]);

    const downloadAttachment = async ({
        kind,
        localFile,
        bucket,
        path,
        fileName,
        fallbackName,
    }: {
        kind: AttachmentKind;
        localFile: File | null;
        bucket?: string;
        path?: string;
        fileName: string;
        fallbackName: string;
    }) => {
        if (downloadingKind) return;
        setDownloadingKind(kind);
        try {
            if (localFile) {
                triggerBrowserDownload(localFile, localFile.name || fallbackName);
            } else if (bucket && path) {
                const blob = await downloadFile(bucket, path);
                triggerBrowserDownload(blob, fileName || fallbackName);
            } else {
                throw new Error("다운로드할 파일이 없습니다.");
            }
            showSuccess("다운로드되었습니다.");
        } catch (error: any) {
            showError(error?.message || "파일 다운로드에 실패했습니다.");
        } finally {
            setDownloadingKind(null);
        }
    };

    const handleSubmit = () => {
        const payload = {
            selectedMember: member?.name || "",
            joinDate,
            birthDate,
            emailPrefix,
            phone,
            address,
            team,
            position,
            passportLastName,
            passportFirstName,
            passportNo,
            passportExpiry,
            profilePhotoFile,
            passportPhotoFile,
            signatureFile,
            removeProfilePhoto: removeProfilePhoto && !profilePhotoFile,
            removePassportPhoto: removePassportPhoto && !passportPhotoFile,
            removeSignature: removeSignature && !signatureFile,
        };
        onSubmit?.(payload);
        onClose();
    };

    return (
        <BaseModal
            isOpen={isOpen}
            onClose={onClose}
            title="구성원 정보 수정"
            maxWidth="max-w-[540px]"
            footer={
                <Button
                    variant="primary"
                    size="lg"
                    fullWidth
                    onClick={handleSubmit}
                >
                    수정 완료
                </Button>
            }
        >
            <div className="max-h-[480px] overflow-y-auto pr-2">
                {/* 수정 중인 구성원 표시 */}
                {member && (
                    <div className="p-4 rounded-2xl border border-blue-100 bg-blue-50/50 flex items-center gap-3">
                        <Avatar email={member.email} size={40} position={member.role} />
                        <div>
                            <div className="text-[14px] font-bold text-gray-900">
                                {member.name}
                            </div>
                            <div className="text-[12px] text-gray-500">
                                {member.username} · {member.role}
                            </div>
                        </div>
                    </div>
                )}

                {/* 기본 정보 */}
                <div className="mt-4">
                    <div className="text-[14px] font-semibold text-gray-900 mb-3">
                        기본 정보
                    </div>

                    {/* 입사일 */}
                    <div className="mb-3">
                        <label className="text-[12px] font-medium text-gray-900 block mb-2">
                            입사일
                        </label>
                        <DatePicker
                            value={joinDate}
                            onChange={setJoinDate}
                            placeholder="년도. 월. 일."
                            className="w-full"
                        />
                    </div>

                    {/* 생년월일 */}
                    <div className="mb-3">
                        <label className="text-[12px] font-medium text-gray-900 block mb-2">
                            생년월일
                        </label>
                        <DatePicker
                            value={birthDate}
                            onChange={setBirthDate}
                            placeholder="년도. 월. 일."
                            className="w-full"
                        />
                    </div>

                    {/* 메일 플러그 */}
                    <div className="mb-3">
                        <Input
                            label="메일 플러그"
                            labelClassName="text-[12px] font-medium text-gray-900"
                            value={emailPrefix}
                            onChange={setEmailPrefix}
                            placeholder="예) mj.kang"
                        />
                    </div>

                    {/* 전화번호 */}
                    <div className="mb-3">
                        <Input
                            label="전화번호"
                            labelClassName="text-[12px] font-medium text-gray-900"
                            value={phone}
                            onChange={setPhone}
                            placeholder="010-1234-5678"
                        />
                    </div>

                    {/* 주소 */}
                    <div className="mb-3">
                        <Input
                            label="주소"
                            labelClassName="text-[12px] font-medium text-gray-900"
                            value={address}
                            onChange={setAddress}
                            placeholder="주소"
                        />
                    </div>

                    {/* ✅ 팀 구분 */}
                    <div className="mb-3">
                        <Select
                            label="팀 구분"
                            fullWidth
                            labelClassName="text-[12px] font-medium text-gray-900"
                            value={team}
                            onChange={setTeam}
                            disabled={!canEditTeamPosition}
                            options={[
                                { value: "공무팀", label: "공무팀" },
                                { value: "공사팀", label: "공사팀" },
                            ]}
                            placeholder="팀 선택"
                        />
                    </div>

                    {/* ✅ 직급 */}
                    <div className="mb-6">
                        <Select
                            label="직급"
                            fullWidth
                            labelClassName="text-[12px] font-medium text-gray-900"
                            value={position}
                            onChange={setPosition}
                            disabled={!canEditTeamPosition}
                            options={[
                                { value: "대표", label: "대표" },
                                { value: "감사", label: "감사" },
                                { value: "부장", label: "부장" },
                                { value: "차장", label: "차장" },
                                { value: "과장", label: "과장" },
                                { value: "대리", label: "대리" },
                                { value: "주임", label: "주임" },
                                { value: "사원", label: "사원" },
                                { value: "인턴", label: "인턴" },
                            ]}
                            placeholder="직급 선택"
                        />
                    </div>

                    {/* ✅ 여권 정보 */}
                    <div className="mt-6">
                        <div className="text-[14px] font-semibold text-gray-900 mb-3">
                            여권 정보
                        </div>

                        {/* 이름 (2칸) */}
                        <div className="mb-3 grid grid-cols-2 gap-3">
                            <Input
                                label="성 (Last Name)"
                                labelClassName="text-[12px] font-medium text-gray-900"
                                value={passportLastName}
                                onChange={(v) =>
                                    setPassportLastName(v.toUpperCase())
                                }
                                placeholder="성 (Last Name)"
                            />
                            <Input
                                label="이름 (First Name)"
                                labelClassName="text-[12px] font-medium text-gray-900"
                                value={passportFirstName}
                                onChange={(v) =>
                                    setPassportFirstName(v.toUpperCase())
                                }
                                placeholder="이름 (First Name)"
                            />
                        </div>

                        {/* 여권 번호 / 만료 기간 (2칸) */}
                        <div className="grid grid-cols-2 gap-3">
                            <Input
                                label="여권 번호"
                                labelClassName="text-[12px] font-medium text-gray-900"
                                value={passportNo}
                                onChange={(v) =>
                                    setPassportNo(v.toUpperCase())
                                }
                                placeholder="예) M12345678"
                            />
                            <Input
                                label="만료 기간"
                                labelClassName="text-[12px] font-medium text-gray-900"
                                value={passportExpiry}
                                onChange={setPassportExpiry}
                                placeholder="예) 251227"
                                inputMode="numeric"
                            />
                        </div>
                    </div>

                    {/* 첨부파일 */}
                    <div className="mt-6">
                        <div className="mb-3 flex items-center gap-2">
                            <span className="h-4 w-[3px] rounded-full bg-[#F04438]" />
                            <div className="text-[14px] font-semibold text-gray-900">
                                첨부파일
                            </div>
                        </div>

                        <div className="flex flex-col gap-3">
                            <MemberAttachmentCard
                                title="여권사진"
                                fileName={passportPhotoName}
                                hasFile={hasPassportPhoto}
                                previewUrl={passportPhotoUrl}
                                kind="passport"
                                accept="image/*,.pdf"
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
                                    setPassportPhotoUrl(null);
                                }}
                                onDownload={() =>
                                    downloadAttachment({
                                        kind: "passport",
                                        localFile: passportPhotoFile,
                                        bucket: member?.passportPhotoBucket,
                                        path: member?.passportPhotoPath,
                                        fileName: passportPhotoName,
                                        fallbackName: "passport-photo",
                                    })
                                }
                                downloading={downloadingKind === "passport"}
                            />
                            <MemberAttachmentCard
                                title="증명사진"
                                fileName={profilePhotoName}
                                hasFile={hasProfilePhoto}
                                previewUrl={profilePhotoUrl}
                                kind="profile"
                                accept="image/*"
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
                                    setProfilePhotoUrl(null);
                                }}
                                onDownload={() =>
                                    downloadAttachment({
                                        kind: "profile",
                                        localFile: profilePhotoFile,
                                        bucket: member?.profilePhotoBucket,
                                        path: member?.profilePhotoPath,
                                        fileName: profilePhotoName,
                                        fallbackName: "profile-photo",
                                    })
                                }
                                downloading={downloadingKind === "profile"}
                            />
                            <MemberAttachmentCard
                                title="서명"
                                fileName={signatureName}
                                hasFile={hasSignature}
                                previewUrl={signatureUrl}
                                kind="signature"
                                accept="image/*"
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
                                    setSignatureUrl(null);
                                }}
                                onDownload={() =>
                                    downloadAttachment({
                                        kind: "signature",
                                        localFile: signatureFile,
                                        bucket: member?.signatureBucket,
                                        path: member?.signaturePath,
                                        fileName: signatureName,
                                        fallbackName: "signature",
                                    })
                                }
                                downloading={downloadingKind === "signature"}
                            />
                        </div>
                    </div>
                </div>
            </div>
        </BaseModal>
    );
}
