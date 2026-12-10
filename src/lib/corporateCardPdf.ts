// 지출 > 공무팀 법인카드 내역 → PDF 내보내기
// 엑셀 「출장 지출 내역서」의 두 시트를 따른다.
//  1쪽: 지출 내역서 (기본 정보 · 날짜/적요/세부 내용/금액/영수증 표 · 합계 · 결재란)
//  2쪽~: 영수증 첨부 (Receipt Attachments). 사진 위에 1쪽 표와 같은 지출 번호(No.)를 붙인다
import jsPDF from "jspdf";
import autoTable, { type CellInput, type RowInput } from "jspdf-autotable";
import { addNanumGothicFont } from "./pdfUtils";
import { formatCurrency } from "../store/workReportStore";

export type ExpensePdfReceipt = { name: string; type: string; url: string };

export type ExpensePdfItem = {
    date: string; // YYYY-MM-DD
    kind: string;
    detail: string;
    amount: number;
    currency: string;
    receipts: ExpensePdfReceipt[];
};

export type ExpensePdfParams = {
    authorName: string;
    department: string;
    year: number;
    month: number; // 1-12
    items: ExpensePdfItem[]; // 날짜순으로 넘긴다
};

const LABEL_FILL: [number, number, number] = [255, 255, 153]; // 엑셀 머리칸의 노란색
const BLACK: [number, number, number] = [0, 0, 0];
const MARGIN = 12;
const MIN_TABLE_ROWS = 18; // 엑셀 양식처럼 빈 줄을 채워 표 모양을 유지한다
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function splitDate(value: string) {
    const [y, m, d] = value.split("-").map(Number);
    return { y, m, d, weekday: WEEKDAYS[new Date(y, m - 1, d).getDay()] };
}

function totalsText(items: ExpensePdfItem[]) {
    const map = new Map<string, number>();
    items.forEach((item) => map.set(item.currency, (map.get(item.currency) ?? 0) + item.amount));
    if (map.size === 0) return "0원";
    return Array.from(map.entries())
        .map(([currency, sum]) => `${formatCurrency(sum)}${currency}`)
        .join("\n");
}

/** 이미지를 불러와 JPEG 로 줄인다 (사진 원본을 그대로 넣으면 PDF 가 수십 MB 가 된다) */
async function loadImage(url: string, maxSide = 1600) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("이미지를 불러오지 못했습니다."));
        img.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("이미지를 처리하지 못했습니다.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL("image/jpeg", 0.85), width: canvas.width, height: canvas.height };
}

