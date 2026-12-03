// src/pages/Report/ReportEditPage.tsx
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import Button from "../../components/common/Button";
import BasicInfoSection from "../../components/sections/BasicInfoSection";
import EducationBasicInfoSection from "../../components/sections/EducationBasicInfoSection";
import WorkerSection from "../../components/sections/WorkerSection";
import WorkLogSection from "../../components/sections/WorkLogSection";
import ExpenseSection from "../../components/sections/ExpenseSection";
import ConsumablesSection from "../../components/sections/ConsumablesSection";
import FileUploadSection from "../../components/sections/FileUploadSection";
import TimelineSummarySection from "../../components/sections/TimelineSummarySection";
import CreationSkeleton from "../../components/common/CreationSkeleton";
import SectionCard from "../../components/ui/SectionCard";
import WorkloadLegend from "../../components/common/WorkloadLegend";
import { useWorkReportStore } from "../../store/workReportStore";
import { IconArrowBack } from "../../components/icons/Icons";
import {
    uploadReceiptFile,
    updateWorkLog,
    getWorkLogById,
    deleteWorkLogReceipt,
} from "../../lib/workLogApi";
import { fetchWorkLogEditorIds } from "../../lib/workLogEditorsApi";
import { isSupportReport } from "../../utils/supportReport";
import { useAuth } from "../../store/auth";
import { supabase, formatSupabaseErrorMessage, withSupabaseRetry } from "../../lib/supabase";
import { useToast } from "../../components/ui/ToastProvider";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import useIsMobile from "../../hooks/useIsMobile";

type ReceiptCategoryEnum =
    | "숙박영수증"
    | "자재구매영수증"
    | "식비및유대영수증"
    | "기타";

function mapReceiptCategory(input: string): ReceiptCategoryEnum {
    const normalized = (input || "").replace(/\s+/g, "").trim();

    if (normalized === "숙박" || normalized === "숙박영수증") return "숙박영수증";

    if (
        normalized === "자재" ||
        normalized === "자재구매" ||
        normalized === "자재구매영수증"
    )
        return "자재구매영수증";

    if (
        normalized === "식비및유대" ||
        normalized === "식비유대" ||
        normalized === "식비" ||
        normalized === "유대" ||
        normalized === "식비및유대영수증"
    )
        return "식비및유대영수증";

    return "기타";
}




