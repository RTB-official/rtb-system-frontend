// 파일 저장소 한 곳 — Supabase Storage 와 Cloudflare R2(파일 Worker)를 버킷 단위로 고른다.
//
// 전환 스위치는 빌드 환경변수 두 개다.
//   VITE_FILE_STORAGE_URL      파일 Worker 주소 (예: https://rtb-file-storage.<계정>.workers.dev)
//   VITE_FILE_STORAGE_BUCKETS  R2 로 옮긴 버킷 이름, 쉼표 목록 (예: work-log-recipts)
// 둘 중 하나라도 비어 있으면 모든 버킷이 지금처럼 Supabase 를 쓴다.
//
// 옮기는 동안 지킬 것
//   - 읽기: R2 에 없으면 Supabase 로 다시 묻는다(아직 다시 복사하지 않은 파일).
//   - 지우기: R2 와 Supabase 양쪽에서 지운다. 한쪽에 남으면 마지막 다시 복사 때 되살아난다.
import { supabase } from "./supabase";

const WORKER_URL = ((import.meta.env.VITE_FILE_STORAGE_URL as string | undefined) ?? "").replace(/\/+$/, "");
const R2_BUCKETS = new Set(
    ((import.meta.env.VITE_FILE_STORAGE_BUCKETS as string | undefined) ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
);

export function usesR2(bucket: string): boolean {
    return Boolean(WORKER_URL) && R2_BUCKETS.has(bucket);
}

async function accessToken(): Promise<string> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("로그인이 필요합니다.");
    return token;
}

async function workerFetch(path: string, init: RequestInit): Promise<Response> {
    const token = await accessToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(`${WORKER_URL}${path}`, { ...init, headers });
}

async function workerError(res: Response, fallback: string): Promise<Error> {
    try {
        const body = (await res.json()) as { message?: string; error?: string };
        return new Error(body.message || fallback);
    } catch {
        return new Error(fallback);
    }
}

function encodePath(p: string): string {
    return p.split("/").map(encodeURIComponent).join("/");
}

/**
 * 올리기. 기본은 같은 경로가 이미 있으면 실패한다(Supabase upsert:false 와 같음).
 * upsert:true 면 덮어쓴다(Supabase upsert:true · update() 와 같음).
 */
export async function uploadFile(
    bucket: string,
    path: string,
    file: Blob,
    options: { contentType?: string; cacheControl?: string; upsert?: boolean } = {},
): Promise<void> {
    if (!usesR2(bucket)) {
        const { error } = await supabase.storage.from(bucket).upload(path, file, {
            cacheControl: options.cacheControl ?? "3600",
            contentType: options.contentType,
            upsert: options.upsert ?? false,
        });
        if (error) throw new Error(error.message || "파일 업로드 실패");
        return;
    }

    const headers: Record<string, string> = {
        "Content-Type": options.contentType || file.type || "application/octet-stream",
    };
    if (options.upsert) headers["X-Upsert"] = "1";
    const res = await workerFetch(`/api/object/${encodePath(bucket)}/${encodePath(path)}`, {
        method: "PUT",
        headers,
        body: file,
    });
    if (!res.ok) throw await workerError(res, "파일 업로드 실패");
}

/**
 * 공개 버킷(로그인 없이 읽는 버킷)의 주소. 바로 만들어진다(요청 없음).
 * R2 버킷이면 Worker 의 /p/ 주소이고, R2 에 아직 없는 파일은 Worker 가 Supabase 공개 주소로 넘긴다.
 */