export async function buildCorporateCardPdf(params: ExpensePdfParams): Promise<Blob> {
    const { authorName, department, year, month, items } = params;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const { success: fontOk, hasBold } = await addNanumGothicFont(doc);
    const font = fontOk ? "NanumGothic" : "helvetica";
    const bold = fontOk ? (hasBold ? "bold" : "normal") : "bold";
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const contentWidth = pageWidth - MARGIN * 2;
    const period = `${year}년 ${month}월`;
    // 지출 번호(No.)는 이 달 지출을 날짜순으로 센 1, 2, 3 … 표의 No. 와 영수증 사진 위의 No. 가 같다
    const receiptCount = items.reduce((sum, item) => sum + item.receipts.length, 0);

    const baseStyles = {
        font,
        fontStyle: "normal" as const,
        fontSize: 9,
        textColor: BLACK,
        lineColor: BLACK,
        lineWidth: 0.2,
        cellPadding: 1.8,
        valign: "middle" as const,
    };
    const label = (content: string): CellInput => ({
        content,
        styles: { fillColor: LABEL_FILL, fontStyle: bold, halign: "left" },
    });

    // ── 1쪽: 지출 내역서 ─────────────────────────────
    try {
        // 제목 줄(위 9mm ~ 아래 24mm) 안에 들어가도록 높이 14mm · 너비 30mm 안으로 줄인다
        const logo = await loadImage("/images/RTBlogo.png", 600);
        const scale = Math.min(30 / logo.width, 14 / logo.height);
        doc.addImage(logo.data, "JPEG", MARGIN, 9, logo.width * scale, logo.height * scale);
    } catch {
        // 로고가 없어도 내역서는 만든다
    }
    doc.setFont(font, bold);
    doc.setFontSize(20);
    doc.text("지 출 내 역 서", pageWidth / 2 + 8, 19, { align: "center" });

    autoTable(doc, {
        startY: 26,
        margin: { left: MARGIN, right: MARGIN },
        theme: "grid",
        styles: baseStyles,
        columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 65 }, 2: { cellWidth: 28 } },
        body: [
            [label("성명"), authorName || "-", label("부서"), department || "-"],
            [label("기간"), period, label("건수"), `${items.length}건 · 영수증 ${receiptCount}장`],
        ],
    });

    const tableRows: RowInput[] = [];
    let prev: ReturnType<typeof splitDate> | undefined;
    for (const [index, item] of items.entries()) {
        const date = splitDate(item.date);
        const sameDay = !!prev && prev.y === date.y && prev.m === date.m && prev.d === date.d;
        // 엑셀처럼 같은 날이 이어지면 날짜를 비우고, 연도는 바뀔 때만 적는다
        tableRows.push([
            { content: String(index + 1), styles: { fontStyle: bold } },
            !prev || prev.y !== date.y ? String(date.y) : "",
            sameDay ? "" : String(date.m),
            sameDay ? "" : String(date.d),
            sameDay ? "" : date.weekday,
            item.kind,
            { content: item.detail || "", styles: { halign: "left" } },
            { content: `${formatCurrency(item.amount)}${item.currency}`, styles: { halign: "right" } },
            item.receipts.length > 0 ? `${item.receipts.length}장` : "-",
        ]);
        prev = date;
    }
    for (let i = tableRows.length; i < MIN_TABLE_ROWS; i += 1) {
        tableRows.push(["", "", "", "", "", "", "", "", ""]);
    }

    // 0 No. · 1 년 · 2 월 · 3 일 · 4 요일 · 5 적요 · 6 세부 내용(남는 폭) · 7 금액 · 8 영수증
    const narrow = { 0: 9, 1: 12, 2: 8, 3: 8, 4: 11, 5: 22, 7: 30, 8: 14 } as const;
    const detailWidth = contentWidth - Object.values(narrow).reduce((a, b) => a + b, 0);
    autoTable(doc, {
        startY: ((doc as any).lastAutoTable?.finalY ?? 40) + 3,
        margin: { left: MARGIN, right: MARGIN },
        theme: "grid",
        styles: { ...baseStyles, halign: "center", minCellHeight: 7 },
        headStyles: { fillColor: LABEL_FILL, textColor: BLACK, fontStyle: bold, halign: "center" },
        footStyles: { fillColor: [255, 255, 255], textColor: BLACK, fontStyle: bold },
        columnStyles: {
            0: { cellWidth: narrow[0] },
            1: { cellWidth: narrow[1] },
            2: { cellWidth: narrow[2] },
            3: { cellWidth: narrow[3] },
            4: { cellWidth: narrow[4] },
            5: { cellWidth: narrow[5] },
            6: { cellWidth: detailWidth },
            7: { cellWidth: narrow[7] },
            8: { cellWidth: narrow[8] },
        },
        head: [
            [
                { content: "No.", rowSpan: 2 },
                { content: "날  짜", colSpan: 4 },
                { content: "적 요", rowSpan: 2 },
                { content: "세 부 내 용", rowSpan: 2 },
                { content: "금 액", rowSpan: 2 },
                { content: "영 수 증", rowSpan: 2 },
            ],
            ["년", "월", "일", "요일"],
        ],
        body: tableRows,
        foot: [
            [
                { content: "합  계", colSpan: 7, styles: { halign: "right" } },
                { content: totalsText(items), styles: { halign: "right" } },
                "",
            ],
        ],
        showHead: "everyPage",
        showFoot: "lastPage",
    });

    // 결재란 (팀장 · 회계 · 대표)
    const approvalWidth = 80;
    let approvalY = ((doc as any).lastAutoTable?.finalY ?? 200) + 6;
    if (approvalY + 26 > pageHeight - MARGIN) {
        doc.addPage();
        approvalY = MARGIN;
    }
    autoTable(doc, {
        startY: approvalY,
        margin: { left: pageWidth - MARGIN - approvalWidth, right: MARGIN },
        tableWidth: approvalWidth,
        theme: "grid",
        styles: { ...baseStyles, halign: "center" },
        columnStyles: { 0: { cellWidth: 11 } },
        body: [
            [{ content: "결\n\n재", rowSpan: 2, styles: { fontStyle: bold } }, label("팀 장"), label("회 계"), label("대 표")],
            [
                { content: "", styles: { minCellHeight: 18 } },
                { content: "", styles: { minCellHeight: 18 } },
                { content: "", styles: { minCellHeight: 18 } },
            ],
        ],
        didParseCell: (data) => {
            if (data.row.index === 0 && data.column.index > 0) data.cell.styles.halign = "center";
        },
    });

    // ── 2쪽~: 영수증 첨부 ────────────────────────────
    const receipts = items.flatMap((item, itemIndex) =>
        item.receipts.map((receipt, index) => ({
            receipt,
            item,
            no: itemIndex + 1,
            // 한 지출에 사진이 여러 장이면 (1/2) 처럼 몇 번째인지 붙인다
            part: item.receipts.length > 1 ? `  (${index + 1}/${item.receipts.length})` : "",
        }))
    );
    if (receipts.length > 0) {
        const gap = 6;
        const cellWidth = (contentWidth - gap) / 2;
        const captionHeight = 7;
        let slot = 0; // 쪽마다 2 x 2 칸
        let gridTop = 0;
        let cellHeight = 0;

        const startPage = (first: boolean) => {
            doc.addPage();
            doc.setFont(font, bold);
            doc.setFontSize(16);
            doc.text(first ? "영수증 첨부 (Receipt Attachments)" : "영수증 첨부 (계속)", pageWidth / 2, 18, {
                align: "center",
            });
            let top = 26;
            if (first) {
                autoTable(doc, {
                    startY: 24,
                    margin: { left: MARGIN, right: MARGIN },
                    theme: "grid",
                    styles: baseStyles,
                    columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 65 }, 2: { cellWidth: 28 } },
                    body: [
                        [label("성명"), authorName || "-", label("기간"), period],
                        [label("합계"), totalsText(items).replace(/\n/g, " · "), label("영수증"), `${receipts.length}장`],
                    ],
                });
                top = ((doc as any).lastAutoTable?.finalY ?? 40) + 5;
            }
            gridTop = top;
            cellHeight = (pageHeight - MARGIN - 8 - gridTop - gap) / 2;
            slot = 0;
        };

        startPage(true);
        for (const { receipt, item, no, part } of receipts) {
            if (slot === 4) startPage(false);
            const col = slot % 2;
            const row = Math.floor(slot / 2);
            const x = MARGIN + col * (cellWidth + gap);
            const y = gridTop + row * (cellHeight + gap);
            const date = splitDate(item.date);

            doc.setDrawColor(...BLACK);
            doc.setLineWidth(0.2);
            doc.rect(x, y, cellWidth, cellHeight);
            doc.setFillColor(...LABEL_FILL);
            doc.rect(x, y, cellWidth, captionHeight, "FD");
            doc.setFont(font, bold);
            doc.setFontSize(9);
            const caption = `No.${no}  ${date.m}/${date.d}(${date.weekday}) ${item.kind} · ${formatCurrency(item.amount)}${item.currency}${part}`;
            doc.text(doc.splitTextToSize(caption, cellWidth - 4)[0], x + 2, y + 4.8);

            const areaX = x + 2;
            const areaY = y + captionHeight + 2;
            const areaW = cellWidth - 4;
            const areaH = cellHeight - captionHeight - 4;
            doc.setFont(font, "normal");
            if (receipt.type.startsWith("image/")) {
                try {
                    const image = await loadImage(receipt.url);
                    const ratio = Math.min(areaW / image.width, areaH / image.height);
                    const w = image.width * ratio;
                    const h = image.height * ratio;
                    doc.addImage(image.data, "JPEG", areaX + (areaW - w) / 2, areaY + (areaH - h) / 2, w, h);
                } catch {
                    doc.setFontSize(9);
                    doc.text(`이미지를 넣지 못했습니다: ${receipt.name}`, areaX, areaY + 6, { maxWidth: areaW });
                }
            } else {
                // PDF 영수증은 이 PDF 안에 페이지로 넣지 못한다 (초안 한계)
                doc.setFontSize(9);
                doc.text(["PDF 영수증 — 따로 첨부", receipt.name], x + cellWidth / 2, areaY + areaH / 2, {
                    align: "center",
                    maxWidth: areaW,
                });
            }
            slot += 1;
        }
    }

    // 쪽 번호
    // @types/jspdf(옛 타입)에는 getNumberOfPages 가 없어 internal 로 읽는다 (jsPDF 4 에는 있음)
    const pages: number = (doc as any).getNumberOfPages?.() ?? (doc as any).internal.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) {
        doc.setPage(page);
        doc.setFont(font, "normal");
        doc.setFontSize(8);
        doc.setTextColor(120, 120, 120);
        doc.text(`${page} / ${pages}`, pageWidth / 2, pageHeight - 6, { align: "center" });
        doc.setTextColor(0, 0, 0);
    }

    return doc.output("blob");
}
