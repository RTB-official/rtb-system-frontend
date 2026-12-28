import { useMemo, useRef, useState } from "react";
import { useFormStaff } from "../../hooks/useFormStaff";
import { useUnipassCrewData } from "../../hooks/useUnipassCrewData";
import {
    DEFAULT_CREW_ADDRESS,
    isCompleteCrew,
    isValidIdNumber,
    saveCrew,
    type CrewInfo,
} from "../../lib/unipassCrew";
import { buildUnipassCrew, unipassCrewFileName } from "../../lib/unipassCrewXlsx";
import Button from "../common/Button";
import { IconClose, IconPlus } from "../icons/Icons";
import SectionCard from "../ui/SectionCard";
import { useToast } from "../ui/ToastProvider";
import FormCombobox from "./FormCombobox";
import FormDownloadButton from "./FormDownloadButton";
import UnipassCrewFields from "./UnipassCrewFields";
import UnipassCrewManager from "./UnipassCrewManager";
import UnipassCrewPreview from "./UnipassCrewPreview";
import { getScheduleTeam, type ScheduleFormRow } from "./scheduleFormHandoff";

/** 고친 값만 둔다. 나머지는 직원 정보나 저장된 승선자에서 온 값을 쓴다 */
type Member = { key: string; name: string; edits: Partial<Omit<CrewInfo, "name">> };

