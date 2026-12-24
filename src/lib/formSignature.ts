// 양식에 넣는 서명: 직원이 등록해 둔 서명, 불러온 이미지 파일, 화면에 직접 그린 선
import type { PDFDocument, PDFPage } from "pdf-lib";
import { downloadFile } from "./fileStorage";
import { supabase } from "./supabase";

/** 양식 쪽의 영역 (PDF MediaBox, pt) */
export type FormPageBox = { x: number; y: number; width: number; height: number };

export type Point = { x: number; y: number };

export type FormSignature =
    | { kind: "image"; png: Blob; url: string; aspect: number }
    /** strokes 는 서명 상자 안의 비율(0~1) 좌표 */
    | { kind: "strokes"; strokes: Point[][]; aspect: number };

/** 쪽의 왼쪽 위를 (0, 0) 으로 하고 아래로 커지는 pt 좌표 */
export type SignaturePlacement = { x: number; y: number; width: number; height: number };

/** 직접 그린 선의 굵기 (pt). 크기를 줄여도 가늘어지지 않는다 */
export const SIGNATURE_PEN_WIDTH = 0.9;

const MAX_IMAGE_SIDE = 1000;

/** 상자 안에 비율을 지켜 가운데로 맞춘 자리 */
export function fitSignature(aspect: number, box: SignaturePlacement): SignaturePlacement {
    const width = Math.min(box.width, box.height * aspect);
    const height = width / aspect;
    return {
        x: box.x + (box.width - width) / 2,
        y: box.y + (box.height - height) / 2,
        width,
        height,
    };
}

/** 선 → SVG 경로. 점 사이를 곡선으로 이어 부드럽게 한다. */
export function strokesToPath(strokes: Point[][], width = 1, height = 1): string {
    const n = (value: number) => value.toFixed(3);
    return strokes
        .filter((points) => points.length > 0)
        .map((points) => {
            const p = points.map((point) => ({ x: point.x * width, y: point.y * height }));
            let path = `M${n(p[0].x)},${n(p[0].y)}`;
            // 점 하나만 찍은 것도 보이도록 아주 짧은 선으로 만든다
            if (p.length === 1) return `${path} L${n(p[0].x + 0.01)},${n(p[0].y)}`;
            for (let i = 1; i < p.length - 1; i += 1) {
                const midX = (p[i].x + p[i + 1].x) / 2;
                const midY = (p[i].y + p[i + 1].y) / 2;
                path += ` Q${n(p[i].x)},${n(p[i].y)} ${n(midX)},${n(midY)}`;
            }
            const last = p[p.length - 1];
            return `${path} L${n(last.x)},${n(last.y)}`;
        })
        .join(" ");
}

/** 쪽 위에 그린 선(pt) → 서명과 그린 자리 */
export function createDrawnSignature(
    strokes: Point[][]
): { signature: FormSignature; placement: SignaturePlacement } | null {
    const points = strokes.flat();
    if (points.length === 0) return null;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    // 가로선 · 세로선만 그어도 비율을 계산할 수 있게 최소 크기를 둔다
    const width = Math.max(Math.max(...xs) - x, 2);
    const height = Math.max(Math.max(...ys) - y, 2);
    return {
        signature: {
            kind: "strokes",
            aspect: width / height,
            strokes: strokes.map((stroke) =>
                stroke.map((point) => ({ x: (point.x - x) / width, y: (point.y - y) / height }))
            ),
        },
        placement: { x, y, width, height },
    };
}

/** 서명 이미지의 흰 바탕을 투명하게 하고 여백을 잘라 낸다. */
export async function createImageSignature(file: Blob): Promise<FormSignature> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("서명을 처리하지 못했습니다.");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const image = ctx.getImageData(0, 0, width, height);
    const { data } = image;
    const luminance = (i: number) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];

    let hasTransparency = false;
    for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 250) {
            hasTransparency = true;
            break;
        }
    }
    if (!hasTransparency) {
        // 가장자리의 중간 밝기를 종이 색으로 본다 (스캔 · 사진은 바탕이 완전한 흰색이 아니다)
        const edge: number[] = [];
        for (let x = 0; x < width; x += 1) {
            edge.push(luminance(x * 4), luminance(((height - 1) * width + x) * 4));
        }
        for (let y = 0; y < height; y += 1) {
            edge.push(luminance(y * width * 4), luminance((y * width + width - 1) * 4));
        }
        edge.sort((a, b) => a - b);
        const paper = edge[Math.floor(edge.length / 2)];
        if (paper > 120) {
            for (let i = 0; i < data.length; i += 4) {
                const ink = Math.min(1, Math.max(0, (paper - 15 - luminance(i)) / 50));
                data[i + 3] = Math.round(ink * 255);
            }
        }
    }

    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (data[(y * width + x) * 4 + 3] <= 40) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
        }
    }
    if (right < 0) throw new Error("서명 이미지가 비어 있습니다.");

    const output = document.createElement("canvas");
    output.width = right - left + 1;
    output.height = bottom - top + 1;
    output.getContext("2d")?.putImageData(image, -left, -top);
    const png = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
    if (!png) throw new Error("서명을 처리하지 못했습니다.");
    return {
        kind: "image",
        png,
        url: URL.createObjectURL(png),
        aspect: output.width / output.height,
    };
}

/** 직원이 등록해 둔 서명. 등록하지 않았으면 null. */
export async function fetchMemberSignature(memberId: string): Promise<FormSignature | null> {
    const { data, error } = await supabase
        .from("profiles")
        .select("signature_bucket, signature_path")
        .eq("id", memberId)
        .maybeSingle();
    if (error) throw error;
    if (!data?.signature_bucket || !data.signature_path) return null;
    return createImageSignature(await downloadFile(data.signature_bucket, data.signature_path));
}

/** 엑셀에 넣을 그림. 직접 그린 선은 놓일 크기(pt)에 맞춰 그린다. */
export async function signatureToPng(
    signature: FormSignature,
    width: number,
    height: number
): Promise<Blob> {
    if (signature.kind === "image") return signature.png;
    const scale = 8;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("서명을 처리하지 못했습니다.");
    // 가장자리의 선이 잘리지 않게 선 굵기만큼 안쪽에 그린다
    const inset = SIGNATURE_PEN_WIDTH / 2;
    ctx.scale(scale, scale);
    ctx.translate(inset, inset);
    ctx.lineWidth = SIGNATURE_PEN_WIDTH;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(new Path2D(strokesToPath(signature.strokes, width - inset * 2, height - inset * 2)));
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("서명을 처리하지 못했습니다.");
    return png;
}

export async function drawSignatureOnPdf(
    doc: PDFDocument,
    page: PDFPage,
    pageBox: FormPageBox,
    signature: FormSignature,
    placement: SignaturePlacement
): Promise<void> {
    const x = pageBox.x + placement.x;
    const top = pageBox.y + pageBox.height - placement.y;
    if (signature.kind === "image") {
        const image = await doc.embedPng(await signature.png.arrayBuffer());
        page.drawImage(image, {
            x,
            y: top - placement.height,
            width: placement.width,
            height: placement.height,
        });
        return;
    }
    const { LineCapStyle, rgb } = await import("pdf-lib");
    page.drawSvgPath(strokesToPath(signature.strokes, placement.width, placement.height), {
        x,
        y: top,
        borderColor: rgb(0, 0, 0),
        borderWidth: SIGNATURE_PEN_WIDTH,
        borderLineCap: LineCapStyle.Round,
    });
}