export function getPublicUrl(bucket: string, path: string): string {
    if (usesR2(bucket)) return `${WORKER_URL}/p/${encodePath(bucket)}/${encodePath(path)}`;
    return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

const SUPABASE_PUBLIC_PREFIX = `${((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "").replace(/\/+$/, "")}/storage/v1/object/public/`;

/**
 * DB 에 주소 전체로 저장된 공개 파일(게시판 투표 이미지)을 지금 저장소 주소로 바꿔 보여 준다.
 * Supabase 공개 주소이고 그 버킷이 R2 로 옮겨졌으면 Worker 주소로, 아니면 그대로 둔다.
 * (Supabase 에서 파일을 지운 뒤에도 옛 글의 이미지가 보이게 하려는 것)
 */
export function resolveStoredPublicUrl(url: string): string {
    if (!url || !url.startsWith(SUPABASE_PUBLIC_PREFIX)) return url;
    const rest = url.slice(SUPABASE_PUBLIC_PREFIX.length).split("?")[0];
    const slash = rest.indexOf("/");
    if (slash <= 0) return url;
    const bucket = rest.slice(0, slash);
    if (!usesR2(bucket)) return url;
    let path: string;
    try {
        path = rest.slice(slash + 1).split("/").map(decodeURIComponent).join("/");
    } catch {
        return url;
    }
    return getPublicUrl(bucket, path);
}

/** 파일 내용 받기(Supabase download() 와 같음). R2 에 없으면 Supabase 사본에서 받는다. */
export async function downloadFile(bucket: string, path: string): Promise<Blob> {
    if (!usesR2(bucket)) {
        const { data, error } = await supabase.storage.from(bucket).download(path);
        if (error || !data) throw new Error(error?.message || "파일 다운로드 실패");
        return data;
    }
    const url = await createSignedUrl(bucket, path, 60);
    if (!url) throw new Error("파일을 찾지 못했습니다.");
    const res = await fetch(url);
    if (!res.ok) throw new Error("파일 다운로드 실패");
    return await res.blob();
}

/**
 * 보기 주소 여러 개. 결과는 넘긴 paths 와 같은 순서이고, 만들지 못한 칸은 null 이다.
 * R2 버킷이면 R2 에 없는 파일만 Supabase 로 다시 묻는다.
 */
export async function createSignedUrls(
    bucket: string,
    paths: string[],
    expiresIn: number,
): Promise<Array<string | null>> {
    if (paths.length === 0) return [];
    const out: Array<string | null> = paths.map(() => null);
    let fallbackIdx = paths.map((_, i) => i);

    if (usesR2(bucket)) {
        try {
            for (let start = 0; start < paths.length; start += 200) {
                const chunk = paths.slice(start, start + 200);
                const res = await workerFetch("/api/sign", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ bucket, paths: chunk, expiresIn }),
                });
                if (!res.ok) throw await workerError(res, "보기 주소를 만들지 못했습니다.");
                const body = (await res.json()) as { results: Array<{ url: string | null }> };
                body.results.forEach((r, i) => {
                    out[start + i] = r.url;
                });
            }
            fallbackIdx = fallbackIdx.filter((i) => !out[i]);
        } catch (err) {
            // Worker 가 안 될 때도 옮기는 동안은 Supabase 사본으로 보이게 한다.
            console.error("파일 Worker 보기 주소 실패, Supabase 로 다시 시도합니다.", err);
        }
    }

    if (fallbackIdx.length > 0) {
        const { data, error } = await supabase.storage
            .from(bucket)
            .createSignedUrls(fallbackIdx.map((i) => paths[i]), expiresIn);
        if (error) {
            console.error("Supabase 보기 주소 실패:", error);
        } else {
            (data ?? []).forEach((d, k) => {
                if (!d.error && d.signedUrl) out[fallbackIdx[k]] = d.signedUrl;
            });
        }
    }
    return out;
}

export async function createSignedUrl(bucket: string, path: string, expiresIn: number): Promise<string | null> {
    const [url] = await createSignedUrls(bucket, [path], expiresIn);
    return url ?? null;
}

/**
 * 지우기. R2 버킷이면 옮기는 동안 Supabase 사본도 같이 지운다(사본 쪽 실패는 무시).
 * Supabase 와 같게, 지울 권한이 없는 파일은 남기고 오류 없이 끝난다.
 */
export async function removeFiles(bucket: string, paths: string[]): Promise<void> {
    const list = paths.filter(Boolean);
    if (list.length === 0) return;

    if (!usesR2(bucket)) {
        const { error } = await supabase.storage.from(bucket).remove(list);
        if (error) throw new Error(error.message || "파일 삭제 실패");
        return;
    }

    for (let start = 0; start < list.length; start += 200) {
        const res = await workerFetch("/api/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ bucket, paths: list.slice(start, start + 200) }),
        });
        if (!res.ok) throw await workerError(res, "파일 삭제 실패");
    }

    const { error } = await supabase.storage.from(bucket).remove(list);
    if (error) console.warn("Supabase 사본 삭제 실패(무시):", error);
}