/** 유니패스 승선신고서 승선자명단. 일정의 Team member 를 한 줄씩 적는다. */
export default function UnipassCrewForm({ row }: { row: ScheduleFormRow | null }) {
    const { showSuccess, showError } = useToast();
    const staff = useFormStaff();
    const data = useUnipassCrewData();
    const nextKeyRef = useRef(0);
    const [managing, setManaging] = useState(false);
    const [savingKey, setSavingKey] = useState("");
    const [selectedKey, setSelectedKey] = useState("schedule-0");
    const [members, setMembers] = useState<Member[]>(() => {
        const { names, unnamed } = getScheduleTeam(row?.teamMember ?? "");
        // 「외주2명」처럼 이름 없이 적은 사람도 한 줄씩 필요하다
        const all = [...names, ...Array.from({ length: unnamed }, () => "")];
        return (all.length > 0 ? all : [""]).map((name, index) => ({
            key: `schedule-${index}`,
            name,
            edits: {},
        }));
    });

    const loading = data.loading || !staff.loaded;
    const savedOf = (name: string) => data.saved.find((crew) => crew.name === name.trim());
    const isKnown = (name: string) => Boolean(staff.idOf(name) || savedOf(name));

    const resolve = ({ name, edits }: Member) => {
        const staffId = staff.idOf(name);
        const info = data.staffInfo[staffId];
        const saved = savedOf(name);
        const isForeigner = edits.isForeigner ?? saved?.isForeigner ?? false;
        // 내국인 직원은 언제나 구성원 정보를 쓴다. 저장된 값은 직원이 아닌 사람과 외국인 직원에게 쓴다
        const usesSaved = saved?.isForeigner === isForeigner && !(staffId && !isForeigner);
        const base = usesSaved
            ? saved
            : {
                  idNumber: (isForeigner ? info?.passportNumber : info?.birthDate) ?? "",
                  address:
                      info?.address || saved?.address || (loading ? "" : DEFAULT_CREW_ADDRESS),
                  addressDetail: info?.address ? "" : (saved?.addressDetail ?? ""),
              };
        const crew: CrewInfo = {
            name,
            isForeigner,
            idNumber: edits.idNumber ?? base.idNumber,
            address: edits.address ?? base.address,
            addressDetail: edits.addressDetail ?? base.addressDetail,
        };
        const unchanged =
            usesSaved &&
            saved.idNumber === crew.idNumber &&
            saved.address === crew.address.trim() &&
            saved.addressDetail === crew.addressDetail.trim();
        return {
            crew,
            isSaved: Boolean(saved),
            canSave: !loading && !(staffId && !isForeigner) && !unchanged && isCompleteCrew(crew),
        };
    };

    const entries = members.map((member) => ({ key: member.key, ...resolve(member) }));
    const selected = entries.find((entry) => entry.key === selectedKey) ?? entries[0];
    const isRepeated = (crew: CrewInfo) =>
        crew.name.trim() !== "" &&
        entries.filter(
            (entry) =>
                entry.crew.name.trim() === crew.name.trim() && entry.crew.idNumber === crew.idNumber
        ).length > 1;

    /** 이 사람 줄에서 고쳐야 하는 것 */
    const problemOf = (crew: CrewInfo) => {
        const missing = [
            crew.name.trim() ? "" : "이름",
            isValidIdNumber(crew.idNumber, crew.isForeigner)
                ? ""
                : crew.isForeigner
                  ? "여권번호"
                  : "생년월일",
            crew.address.trim() ? "" : "주소",
        ].filter(Boolean);
        if (missing.length > 0) return `${missing.join(" · ")} 확인`;
        return isRepeated(crew) ? "중복" : "";
    };

    const nameOptions = useMemo(() => {
        const names = new Set<string>();
        return [
            ...staff.namesOf("공사팀").map((name) => ({ key: `staff-${name}`, name })),
            ...data.saved.map(({ id, name }) => ({ key: id, name, detail: "저장된 승선자" })),
            ...staff.namesOf("공무팀").map((name) => ({ key: `staff-${name}`, name })),
        ].filter(({ name }) => !names.has(name) && names.add(name));
    }, [staff, data.saved]);

    const changeMember = (key: string, change: (member: Member) => Member) =>
        setMembers((prev) => prev.map((member) => (member.key === key ? change(member) : member)));

    const handleSave = async (key: string, crew: CrewInfo) => {
        if (savingKey) return;
        setSavingKey(key);
        try {
            await saveCrew(crew);
            await data.reloadSaved();
            // 이제 저장된 값을 쓴다
            changeMember(key, (member) => ({ ...member, edits: {} }));
            showSuccess("승선자를 저장했습니다.");
        } catch (err) {
            showError(err instanceof Error ? err.message : "승선자를 저장하지 못했습니다.");
        } finally {
            setSavingKey("");
        }
    };

    const ready =
        !loading && entries.every(({ crew }) => isCompleteCrew(crew) && !isRepeated(crew));

    return (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start xl:grid-cols-[300px_320px_minmax(0,1fr)]">
            <SectionCard
                className="lg:col-start-1 lg:row-start-1"
                title={`승선자 ${entries.length}명`}
            >
                <ul className="flex flex-col gap-2">
                    {entries.map(({ key, crew }) => {
                        const isSelected = key === selected.key;
                        const name = crew.name.trim() || "이름 없음";
                        const problem = loading ? "" : problemOf(crew);
                        return (
                            <li
                                key={key}
                                className={`flex items-center rounded-xl border p-1 ${
                                    isSelected
                                        ? "border-gray-800 bg-gray-50"
                                        : "border-gray-200 bg-white"
                                }`}
                            >
                                <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => setSelectedKey(key)}
                                    className="flex min-h-10 min-w-0 flex-1 flex-wrap items-baseline gap-x-2 px-2 py-1 text-left"
                                >
                                    <span className="text-base font-semibold text-gray-900">
                                        {name}
                                    </span>
                                    {crew.isForeigner ? (
                                        <span className="text-sm text-gray-500">외국인</span>
                                    ) : null}
                                    {problem ? (
                                        <span className="text-sm text-red-500">{problem}</span>
                                    ) : null}
                                </button>
                                {entries.length > 1 ? (
                                    <button
                                        type="button"
                                        aria-label={`${name} 빼기`}
                                        title="빼기"
                                        onClick={() => {
                                            setMembers((prev) =>
                                                prev.filter((member) => member.key !== key)
                                            );
                                            if (isSelected) {
                                                setSelectedKey(
                                                    entries.find((entry) => entry.key !== key)?.key ?? ""
                                                );
                                            }
                                        }}
                                        className="flex h-10 w-10 shrink-0 items-center justify-center text-gray-400 hover:text-gray-700"
                                    >
                                        <IconClose className="h-4 w-4" />
                                    </button>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
                <Button
                    type="button"
                    variant="outline"
                    fullWidth
                    icon={<IconPlus className="h-4 w-4" />}
                    onClick={() => {
                        const key = `added-${(nextKeyRef.current += 1)}`;
                        setMembers((prev) => [...prev, { key, name: "", edits: {} }]);
                        setSelectedKey(key);
                    }}
                >
                    인원 추가
                </Button>
                <Button type="button" variant="outline" fullWidth onClick={() => setManaging(true)}>
                    저장된 승선자 관리
                </Button>
                {data.errors.length > 0 || staff.failed ? (
                    <div className="flex flex-col items-start gap-2 text-sm text-red-500">
                        {data.errors.map((message) => (
                            <p key={message}>{message}</p>
                        ))}
                        {staff.failed ? <p>직원 명단을 불러오지 못했습니다.</p> : null}
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                void data.reload();
                                if (staff.failed) void staff.reload();
                            }}
                        >
                            다시 시도
                        </Button>
                    </div>
                ) : null}
                <FormDownloadButton
                    title="승선신고서"
                    label="엑셀 내려받기"
                    fileName={unipassCrewFileName(row?.shipName ?? "")}
                    build={() => buildUnipassCrew(entries.map(({ crew }) => crew))}
                    disabled={!ready}
                />
            </SectionCard>

            <SectionCard
                title="내용"
                className="lg:col-start-1 lg:row-start-2 xl:col-start-2 xl:row-start-1"
            >
                <UnipassCrewFields
                    key={selected.key}
                    stacked
                    value={selected.crew}
                    showErrors={!loading}
                    onChange={(change) =>
                        changeMember(selected.key, (member) => {
                            const edits = { ...member.edits, ...change };
                            // 구분을 바꾸면 그 구분의 번호를 다시 불러온다
                            if ("isForeigner" in change) delete edits.idNumber;
                            return { ...member, edits };
                        })
                    }
                    nameField={
                        <FormCombobox
                            label="이름"
                            value={selected.crew.name}
                            maxLength={40}
                            options={nameOptions}
                            onChange={(name) =>
                                changeMember(selected.key, (member) => ({
                                    ...member,
                                    name,
                                    // 다른 사람으로 바꾸면 앞사람의 정보를 버린다. 새 이름의 오타를 고칠 때는 남긴다
                                    edits:
                                        isKnown(member.name) || isKnown(name) ? {} : member.edits,
                                }))
                            }
                            error={
                                !selected.crew.name.trim()
                                    ? "이름을 입력하세요."
                                    : isRepeated(selected.crew)
                                      ? "같은 사람이 두 번 있습니다."
                                      : undefined
                            }
                        />
                    }
                />
                {selected.canSave ? (
                    <Button
                        type="button"
                        variant="outline"
                        fullWidth
                        loading={savingKey === selected.key}
                        disabled={savingKey !== ""}
                        onClick={() => void handleSave(selected.key, selected.crew)}
                    >
                        {selected.isSaved ? "저장된 정보 변경" : "승선자 저장"}
                    </Button>
                ) : null}
            </SectionCard>

            <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:col-start-3 xl:row-span-1">
                <UnipassCrewPreview
                    crew={entries}
                    selectedKey={selected.key}
                    onSelect={setSelectedKey}
                />
            </div>
            {managing ? (
                <UnipassCrewManager
                    saved={data.saved}
                    onReload={data.reloadSaved}
                    onClose={() => setManaging(false)}
                />
            ) : null}
        </div>
    );
}
