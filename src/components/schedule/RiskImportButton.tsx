import { useRef, useState } from "react";
import { fetchRiskWorks, type SavedRiskWork } from "../../lib/riskAssessmentApi";
import { readRiskAssessmentXlsx, type ImportedRiskSheet } from "../../lib/riskAssessmentImport";
import type { RiskBody } from "../../lib/riskBody";
import Button from "../common/Button";
import { IconUpload } from "../icons/Icons";
import { useToast } from "../ui/ToastProvider";
import RiskImportModal from "./RiskImportModal";

type RiskImportButtonProps = { onImport: (body: RiskBody) => void };

/** 이미 작성한 위험성평가 엑셀을 골라 본문에 넣는다 */
export default function RiskImportButton({ onImport }: RiskImportButtonProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const { showError } = useToast();
    const [loading, setLoading] = useState(false);
    const [opened, setOpened] = useState<{
        sheets: ImportedRiskSheet[];
        works: SavedRiskWork[];
    } | null>(null);

    const open = async (file: File) => {
        setLoading(true);
        try {
            const [sheets, works] = await Promise.all([
                readRiskAssessmentXlsx(file),
                fetchRiskWorks(),
            ]);
            setOpened({ sheets, works });
        } catch (err) {
            showError(err instanceof Error ? err.message : "엑셀 파일을 열 수 없습니다.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <>
            <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xlsm"
                className="hidden"
                aria-label="위험성평가 엑셀 파일"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    // 같은 파일을 다시 골라도 불러오도록 비운다
                    event.target.value = "";
                    if (file) void open(file);
                }}
            />
            <Button
                type="button"
                variant="outline"
                icon={<IconUpload className="h-4 w-4" />}
                loading={loading}
                disabled={loading}
                onClick={() => inputRef.current?.click()}
            >
                엑셀 첨부
            </Button>
            {opened ? (
                <RiskImportModal
                    sheets={opened.sheets}
                    works={opened.works}
                    onImport={onImport}
                    onClose={() => setOpened(null)}
                />
            ) : null}
        </>
    );
}
