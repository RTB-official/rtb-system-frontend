// 양식에 적는 전화번호 · 담당자 · 차량 (일정 등록 > 양식 작성, admin 만)
// DB: supabase/migrations/20261224170000_schedule_form_contacts.sql
import { supabase } from "./supabase";

/** 숫자만 골라 - 로 나눈다. 적는 중간에도 쓴다 */
export function formatPhone(value: string): string {
    const digits = value.replace(/\D/g, "");
    const split = (...sizes: number[]) => {
        const parts: string[] = [];
        let rest = digits;
        for (const size of sizes) {
            if (rest) parts.push(rest.slice(0, size));
            rest = rest.slice(size);
        }
        return parts.join("-");
    };
    if (/^1\d{3}/.test(digits)) return split(4, 4);
    if (digits.startsWith("02")) return digits.length <= 9 ? split(2, 3, 4) : split(2, 4, 4);
    if (/^050\d/.test(digits)) return digits.length <= 11 ? split(4, 3, 4) : split(4, 4, 4);
    return digits.length <= 10 ? split(3, 3, 4) : split(3, 4, 4);
}

export function isValidPhone(phone: string): boolean {
    return /^(1\d{3}-\d{4}|0\d{1,3}-\d{3,4}-\d{4})$/.test(phone);
}

/** hanwha_manager: 한화엔진 담당자, supervisor: 감독 */
export type FormContactRole = "hanwha_manager" | "supervisor";
export type FormContact = { id: string; role: FormContactRole; name: string; phone: string };

function toError(error: { code?: string }, fallback: string): Error {
    if (error.code === "42P01" || error.code === "PGRST205") {
        return new Error("저장 기능이 아직 DB에 적용되지 않았습니다.");
    }
    if (error.code === "42501") return new Error("연락처를 저장할 권한이 없습니다.");
    if (error.code === "23505") return new Error("같은 이름이 이미 있습니다.");
    console.error(fallback, error);
    return new Error(fallback);
}

export async function fetchFormContacts(): Promise<FormContact[]> {
    const { data, error } = await supabase
        .from("schedule_form_contacts")
        .select("id, role, name, phone")
        .order("name");
    if (error) throw toError(error, "저장된 연락처를 불러오지 못했습니다.");
    return (data ?? []) as FormContact[];
}

/** 같은 이름이 있으면 실패한다 */
export async function addFormContact(
    role: FormContactRole,
    name: string,
    phone: string
): Promise<void> {
    const { error } = await supabase
        .from("schedule_form_contacts")
        .insert({ role, name: name.trim(), phone });
    if (error) throw toError(error, "연락처를 추가하지 못했습니다.");
}

export async function updateFormContact(id: string, name: string, phone: string): Promise<void> {
    const { data, error } = await supabase
        .from("schedule_form_contacts")
        .update({ name: name.trim(), phone })
        .eq("id", id)
        .select("id");
    if (error) throw toError(error, "연락처를 수정하지 못했습니다.");
    if (!data?.length) throw new Error("이미 삭제된 연락처입니다.");
}

/** 같은 이름이 있으면 번호를 바꾼다 */
export async function saveFormContact(
    role: FormContactRole,
    name: string,
    phone: string
): Promise<void> {
    const { error } = await supabase
        .from("schedule_form_contacts")
        .upsert({ role, name: name.trim(), phone }, { onConflict: "role,name" });
    if (error) throw toError(error, "연락처를 저장하지 못했습니다.");
}

export async function deleteFormContact(id: string): Promise<void> {
    const { error } = await supabase.from("schedule_form_contacts").delete().eq("id", id);
    if (error) throw toError(error, "연락처를 삭제하지 못했습니다.");
}

/** 직원 id → 휴대폰 번호 */
export async function fetchStaffPhones(): Promise<Record<string, string>> {
    const { data, error } = await supabase.from("profiles").select("id, phone_number");
    if (error) throw toError(error, "직원 연락처를 불러오지 못했습니다.");
    return Object.fromEntries(
        (data ?? []).map((row) => [String(row.id), formatPhone(String(row.phone_number ?? ""))])
    );
}

export type FormVehicle = { id: string; type: string; plate: string };

/** vehiclesApi 의 목록은 부를 때마다 검사 만료 알림을 만들므로 여기서는 쓰지 않는다 */
export async function fetchFormVehicles(): Promise<FormVehicle[]> {
    const { data, error } = await supabase.from("vehicles").select("id, type, plate").order("plate");
    if (error) throw toError(error, "차량을 불러오지 못했습니다.");
    return (data ?? []).map((row) => ({
        id: String(row.id),
        type: String(row.type ?? "").trim(),
        plate: String(row.plate ?? "").trim(),
    }));
}

/** 일정의 Car(「0598 6298」 · 「카니발」)에 적힌 차량. 번호 뒤 네 자리나 차종으로 찾는다 */
export function matchScheduleVehicles(car: string, vehicles: FormVehicle[]): FormVehicle[] {
    const tokens = car.match(/\d{4}|[가-힣]{2,}\d*/g) ?? [];
    return vehicles.filter(({ type, plate }) =>
        tokens.some((token) =>
            /^\d/.test(token) ? plate.replace(/\s/g, "").endsWith(token) : type.includes(token)
        )
    );
}

/** 일정의 차량이 여러 대여도 이 사람은 이 차를 기본으로 둔다 (번호 뒤 네 자리) */
const MEMBER_DEFAULT_PLATES: Record<string, string> = { 온권태: "5423", 안재훈: "4272" };

/** 그 사람의 기본 차량. 차가 여러 대면 누가 어느 차인지 알 수 없으므로 고르게 한다 */
export function getDefaultVehicle(name: string, scheduled: FormVehicle[]): FormVehicle | undefined {
    const ownPlate = MEMBER_DEFAULT_PLATES[name.trim()];
    return (
        scheduled.find(({ plate }) => ownPlate && plate.endsWith(ownPlate)) ??
        (scheduled.length === 1 ? scheduled[0] : undefined)
    );
}
