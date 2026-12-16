// PersonalExpensePage.tsx
import { useSidebarOpen } from "../../hooks/useSidebarOpen";
import { useEffect, useState, useMemo } from "react";
import { useLocation } from "react-router-dom";
import Sidebar from "../../components/Sidebar";
import Header from "../../components/common/Header";
import MileageCard from "./components/MileageCard";
import ExpenseFormCard from "./components/ExpenseFormCard";
import ExpenseHistorySection, {
    ExpenseHistoryItem,
} from "./components/ExpenseHistorySection";
import YearMonthSelector from "../../components/common/YearMonthSelector";
import Button from "../../components/common/Button";
import PersonalExpenseSkeleton from "../../components/common/skeletons/PersonalExpenseSkeleton";
import { useAuth } from "../../store/auth";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import {
    createPersonalExpense,
    createPersonalMileage,
    getPersonalExpenses,
    getPersonalMileages,
    deletePersonalExpense,
    deletePersonalMileage,
    updatePersonalExpense,
    updatePersonalMileage,
    uploadPersonalExpenseReceipt,
    getPersonalExpenseReceiptUrls,
    type PersonalExpense,
    type PersonalMileage,
} from "../../lib/personalExpenseApi";
import { useToast } from "../../components/ui/ToastProvider";
import useIsMobile from "../../hooks/useIsMobile";
import { formatCurrency, parseCurrency } from "../../store/workReportStore";

/** DatePicker 등 `YYYY-MM-DD` 문자열에서 연·월(1–12) 파싱 (UTC 보정 이슈 회피) */
function parseDateToCalendarYearMonth(
    dateStr: string
): { year: number; month: number } | null {
    const s = (dateStr || "").trim();
    if (!s) return null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) {
        const y = parseInt(iso[1], 10);
        const m = parseInt(iso[2], 10);
        if (y >= 1900 && m >= 1 && m <= 12) return { year: y, month: m };
        return null;
    }
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

