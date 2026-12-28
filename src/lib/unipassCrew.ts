// 일정 등록 > 양식 작성 > 유니패스: 승선자의 신고 정보 (admin 만)
// 직원은 구성원 정보에서, 직원이 아닌 사람은 저장해 둔 명단에서 불러온다.
// DB: supabase/migrations/20261228110000_schedule_form_boarders.sql
import { supabase } from "./supabase";

/** 직원이 아니거나 주소가 없을 때 적는 주소 */
export const DEFAULT_CREW_ADDRESS = "부산 강서구 신호산단2로 21";

export type CrewInfo = {
    name: string;
    isForeigner: boolean;
    /** 내국인은 생년월일 8자리, 외국인은 여권번호 */
    idNumber: string;
    address: string;
    addressDetail: string;
};
export type SavedCrew = CrewInfo & { id: string };
export type StaffCrewInfo = { birthDate: string; passportNumber: string; address: string };

export function formatIdNumber(value: string, isForeigner: boolean): string {
    return isForeigner
        ? value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20)
        : value.replace(/\D/g, "").slice(0, 8);
}

export function isValidIdNumber(value: string, isForeigner: boolean): boolean {
    if (isForeigner) return /^[A-Z0-9]{5,20}$/.test(value);
    if (!/^(19|20)\d{6}$/.test(value)) return false;
    const [year, month, day] = [value.slice(0, 4), value.slice(4, 6), value.slice(6)].map(Number);
    const date = new Date(year, month - 1, day);
    return date.getMonth() === month - 1 && date.getDate() === day && date <= new Date();
}

export function isCompleteCrew({ name, isForeigner, idNumber, address }: CrewInfo): boolean {
    return name.trim() !== "" && isValidIdNumber(idNumber, isForeigner) && address.trim() !== "";
}

const toRow = ({ name, isForeigner, idNumber, address, addressDetail }: CrewInfo) => ({
    name: name.trim(),
    is_foreigner: isForeigner,
    id_number: idNumber,
    address: address.trim(),
    address_detail: addressDetail.trim(),
});

function toError(error: { code?: string }, fallback: string): Error {
    if (error.code === "42P01" || error.code === "PGRST205") {
        return new Error("승선자 저장 기능이 아직 DB에 적용되지 않았습니다.");
    }
    if (error.code === "42501") return new Error("승선자를 저장할 권한이 없습니다.");
    if (error.code === "23505") return new Error("같은 이름이 이미 있습니다.");
    // 오류 본문에는 저장하려던 개인정보가 들어 있을 수 있어 코드만 남긴다
    console.error(fallback, error.code);
    return new Error(fallback);
}

/** 직원 id → 신고에 쓰는 정보 */
export async function fetchStaffCrewInfo(): Promise<Record<string, StaffCrewInfo>> {
    const { data, error } = await supabase
        .from("profiles")
        .select("id, birth_date, address, profile_passports ( passport_number )");
    if (error) throw toError(error, "직원 정보를 불러오지 못했습니다.");
    return Object.fromEntries(
        (data ?? []).map((row) => {
            const passport = [row.profile_passports].flat()[0] as
                | { passport_number?: string | null }
                | null
                | undefined;
            return [
                String(row.id),
                {
                    birthDate: formatIdNumber(String(row.birth_date ?? ""), false),
                    passportNumber: formatIdNumber(passport?.passport_number ?? "", true),
                    address: String(row.address ?? "").replace(/\s+/g, " ").trim(),
                },
            ];
        })
    );
}

export async function fetchSavedCrew(): Promise<SavedCrew[]> {
    const { data, error } = await supabase
        .from("schedule_form_boarders")
        .select("id, name, is_foreigner, id_number, address, address_detail")
        .order("name");
    if (error) throw toError(error, "저장된 승선자를 불러오지 못했습니다.");
    return (data ?? []).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        isForeigner: Boolean(row.is_foreigner),
        idNumber: String(row.id_number),
        address: String(row.address),
        addressDetail: String(row.address_detail),
    }));
}

/** 같은 이름이 있으면 실패한다 */
export async function addSavedCrew(crew: CrewInfo): Promise<void> {
    const { error } = await supabase.from("schedule_form_boarders").insert(toRow(crew));
    if (error) throw toError(error, "승선자를 추가하지 못했습니다.");
}

/** 같은 이름이 있으면 내용을 바꾼다 */
export async function saveCrew(crew: CrewInfo): Promise<void> {
    const { error } = await supabase
        .from("schedule_form_boarders")
        .upsert(toRow(crew), { onConflict: "name" });
    if (error) throw toError(error, "승선자를 저장하지 못했습니다.");
}

export async function updateSavedCrew(id: string, crew: CrewInfo): Promise<void> {
    const { data, error } = await supabase
        .from("schedule_form_boarders")
        .update(toRow(crew))
        .eq("id", id)
        .select("id");
    if (error) throw toError(error, "승선자를 수정하지 못했습니다.");
    if (!data?.length) throw new Error("이미 삭제된 승선자입니다.");
}

export async function deleteSavedCrew(id: string): Promise<void> {
    const { error } = await supabase.from("schedule_form_boarders").delete().eq("id", id);
    if (error) throw toError(error, "승선자를 삭제하지 못했습니다.");
}
