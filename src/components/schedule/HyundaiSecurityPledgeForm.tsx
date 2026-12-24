import { useMemo } from "react";
import { useFormSignature, type LeaderSignature } from "../../hooks/useFormSignature";
import type { ScheduleFormLeader } from "../../hooks/useScheduleFormLeader";
import { buildFormPdf } from "../../lib/formPdf";
import {
    HYUNDAI_SECURITY_PLEDGE,
    getSecurityPledgeTexts,
    securityPledgeFileName,
} from "../../lib/hyundaiSecurityPledgePdf";
import SectionCard from "../ui/SectionCard";
import FormDateField from "./FormDateField";
import FormDownloadButton from "./FormDownloadButton";
import FormNameField from "./FormNameField";
import FormPreview from "./FormPreview";
import FormSignatureFields from "./FormSignatureFields";

type HyundaiSecurityPledgeFormProps = {
    leader: ScheduleFormLeader;
    leaderSignature: LeaderSignature;
    /** 작성일 YYYY-MM-DD */
    date: string;
    onDateChange: (date: string) => void;
};

export default function HyundaiSecurityPledgeForm({
    leader,
    leaderSignature,
    date,
    onDateChange,
}: HyundaiSecurityPledgeFormProps) {
    const leaderName = leader.name.trim();
    const signature = useFormSignature(leaderSignature, HYUNDAI_SECURITY_PLEDGE.signatureBox);
    const texts = useMemo(
        () => getSecurityPledgeTexts({ leaderName, date }),
        [leaderName, date]
    );

    return (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
            <SectionCard title="보안서약서">
                <FormNameField
                    label="책임자"
                    value={leader.name}
                    onChange={leader.setName}
                    department="공사팀"
                    staff={leader.staff}
                />
                <FormDateField label="작성일" value={date} onChange={onDateChange} />
                <FormSignatureFields state={signature} />
                <FormDownloadButton
                    title="보안서약서"
                    fileName={securityPledgeFileName(leaderName)}
                    label="PDF 내려받기"
                    build={() => buildFormPdf(HYUNDAI_SECURITY_PLEDGE, texts, signature.placed)}
                    disabled={!leaderName || !date || signature.drawing || signature.loading}
                />
            </SectionCard>
            <FormPreview
                title="보안서약서"
                template={HYUNDAI_SECURITY_PLEDGE}
                texts={texts}
                signature={signature}
            />
        </div>
    );
}