export default function ReportEditPage() {
    const { id } = useParams<{ id: string }>();
    const workLogId = id ? Number(id) : null;
    const [loading, setLoading] = useState(true);

    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const [submitting, setSubmitting] = useState(false);
    const [savingDraft, setSavingDraft] = useState(false);
    const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
    const [isSubmittedWorkLog, setIsSubmittedWorkLog] = useState(false);
    const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
    const [navigateConfirmOpen, setNavigateConfirmOpen] = useState(false);
    const [reportType, setReportType] = useState<"work" | "education">("work");
    /** 공무팀 서포트 보고서: 출장 보고서와 같은 화면. 종류는 수정에서 바꾸지 않는다 */
    const isSupportRef = useRef(false);


    // ✅ 최초 작성자 유지용
    const [originalAuthor, setOriginalAuthor] = useState<string | null>(null);
    const [originalCreatedBy, setOriginalCreatedBy] = useState<string | null>(null);

    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const submitIntentHandledRef = useRef(false);
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();
    const isMobile = useIsMobile();
    const {
        vessel,
        engine,
        subject,
        orderGroup,
        orderPersons,
        locations,
        locationCustom,
        vehicles,
        workers,
        workLogEntries,
        expenses,
        materials,
        uploadedFiles,
        pendingDeletedReceipts,
        clearPendingDeletedReceipts,
        resetForm,
        setReportType: setReportTypeInStore,
        setVessel,
        setEngine,
        setSubject,
        setOrderGroup,
        setOrderPersons,
        setLocations,
        setVehicles,
        setWorkers,
        setEditPermissionUserIds,
        setExpenses,
        setMaterials,
        setWorkLogEntries,
        setInstructor,
        fetchAllStaff,
    } = useWorkReportStore();

    const flushPendingDeletedReceipts = useCallback(async () => {
        if (pendingDeletedReceipts.length === 0) return;

        for (const receipt of pendingDeletedReceipts) {
            await deleteWorkLogReceipt(receipt.receiptId, receipt.storagePath);
        }

        clearPendingDeletedReceipts();
    }, [pendingDeletedReceipts, clearPendingDeletedReceipts]);

    // ✅ 변경 감지(dirty)용 스냅샷 (store 값 선언 이후에 있어야 함)
    const initialSnapshotRef = useRef<string>("");
    const makeSnapshot = useCallback(() => {
        return JSON.stringify({
            vessel,
            engine,
            subject,
            orderGroup,
            orderPersons,
            locations,
            locationCustom,
            vehicles,
            workers,
            workLogEntries,
            expenses,
            materials,
            uploadedFiles: uploadedFiles?.map((f: any) => ({
                name: f?.file?.name,
                category: f?.category,
                isExisting: f?.isExisting,
            })),
        });
    }, [
        vessel,
        engine,
        subject,
        orderGroup,
        orderPersons,
        locations,
        locationCustom,
        vehicles,
        workers,
        workLogEntries,
        expenses,
        materials,
        uploadedFiles,
    ]);

    const [isDirty, setIsDirty] = useState(false);

    // ✅ 최신 makeSnapshot 참조용 (비동기/timeout에서도 최신값 사용)
    const makeSnapshotRef = useRef(makeSnapshot);
    useEffect(() => {
        makeSnapshotRef.current = makeSnapshot;
    }, [makeSnapshot]);

    // ✅ 로드 요청 순서 추적 (Strict Mode/중복 호출 시 오래된 응답이 workers 덮어쓰는 것 방지)
    const loadIdRef = useRef(0);

    // 전체 직원 데이터 로드
    useEffect(() => {
        fetchAllStaff();
    }, [fetchAllStaff]);

    useEffect(() => {
        submitIntentHandledRef.current = false;
    }, [workLogId]);

    // 보기 페이지에서 ?submit=1 로 진입 시 제출 확인 다이얼로그 자동 오픈
    useEffect(() => {
        if (loading || !workLogId) return;
        if (searchParams.get("submit") !== "1") return;
        if (submitIntentHandledRef.current) return;
        submitIntentHandledRef.current = true;

        const stripSubmitQuery = () =>
            navigate(`/report/${workLogId}/edit`, { replace: true });

        if (isSubmittedWorkLog) {
            stripSubmitQuery();
            return;
        }

        const s = useWorkReportStore.getState();
        const isEducation = !isSupportRef.current && !!s.subject?.includes("[교육]");

        if (isEducation) {
            const instructor = s.instructor?.trim();
            if (!instructor || !s.subject?.trim()) {
                showError("기본정보(강사/내용)는 필수입니다.");
                stripSubmitQuery();
                return;
            }
        } else {
            if (!s.vessel?.trim() || !s.engine?.trim() || !s.subject?.trim()) {
                showError("기본정보(호선/엔진/목적)는 필수입니다.");
                stripSubmitQuery();
                return;
            }
        }
        if (s.workers.length === 0) {
            showError("인원을 선택해주세요.");
            stripSubmitQuery();
            return;
        }
        if (s.workLogEntries.length === 0) {
            showError("출장 업무 일지를 1개 이상 작성해주세요.");
            stripSubmitQuery();
            return;
        }

        stripSubmitQuery();
        setSubmitConfirmOpen(true);
    }, [
        loading,
        isSubmittedWorkLog,
        workLogId,
        navigate,
        searchParams,
        showError,
    ]);

    // 기존 데이터 로드
    useEffect(() => {
        const loadWorkLogData = async () => {
            if (!workLogId) {
                showError("보고서 ID가 없습니다.");
                navigate("/report");
                return;
            }

            loadIdRef.current += 1;
            const thisLoadId = loadIdRef.current;

            try {
                setLoading(true);

                // 기존 데이터를 초기화
                resetForm();

                const data = await getWorkLogById(workLogId);

                // 오래된 로드 응답이면 무시 (투입 인원 등이 빈 상태로 덮어쓰이지 않도록)
                if (thisLoadId !== loadIdRef.current) return;

                if (!data) {
                    showError("보고서를 찾을 수 없습니다.");
                    navigate("/report");
                    return;
                }

                // 제출 완료된 항목인지 확인
                setIsSubmittedWorkLog(!data.workLog.is_draft);

                setOriginalAuthor((data.workLog.author ?? null) as any);
                setOriginalCreatedBy((data.workLog.created_by ?? null) as any);

                // 기본 정보 설정
                if (data.workLog.vessel) setVessel(data.workLog.vessel);
                if (data.workLog.engine) setEngine(data.workLog.engine);
                if (data.workLog.subject) setSubject(data.workLog.subject);
                if (data.workLog.order_group)
                    setOrderGroup(data.workLog.order_group);
                if (data.workLog.order_person) {
                    const persons = String(data.workLog.order_person)
                        .split(",")
                        .map((p) => p.trim())
                        .filter(Boolean);
                    setOrderPersons(persons);
                }
                if (data.workLog.location) {
                    const parsedLocations = String(data.workLog.location)
                        .split(",")
                        .map((loc) => loc.trim())
                        .filter(Boolean);
                    setLocations(parsedLocations);
                }
                if (data.workLog.vehicle) {
                    const vehicleList = String(data.workLog.vehicle)
                        .split(",")
                        .map((v) => v.trim())
                        .filter(Boolean);
                    setVehicles(vehicleList);
                }
                // 리포트 타입 판별
                isSupportRef.current = isSupportReport(data.workLog);
                // 서포트 보고서는 제목에 [교육]이 있어도 출장 보고서 화면
                const isEducation =
                    !isSupportRef.current && data.workLog.subject?.includes("[교육]");
                setReportType(isEducation ? "education" : "work");
                setReportTypeInStore(isEducation ? "education" : "work");

                if (isEducation && data.workLog.order_person) {
                    setInstructor(data.workLog.order_person);
                }

                // 작업자 설정
                setWorkers(data.workers);

                try {
                    const editorIds = await fetchWorkLogEditorIds(workLogId);
                    if (thisLoadId !== loadIdRef.current) return;
                    setEditPermissionUserIds(editorIds);
                } catch (editorError) {
                    console.error(editorError);
                    if (thisLoadId === loadIdRef.current) {
                        setEditPermissionUserIds([]);
                    }
                }

                // 업무 일지 설정
                const workLogEntries = data.entries.map((entry) => ({
                    id: entry.id,
                    dateFrom: entry.dateFrom,
                    timeFrom: (entry.timeFrom || "").slice(0, 5),
                    dateTo: entry.dateTo,
                    timeTo: (entry.timeTo || "").slice(0, 5),
                    descType: entry.descType as "작업" | "이동" | "대기" | "",
                    details: entry.details,
                    persons: entry.persons,
                    note: entry.note || "",
                    noLunch: (entry as any).lunch_worked ?? false,
                    moveFrom: entry.moveFrom,
                    moveTo: entry.moveTo,
                    moveVia: entry.moveVia,
                }));
                setWorkLogEntries(workLogEntries);

                // 지출 내역 설정
                const expenseEntries = data.expenses.map((exp) => ({
                    id: exp.id || Date.now() + Math.random(),
                    date: exp.date,
                    type: exp.type,
                    detail: exp.detail,
                    amount: exp.amount,
                    currency: exp.currency || "원",
                }));
                setExpenses(expenseEntries);

                // 소모품 설정
                const materialEntries = data.materials.map((mat) => ({
                    id: mat.id || Date.now() + Math.random(),
                    name: mat.name,
                    qty: String(mat.qty ?? ""),
                    unit: mat.unit || "",
                }));
                setMaterials(materialEntries);
            } catch (error: any) {
                if (thisLoadId !== loadIdRef.current) return;
                console.error("Error loading work log:", error);
                showError(
                    `보고서 로드 실패: ${error.message || "알 수 없는 오류가 발생했습니다."
                    }`
                );
                navigate("/report");
            } finally {
                // ✅ 이번 로드가 최신일 때만 완료 처리 (오래된 응답이 loading을 풀지 않도록)
                if (thisLoadId !== loadIdRef.current) return;
                setTimeout(() => {
                    initialSnapshotRef.current = makeSnapshotRef.current();
                    setIsDirty(false);
                }, 0);
                setLoading(false);
            }
        };

        loadWorkLogData();
    }, [workLogId]);

    // 실제 제출 로직
    const performSubmit = async () => {
        if (!workLogId) return;

        setSubmitting(true);
        try {
            // 현재 로그인한 사용자의 이름 가져오기
            let authorName: string | undefined;
            if (user?.id) {
                try {
                    const { data: profile } = await supabase
                        .from("profiles")
                        .select("name")
                        .eq("id", user.id)
                        .single();
                    if (profile?.name) {
                        authorName = profile.name;
                    }
                } catch (err) {
                    console.error("Error fetching user profile:", err);
                }
            }

            // 출장 보고서 업데이트
            const resolvedLocation =
                locations.length > 0 ? locations.join(", ") : undefined;
            const resolvedVehicle =
                vehicles.length > 0 ? vehicles.join(", ") : null;

            const workLogData = {
                author: originalAuthor || authorName,

                vessel: reportType === "work" ? vessel : undefined,
                engine: reportType === "work" ? engine : undefined,
                order_group: reportType === "work" ? orderGroup : undefined,
                order_person: reportType === "education"
                    ? useWorkReportStore.getState().instructor
                    : (orderPersons.length > 0 ? orderPersons.join(", ") : undefined),
                location: resolvedLocation,
                vehicle: reportType === "work" ? (resolvedVehicle || undefined) : undefined,
                subject,
                workers,
                entries: workLogEntries.map((entry) => ({
                    id: entry.id,
                    dateFrom: entry.dateFrom,
                    timeFrom: entry.timeFrom ? entry.timeFrom.slice(0, 5) : undefined,
                    dateTo: entry.dateTo,
                    timeTo: entry.timeTo ? entry.timeTo.slice(0, 5) : undefined,
                    descType: entry.descType,
                    details: entry.details,
                    persons: entry.persons,
                    note: entry.note || undefined,
                    moveFrom: entry.moveFrom || undefined,
                    moveTo: entry.moveTo || undefined,
                    moveVia: entry.moveVia || undefined,
                    lunch_worked: !!entry.noLunch,
                })),
                // id 를 실어 보내야 기존 줄을 지웠다 다시 넣지 않는다 (새 줄의 임시 번호는 저장 쪽에서 걸러냄)
                expenses: expenses.map((exp) => ({
                    id: exp.id,
                    date: exp.date,
                    type: exp.type,
                    detail: exp.detail,
                    amount: exp.amount,
                    currency: exp.currency || "원",
                })),
                materials: materials.map((mat) => ({
                    id: mat.id,
                    name: mat.name,
                    qty: String(mat.qty ?? ""),
                    unit: mat.unit || undefined,
                })),
                is_draft: false,
                created_by: originalCreatedBy || user?.id || undefined,
            };


            // 기존 레코드 업데이트
            const workLog = await withSupabaseRetry(() => updateWorkLog(workLogId, workLogData));

// 파일 업로드 처리 (work_log 업데이트 후)
// ✅ 수정 화면에서 isExisting 플래그가 꼬일 수 있으므로 "실제 File 객체 존재"로 판별
const newFiles = uploadedFiles.filter((f: any) => f?.file instanceof File);

            if (newFiles.length > 0) {

                const receipts: Array<{
                    category: ReceiptCategoryEnum;
                    storage_bucket: string;
                    storage_path: string;
                    original_name?: string;
                    mime_type?: string;
                    file_size?: number;
                    created_by?: string;
                }> = [];

                // 여러 장을 동시에 올린다 (작성 화면과 같음). 한 장이라도 실패하면 제출도 실패
                try {
                    const uploaded = await Promise.all(
                        newFiles
                            .filter((file: any) => file.file)
                            .map(async (file: any) => {
                                const { filePath, uploadedFile } = await uploadReceiptFile(
                                    file.file,
                                    workLog.id,
                                    file.category
                                );
                                return {
                                    category: mapReceiptCategory(file.category),
                                    storage_bucket: "work-log-recipts",
                                    storage_path: filePath,
                                    original_name: uploadedFile.name,
                                    mime_type: uploadedFile.type || undefined,
                                    file_size: uploadedFile.size || undefined,
                                    created_by: user?.id || undefined,
                                };
                            })
                    );
                    receipts.push(...uploaded);
                } catch (err: any) {
                    console.error("Error uploading file:", err);
                    showError(
                        `영수증 파일 업로드 실패: ${err?.message || "알 수 없는 오류"}`
                    );
                    throw err; // ✅ 업로드 실패면 제출도 실패 처리(중요)
                }

                // receipts 저장
                if (receipts.length > 0) {
                    const insertDataList = receipts.map((r) => {
                        // 명시적으로 필드 지정 (스프레드 연산자 대신)
                        const insertData: any = {
                            work_log_id: workLog.id,
                            category: r.category,
                            storage_bucket: r.storage_bucket,
                            storage_path: r.storage_path,
                        };

                    // 선택적 필드 추가
                    if (r.original_name) insertData.original_name = r.original_name;
                    if (r.mime_type) insertData.mime_type = r.mime_type;
                    if (r.file_size) insertData.file_size = r.file_size;

                    // ✅ RLS: created_by는 현재 로그인 사용자(auth.uid)와 일치해야 함
                    if (user?.id) insertData.created_by = user.id;

                    return insertData;
                    });
                    const { error: receiptsError } = await supabase
                    .from("work_log_receipt")
                    .insert(insertDataList);
                
                if (receiptsError) {
                    showError(`영수증 DB 저장 실패: ${receiptsError.message || "알 수 없는 오류"}`);
                    throw receiptsError;
                }
                }
            }

            await flushPendingDeletedReceipts();


            showSuccess("보고서가 제출되었습니다!");
            resetForm();
            setLastSavedAt(null);
            navigate("/report");
        } catch (error: unknown) {
            console.error("Error updating work log:", error);
            showError(`제출 실패: ${formatSupabaseErrorMessage(error)}`);
        } finally {
            setSubmitting(false);
        }
    };

    // 제출 핸들러 (확인 다이얼로그 열기)
    const handleSubmit = () => {
        // 필수 항목 체크
        if (reportType === "work") {
            if (!vessel || !engine || !subject) {
                showError("기본정보(호선/엔진/목적)는 필수입니다.");
                return;
            }
        } else {
            const currentInstructor = useWorkReportStore.getState().instructor;
            if (!currentInstructor || !subject) {
                showError("기본정보(강사/내용)는 필수입니다.");
                return;
            }
        }
        if (workers.length === 0) {
            showError("인원을 선택해주세요.");
            return;
        }
        if (workLogEntries.length === 0) {
            showError("출장 업무 일지를 1개 이상 작성해주세요.");
            return;
        }

        setSubmitConfirmOpen(true);
    };

    // 임시저장 핸들러 (자동 저장용 - 알림 없음)
    const handleDraftSave = useCallback(
        async (silent = false) => {
            if (!workLogId) return;

            // 이미 저장 중이면 스킵
            if (savingDraft || !user?.id) return;



            setSavingDraft(true);
            try {
                // 현재 로그인한 사용자의 이름 가져오기
                let authorName: string | undefined;
                if (user?.id) {
                    try {
                        const { data: profile } = await supabase
                            .from("profiles")
                            .select("name")
                            .eq("id", user.id)
                            .single();
                        if (profile?.name) {
                            authorName = profile.name;
                        }
                    } catch (err) {
                        console.error("Error fetching user profile:", err);
                    }
                }

                const resolvedLocation =
                    locations.length > 0 ? locations.join(", ") : undefined;
                const resolvedVehicle =
                    vehicles.length > 0 ? vehicles.join(", ") : null;

                const draftData = {
                    author: originalAuthor || authorName,

                    vessel: vessel || undefined,
                    engine: engine || undefined,
                    order_group: orderGroup || undefined,
                    order_person: orderPersons.length > 0 ? orderPersons.join(", ") : undefined,
                    location: resolvedLocation,
                    vehicle: resolvedVehicle || undefined,
                    subject: subject || undefined,
                    workers: workers || [],
                    entries: workLogEntries.map((entry) => ({
                        id: entry.id,
                        dateFrom: entry.dateFrom,
                        timeFrom: entry.timeFrom ? entry.timeFrom.slice(0, 5) : undefined,
                        dateTo: entry.dateTo,
                        timeTo: entry.timeTo ? entry.timeTo.slice(0, 5) : undefined,
                        descType: entry.descType,
                        details: entry.details,
                        persons: entry.persons,
                        note: entry.note || undefined,
                        moveFrom: entry.moveFrom || undefined,
                        moveTo: entry.moveTo || undefined,
                        moveVia: entry.moveVia || undefined,
                        lunch_worked: !!entry.noLunch,
                    })),
                    // id·통화를 빼면 임시저장 때마다 지출·자재를 지웠다 다시 넣고, 외화가 "원"으로 바뀐다
                    expenses: expenses.map((exp) => ({
                        id: exp.id,
                        date: exp.date,
                        type: exp.type,
                        detail: exp.detail,
                        amount: exp.amount,
                        currency: exp.currency || "원",
                    })),
                    materials: materials.map((mat) => ({
                        id: mat.id,
                        name: mat.name,
                        qty: mat.qty,
                        unit: mat.unit || undefined,
                    })),
                    is_draft: true,
                    created_by: originalCreatedBy || user?.id || undefined,
                };



                // 기존 레코드 업데이트
                await withSupabaseRetry(() => updateWorkLog(workLogId, draftData));

// ✅ [임시저장에서도] 파일 업로드 처리 (work_log 업데이트 후)
// ✅ 수정 화면에서 isExisting 플래그가 꼬일 수 있으므로 "실제 File 객체 존재"로 판별
const newFiles = uploadedFiles.filter((f: any) => f?.file instanceof File);

if (newFiles.length > 0) {
    const receipts: Array<{
        category: ReceiptCategoryEnum;
        storage_bucket: string;
        storage_path: string;
        original_name?: string;
        mime_type?: string;
        file_size?: number;
        created_by?: string;
    }> = [];

    // 여러 장을 동시에 올린다. 한 장이라도 실패하면 임시저장도 실패
    try {
        const uploaded = await Promise.all(
            newFiles
                .filter((file: any) => file.file)
                .map(async (file: any) => {
                    const { filePath, uploadedFile } = await uploadReceiptFile(
                        file.file,
                        workLogId,
                        file.category
                    );
                    return {
                        category: mapReceiptCategory(file.category),
                        storage_bucket: "work-log-recipts",
                        storage_path: filePath,
                        original_name: uploadedFile.name,
                        mime_type: uploadedFile.type || undefined,
                        file_size: uploadedFile.size || undefined,
                        created_by: user?.id || undefined,
                    };
                })
        );
        receipts.push(...uploaded);
    } catch (err: any) {
        console.error("Error uploading file:", err);
        if (!silent) {
            showError(
                `영수증 파일 업로드 실패: ${err?.message || "알 수 없는 오류"}`
            );
        }
        throw err; // ✅ 업로드 실패면 임시저장도 실패 처리
    }

    // receipts 저장
    if (receipts.length > 0) {
        const insertDataList = receipts.map((r) => {
            const insertData: any = {
                work_log_id: workLogId,
                category: r.category,
                storage_bucket: r.storage_bucket,
                storage_path: r.storage_path,
            };

            if (r.original_name) insertData.original_name = r.original_name;
            if (r.mime_type) insertData.mime_type = r.mime_type;
            if (r.file_size) insertData.file_size = r.file_size;

            // ✅ RLS: created_by는 현재 로그인 사용자(auth.uid)와 일치해야 함
            if (user?.id) {
                insertData.created_by = user.id;
            }

            return insertData;
        });

        const { error: receiptsError } = await supabase
        .from("work_log_receipt")
        .insert(insertDataList);
    
    if (receiptsError) {
        console.error("[DraftSave] work_log_receipt insert error:", receiptsError);
        showError(`영수증 DB 저장 실패: ${receiptsError.message || "알 수 없는 오류"}`); // silent여도 표시
        throw receiptsError;
    }
    }
}

                await flushPendingDeletedReceipts();



                setLastSavedAt(new Date());
                setIsSubmittedWorkLog(false); // ✅ 제출완료 → 임시저장 상태로 전환

                if (!silent) {
                    showSuccess("임시저장이 완료되었습니다!");
                    navigate("/report"); // ✅ 임시저장 후 목록으로 이동
                }
            } catch (error: unknown) {
                console.error("Error saving draft:", error);
                if (!silent) {
                    showError(`임시저장 실패: ${formatSupabaseErrorMessage(error)}`);
                }
            } finally {
                setSavingDraft(false);
            }
        },
        [
            workLogId,
            vessel,
            engine,
            subject,
            orderGroup,
            orderPersons,
            locations,
            locationCustom,
            vehicles,
            workers,
            workLogEntries,
            expenses,
            materials,
            uploadedFiles, // ✅ 추가
            pendingDeletedReceipts,
            user?.id,
            savingDraft,
            isSubmittedWorkLog,
            flushPendingDeletedReceipts,
        ]
    );
    

    // 수동 임시저장 핸들러
    const handleManualDraftSave = () => {
        handleDraftSave(false);
    };

    // ✅ 변경 감지: 초기 스냅샷과 현재 스냅샷 비교
    useEffect(() => {
        const current = makeSnapshot();
        const initial = initialSnapshotRef.current;

        if (!initial) {
            setIsDirty(false);
            return;
        }

        setIsDirty(current !== initial);
    }, [makeSnapshot]);

    /** 브라우저 뒤로가기로 열린 확인인지 (취소 시 history 가드 복구용) */
    const backConfirmFromPopStateRef = useRef(false);
    const isDirtyRef = useRef(isDirty);
    useEffect(() => {
        isDirtyRef.current = isDirty;
    }, [isDirty]);

    // 뒤로가기 / 새로고침(이탈) 확인 (뒤로가기는 항상, beforeunload는 dirty일 때만)
    useEffect(() => {
        // 로딩 중(초기 마운트/리프레시)엔 history 가드 걸지 않음
        if (loading) return;

        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (!isDirtyRef.current) return;
            e.preventDefault();
            e.returnValue = "";
        };

        function handlePopState() {
            backConfirmFromPopStateRef.current = true;
            setNavigateConfirmOpen(true);
        }

        window.history.pushState({ __block_back: true }, "", window.location.href);
        window.addEventListener("beforeunload", handleBeforeUnload);
        window.addEventListener("popstate", handlePopState);

        return () => {
            window.removeEventListener("beforeunload", handleBeforeUnload);
            window.removeEventListener("popstate", handlePopState);
        };
    }, [loading]);

    // 뒤로가기 버튼 클릭: 항상 확인
    const handleBackClick = () => {
        backConfirmFromPopStateRef.current = false;
        setNavigateConfirmOpen(true);
    };
    return (
        <div className="flex h-screen bg-[#f9fafb] overflow-hidden">
            {/* Mobile Overlay */}
            {sidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-20 lg:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            {/* Sidebar - 데스크탑에서 고정, 모바일에서 슬라이드 */}
            <div
                className={`
        fixed lg:static inset-y-0 left-0 z-30
        w-[260px] max-w-[88vw] lg:max-w-none lg:w-[239px] h-screen shrink-0
        transform transition-transform duration-300 ease-in-out
        ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
      `}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>

            {/* Main Content */}
            <div className="flex-1 flex flex-col h-screen overflow-hidden w-full">
                <Header
                    title="보고서 수정"
                    onMenuClick={() => setSidebarOpen(true)}
                    leftContent={
                        <div className="hidden md:flex items-center gap-3">
                            <button
                                onClick={handleBackClick}
                                className="p-2 hover:bg-gray-100 rounded-lg text-gray-500 transition-colors"
                                title="목록으로 돌아가기"
                            >
                                <IconArrowBack />
                            </button>
                        </div>
                    }
                    rightContent={
                        <div className="flex items-center gap-2 md:gap-3 flex-wrap justify-end">
                            {lastSavedAt && !isMobile && !isSubmittedWorkLog && (
                                <span className="text-sm text-gray-400 whitespace-nowrap">
                                    {lastSavedAt.toLocaleTimeString("ko-KR", {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                    })}{" "}
                                    저장됨
                                </span>
                            )}
                                <Button
                                    variant="outline"
                                    size="md"
                                    onClick={handleManualDraftSave}
                                    disabled={savingDraft}
                                    className="md:h-12 md:px-4 md:text-base"
                                >
                                    {savingDraft ? "저장 중..." : "임시"}
                                </Button>
                            <Button
                                variant="primary"
                                size="md"
                                onClick={handleSubmit}
                                disabled={submitting}
                                className="md:h-12 md:px-4 md:text-base"
                            >
                                {submitting ? "제출 중..." : "제출"}
                            </Button>
                        </div>
                    }


                />

                {/* Content Area - 스크롤 가능 */}
                {loading ? (
                    <CreationSkeleton />
                ) : (
                    <div className="flex-1 overflow-y-auto px-4 sm:px-6 md:px-12 lg:px-24 xl:px-48 py-6 md:py-9">
                        <div className="max-w-[960px] mx-auto flex flex-col gap-4 md:gap-6">
                            {/* 기본 정보 */}
                            {reportType === "work" ? (
                                <BasicInfoSection previousWorkLimit={30} />
                            ) : (
                                <EducationBasicInfoSection />
                            )}

                            {/* 작업자 */}
                            <WorkerSection
                                title={reportType === "work" ? "투입 인원" : "교육 참석자"}
                                workLogId={workLogId}
                                canManageEditPermission={
                                    !!user?.id && originalCreatedBy === user.id
                                }
                            />

                            {/* 출장 업무 일지 */}
                            <WorkLogSection />

                            {/* 소모품 사용량 */}
                            <ConsumablesSection />

                            {/* 첨부파일 업로드 */}
                            <FileUploadSection workLogId={workLogId} />

                            {/* 경비 내역 */}
                            <ExpenseSection />

                            {/* 타임라인 요약 */}
                            {reportType === "work" && (
                                <SectionCard
                                    title="타임라인"
                                    headerContent={
                                        <WorkloadLegend
                                            items={[
                                                { key: "work", label: "작업", color: "#3b82f6" },
                                                { key: "move", label: "이동", color: "#10b981" },
                                                { key: "wait", label: "대기", color: "#f59e0b" },
                                            ]}
                                            className="flex items-center gap-4"
                                            itemClassName="flex items-center gap-1.5"
                                            labelClassName="text-[12px] text-[#6a7282]"
                                            swatchClassName="w-[14px] h-[14px] rounded-md"
                                        />
                                    }
                                >
                                    <TimelineSummarySection />
                                </SectionCard>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* 제출 확인 다이얼로그 */}
            <ConfirmDialog
                isOpen={submitConfirmOpen}
                onClose={() => setSubmitConfirmOpen(false)}
                onConfirm={async () => {
                    setSubmitConfirmOpen(false);
                    await performSubmit();
                }}
                title="제출 확인"
                message="제출하시겠습니까?"
                confirmText="제출"
                cancelText="취소"
                confirmVariant="primary"
                isLoading={submitting}
            />

            {/* 나감 확인 다이얼로그 */}
            <ConfirmDialog
                isOpen={navigateConfirmOpen}
                onClose={() => {
                    if (backConfirmFromPopStateRef.current) {
                        window.history.pushState(
                            { __block_back: true },
                            "",
                            window.location.href
                        );
                    }
                    backConfirmFromPopStateRef.current = false;
                    setNavigateConfirmOpen(false);
                }}
                onConfirm={() => {
                    backConfirmFromPopStateRef.current = false;
                    setNavigateConfirmOpen(false);
                    navigate("/report");
                }}
                title="나가기"
                message={
                    isDirty
                        ? "작성/수정된 내용이 있습니다. 정말 뒤로가시겠습니까?"
                        : "정말 뒤로가시겠습니까?"
                }
                confirmText="나가기"
                cancelText="취소"
                confirmVariant="danger"
            />
        </div>
    );
}