export default function PersonalExpensePage() {
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();
    const isMobile = useIsMobile();
    const location = useLocation();
    const params = new URLSearchParams(location.search);
    const preselectedDate = params.get("date") || null;

    const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
    const currentDate = new Date();
    const [year, setYear] = useState(`${currentDate.getFullYear()}년`);
    const [month, setMonth] = useState(`${currentDate.getMonth() + 1}월`);
    const [submittedIds, setSubmittedIds] = useState<number[]>([]);

    const [loading, setLoading] = useState(false);
    const [expenses, setExpenses] = useState<PersonalExpense[]>([]);
    // 영수증은 로그인한 사람만 여는 주소라, 목록이 바뀔 때 한 번에 받아 둔다.
    const [receiptUrls, setReceiptUrls] = useState<Map<string, string>>(new Map());

    useEffect(() => {
        const paths = [...new Set(expenses.map((e) => e.receipt_path).filter((p): p is string => !!p))];
        if (paths.length === 0) {
            setReceiptUrls(new Map());
            return;
        }
        let cancelled = false;
        getPersonalExpenseReceiptUrls(paths)
            .then((urls) => {
                if (cancelled) return;
                const next = new Map<string, string>();
                paths.forEach((p, i) => {
                    const u = urls[i];
                    if (u) next.set(p, u);
                });
                setReceiptUrls(next);
            })
            .catch((err) => console.error("영수증 보기 주소 실패:", err));
        return () => {
            cancelled = true;
        };
    }, [expenses]);
    const [mileages, setMileages] = useState<PersonalMileage[]>([]);

    const [confirmState, setConfirmState] = useState<{
        open: boolean;
        type: "mileage" | "expense" | "submit_all";
        id?: number;
    }>({ open: false, type: "mileage" });

    const allItemsToSubmitCount = useMemo(() => {
        // is_submitted가 false인 항목만 카운트
        const unsubmittedExpenses = expenses.filter(
            (item) => !item.is_submitted
        );
        const unsubmittedMileages = mileages.filter(
            (item) => !item.is_submitted
        );
        return unsubmittedExpenses.length + unsubmittedMileages.length;
    }, [expenses, mileages]);

    useEffect(() => {
        document.body.style.overflow = sidebarOpen ? "hidden" : "";
        return () => {
            document.body.style.overflow = "";
        };
    }, [sidebarOpen]);

    const yearOptions = useMemo(() => {
        const currentYear = new Date().getFullYear();
        return Array.from({ length: 5 }, (_, i) => currentYear - 2 + i).map(
            (y) => ({ value: `${y}년`, label: `${y}년` })
        );
    }, []);

    const monthOptions = useMemo(() => {
        return Array.from({ length: 12 }, (_, i) => i + 1).map((m) => ({
            value: `${m}월`,
            label: `${m}월`,
        }));
    }, []);

    // 데이터 로드
    const loadData = async () => {
        if (!user?.id) return;
        setLoading(true);
        try {
            const yearNum = parseInt(year.replace("년", ""));
            const monthNum = parseInt(month.replace("월", "")) - 1;

            const [expensesData, mileagesData] = await Promise.all([
                getPersonalExpenses(user.id, {
                    year: yearNum,
                    month: monthNum,
                }),
                getPersonalMileages(user.id, {
                    year: yearNum,
                    month: monthNum,
                }),
            ]);

            setExpenses(expensesData);
            setMileages(mileagesData);

            // 제출된 항목 ID 추출 (백엔드에서 가져온 is_submitted 필드 기반)
            const submittedExpenseIds = expensesData
                .filter((e) => e.is_submitted)
                .map((e) => e.id);
            const submittedMileageIds = mileagesData
                .filter((m) => m.is_submitted)
                .map((m) => m.id);
            setSubmittedIds([
                ...submittedExpenseIds,
                ...submittedMileageIds,
            ]);
        } catch (error) {
            console.error("데이터 로드 실패:", error);
            showError("데이터를 불러오는데 실패했습니다.");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, [user?.id, year, month]);

    // 날짜 필터링 함수
    const matchesFilter = (dateStr: string) => {
        if (!dateStr) return false;
        try {
            const date = new Date(dateStr);
            if (isNaN(date.getTime())) return false;

            const selectedYear = parseInt(year.replace("년", ""));
            const selectedMonth = parseInt(month.replace("월", ""));

            return (
                date.getFullYear() === selectedYear &&
                date.getMonth() + 1 === selectedMonth
            );
        } catch (e) {
            return false;
        }
    };

    // 마일리지 추가 핸들러
    const handleMileageAdd = async (item: {
        id?: number;
        date: string;
        from: string;
        to: string;
        distance: string;
        note: string;
        cost: number;
    }) => {
        if (!user?.id) {
            showError("로그인이 필요합니다.");
            return;
        }

        try {
            const distanceNum = parseFloat(item.distance || "0");
            const costPerKm = 250;
            const calculatedCost = distanceNum * costPerKm;

            await createPersonalMileage({
                user_id: user.id,
                m_date: item.date,
                from_text: item.from,
                to_text: item.to,
                distance_km: distanceNum,
                detail: item.note || undefined,
                amount_won: calculatedCost,
            });

            const addedYm = parseDateToCalendarYearMonth(item.date);
            const selY = parseInt(year.replace("년", ""), 10);
            const selM = parseInt(month.replace("월", ""), 10);
            if (
                addedYm &&
                (addedYm.year !== selY || addedYm.month !== selM)
            ) {
                setYear(`${addedYm.year}년`);
                setMonth(`${addedYm.month}월`);
            } else {
                await loadData();
            }
        } catch (error: any) {
            console.error("마일리지 등록 실패:", error);
            showError(error.message || "마일리지 등록에 실패했습니다.");
        }
    };

    // 지출 추가 핸들러
    const handleExpenseAdd = async (item: {
        id?: number;
        date: string;
        type: string;
        amount: string;
        currency?: string;
        detail: string;
        img?: string | null;
        file?: File | null;
    }) => {
        if (!user?.id) {
            showError("로그인이 필요합니다.");
            return;
        }

        try {
            const amountNum = parseCurrency(item.amount || "0");
            if (amountNum <= 0) {
                showError("금액을 입력해주세요.");
                return;
            }

            // 영수증 파일이 있으면 Supabase Storage에 업로드
            let receiptPath: string | undefined = undefined;
            if (item.file) {
                try {
                    receiptPath = await uploadPersonalExpenseReceipt(
                        item.file,
                        user.id
                    );
                } catch (uploadError: any) {
                    console.error("영수증 업로드 실패:", uploadError);
                    showError(`영수증 업로드 실패: ${uploadError.message}`);
                    return;
                }
            }

            await createPersonalExpense({
                user_id: user.id,
                expense_date: item.date,
                expense_type: item.type,
                detail: item.detail || undefined,
                amount: amountNum,
                currency: item.currency || "원",
                receipt_path: receiptPath,
            });

            const addedYm = parseDateToCalendarYearMonth(item.date);
            const selY = parseInt(year.replace("년", ""), 10);
            const selM = parseInt(month.replace("월", ""), 10);
            if (
                addedYm &&
                (addedYm.year !== selY || addedYm.month !== selM)
            ) {
                setYear(`${addedYm.year}년`);
                setMonth(`${addedYm.month}월`);
            } else {
                await loadData();
            }
        } catch (error: any) {
            console.error("지출 등록 실패:", error);
            showError(error.message || "지출 등록에 실패했습니다.");
        }
    };

    // 마일리지 삭제 핸들러
    const handleRemoveMileage = (id: number) => {
        if (!user?.id) {
            showError("로그인이 필요합니다.");
            return;
        }
        setConfirmState({ open: true, type: "mileage", id });
    };

    const confirmRemoveMileage = async (id: number) => {
        if (!user?.id) return;
        try {
            await deletePersonalMileage(id, user.id);
            showSuccess("삭제되었습니다.");
            await loadData();
        } catch (error: any) {
            console.error("마일리지 삭제 실패:", error);
            showError(error.message || "마일리지 삭제에 실패했습니다.");
        }
    };

    // 지출 삭제 핸들러
    const handleRemoveExpense = (id: number) => {
        if (!user?.id) {
            showError("로그인이 필요합니다.");
            return;
        }
        setConfirmState({ open: true, type: "expense", id });
    };

    const confirmRemoveExpense = async (id: number) => {
        if (!user?.id) return;
        try {
            await deletePersonalExpense(id, user.id);
            showSuccess("삭제되었습니다.");
            await loadData();
        } catch (error: any) {
            console.error("지출 삭제 실패:", error);
            showError(error.message || "지출 삭제에 실패했습니다.");
        }
    };

    // 날짜 포맷팅 함수
    const formatDate = (dateStr: string): string => {
        try {
            const date = new Date(dateStr);
            if (isNaN(date.getTime())) return dateStr;
            const year = date.getFullYear();
            const month = date.getMonth() + 1;
            const day = date.getDate();
            return `${year}년 ${month}월 ${day}일`;
        } catch (e) {
            return dateStr;
        }
    };

    // 마일리지 히스토리 변환
    const mileageHistory = useMemo<ExpenseHistoryItem[]>(() => {
        return mileages
            .filter((it) => matchesFilter(it.m_date))
            .map((it) => ({
                id: it.id,
                variant: "mileage" as const,
                date: formatDate(it.m_date),
                amount: `${(it.amount_won || 0).toLocaleString("ko-KR")}원`,
                routeLabel: `${it.from_text || "출발지"} → ${it.to_text || "도착지"
                    }`,
                distanceLabel: `${Number(it.distance_km || 0)}km`,
                desc: it.detail || "",
                isSubmitted: it.is_submitted,
            }))
            .sort((a, b) => {
                // 제출 전 항목이 먼저 오도록 정렬
                if (a.isSubmitted !== b.isSubmitted) {
                    return a.isSubmitted ? 1 : -1;
                }
                return 0;
            });
    }, [mileages, year, month]);

    // 지출 히스토리 변환
    const cardHistory = useMemo<ExpenseHistoryItem[]>(() => {
        return expenses
            .filter((it) => matchesFilter(it.expense_date))
            .map((it) => ({
                id: it.id,
                variant: "card" as const,
                date: formatDate(it.expense_date),
                amount: `${formatCurrency(Number(it.amount || 0))}${it.currency || "원"}`,
                tag: it.expense_type || "기타",
                desc: it.detail || "",
                img: it.receipt_path ? receiptUrls.get(it.receipt_path) ?? null : null,
                isSubmitted: it.is_submitted,
            }))
            .sort((a, b) => {
                // 제출 전 항목이 먼저 오도록 정렬
                if (a.isSubmitted !== b.isSubmitted) {
                    return a.isSubmitted ? 1 : -1;
                }
                return 0;
            });
    }, [expenses, receiptUrls, year, month]);

    // 모두 제출 핸들러
    const handleSubmitAll = () => {
        if (!user?.id) {
            showError("로그인이 필요합니다.");
            return;
        }

        if (allItemsToSubmitCount === 0) {
            showError("제출할 항목이 없습니다.");
            return;
        }

        setConfirmState({ open: true, type: "submit_all" });
    };

    const confirmSubmitAll = async () => {
        if (!user?.id) return;

        const unsubmittedExpenses = expenses.filter((item) => !item.is_submitted);
        const unsubmittedMileages = mileages.filter((item) => !item.is_submitted);

        try {
            const updatePromises: Promise<any>[] = [];

            for (const expense of unsubmittedExpenses) {
                updatePromises.push(
                    updatePersonalExpense(expense.id, user.id, {
                        is_submitted: true,
                    })
                );
            }

            for (const mileage of unsubmittedMileages) {
                updatePromises.push(
                    updatePersonalMileage(mileage.id, user.id, {
                        is_submitted: true,
                    })
                );
            }

            await Promise.all(updatePromises);
            showSuccess(`총 ${allItemsToSubmitCount}개의 항목이 제출되었습니다.`);
            await loadData();
        } catch (error: any) {
            console.error("제출 실패:", error);
            showError(error.message || "제출에 실패했습니다.");
        }
    };

    return (
        <div className="flex h-screen bg-white overflow-hidden">
            {sidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-20 lg:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            <div
                className={`
          fixed lg:static inset-y-0 left-0 z-30
          w-[260px] max-w-[88vw] lg:max-w-none lg:w-[239px] h-screen shrink-0
          transform transition-transform duration-300 ease-in-out
          ${sidebarOpen
                        ? "translate-x-0"
                        : "-translate-x-full lg:translate-x-0"
                    }
        `}
            >
                <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>

            <div className="flex-1 flex flex-col h-screen overflow-hidden w-full">
                <Header
                    title="개인 지출 기록"
                    onMenuClick={() => setSidebarOpen(true)}
                />

                <div className="flex-1 overflow-y-auto py-4 md:py-6 lg:py-9 px-4 md:px-6 lg:px-9">
                    {loading ? (
                        isMobile ? (
                            <div className="flex flex-col items-center justify-center py-20 gap-4">
                                <div className="w-10 h-10 border-2 border-gray-200 border-t-gray-800 rounded-full animate-spin" />
                                <p className="text-sm text-gray-500">로딩 중...</p>
                            </div>
                        ) : (
                            <PersonalExpenseSkeleton />
                        )
                    ) : (
                        <>
                            {/* 조회 기간 */}
                            <div className="mb-4 flex flex-wrap items-center gap-3 md:gap-4">
                                <h2 className="text-lg md:text-[24px] font-semibold text-gray-900">
                                    조회 기간
                                </h2>
                                <YearMonthSelector
                                    className="flex-1 min-w-0 max-w-full"
                                    year={year}
                                    month={month}
                                    onYearChange={setYear}
                                    onMonthChange={setMonth}
                                    yearOptions={yearOptions}
                                    monthOptions={monthOptions}
                                />
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-3 items-stretch w-full">
                                <div className="min-w-0 w-full">
                                    <MileageCard
                                        initialDate={
                                            preselectedDate || undefined
                                        }
                                        onAdd={handleMileageAdd}
                                    />
                                </div>
                                <div className="min-w-0 w-full">
                                    <ExpenseFormCard
                                        initialDate={
                                            preselectedDate || undefined
                                        }
                                        onAdd={handleExpenseAdd}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start w-full">
                                <div className="min-w-0 w-full">
                                    <ExpenseHistorySection
                                        title="개인 차량 마일리지 내역"
                                        items={mileageHistory}
                                        emptyMessage="등록된 마일리지 내역이 없습니다."
                                        submittedIds={submittedIds}
                                        onRemove={handleRemoveMileage}
                                    />
                                </div>
                                <div className="min-w-0 w-full">
                                    <ExpenseHistorySection
                                        title="개인 카드/현금 지출 내역"
                                        items={cardHistory}
                                        emptyMessage="등록된 지출 내역이 없습니다."
                                        submittedIds={submittedIds}
                                        onRemove={handleRemoveExpense}
                                    />
                                </div>
                            </div>

                            {allItemsToSubmitCount > 0 && (
                                <div className="fixed bottom-6 left-4 right-4 md:left-6 md:right-6 lg:left-[calc(239px+2.25rem)] lg:right-9 z-10">
                                    <Button
                                        variant="primary"
                                        size="lg"
                                        fullWidth
                                        onClick={handleSubmitAll}
                                    >
                                        모두 제출 ({allItemsToSubmitCount}개)
                                    </Button>
                                </div>
                            )}

                            <div className="h-24" />
                        </>
                    )}
                </div>
            </div>

            <ConfirmDialog
                isOpen={confirmState.open}
                onClose={() => setConfirmState({ ...confirmState, open: false })}
                onConfirm={() => {
                    if (confirmState.type === "mileage" && confirmState.id) {
                        confirmRemoveMileage(confirmState.id);
                    } else if (confirmState.type === "expense" && confirmState.id) {
                        confirmRemoveExpense(confirmState.id);
                    } else if (confirmState.type === "submit_all") {
                        confirmSubmitAll();
                    }
                    setConfirmState({ ...confirmState, open: false });
                }}
                title={
                    confirmState.type === "submit_all" ? "청구 제출" : "항목 삭제"
                }
                message={
                    confirmState.type === "submit_all"
                        ? `총 ${allItemsToSubmitCount}개의 항목을 제출하시겠습니까?`
                        : "정말 삭제하시겠습니까?"
                }
                confirmText={confirmState.type === "submit_all" ? "제출" : "삭제"}
                confirmVariant={
                    confirmState.type === "submit_all" ? "primary" : "danger"
                }
            />
        </div>
    );
}
