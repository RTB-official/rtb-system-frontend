// 일정 등록 > 양식 작성 > 현대 > 보안서약서
import previewUrl from "../assets/forms/hyundai-security-pledge.svg";
import pdfUrl from "../assets/forms/hyundai-security-pledge.pdf?url";
import type { FormTemplate, FormText } from "./formPdf";

const FONT_SIZE = 10.44;

export const HYUNDAI_SECURITY_PLEDGE: FormTemplate = {
    pdfUrl,
    previewUrl,
    page: { x: -11.9055, y: 11.8488, width: 595.3195, height: 841.9202 },
    signatureBox: { x: 456, y: 560, width: 46, height: 30 },
};

export type SecurityPledgeValues = {
    leaderName: string;
    /** 작성일 YYYY-MM-DD */
    date: string;
};

export function getSecurityPledgeTexts({ leaderName, date }: SecurityPledgeValues): FormText[] {
    const [year = "", month = "", day = ""] = date.split("-");
    // 숫자는 뒤의 년 · 월 · 일 글자에 붙도록 오른쪽을 맞춘다
    const digits = { size: FONT_SIZE, align: "right", y: 365.641 } as const;
    return [
        { slot: "YEAR", lines: [year], x: 393.6, ...digits },
        { slot: "MONTH", lines: [month], x: 432.6, ...digits },
        { slot: "DAY", lines: [day], x: 464.6, ...digits },
        { slot: "NAME", lines: [leaderName], size: FONT_SIZE, align: "center", x: 434.6, y: 276.399 },
    ];
}

export function securityPledgeFileName(leaderName: string): string {
    return `보안서약서(${leaderName}).pdf`;
}
