/**
 * rtb-file-storage — Supabase Storage 를 대신하는 R2 문지기 Worker.
 *
 * 하는 일
 *   PUT  /api/object/<bucket>/<path>   올리기        (로그인 필요)
 *   POST /api/sign                     보기 주소 받기 (로그인 필요)
 *   POST /api/delete                   지우기        (로그인 필요)
 *   GET  /f/<bucket>/<path>?exp&sig    파일 내주기    (서명 주소로만)
 *
 * R2 안의 키는 "<버킷 이름>/<원래 경로>" 이다. DB 의 storage_bucket + storage_path 를 그대로 이어 붙인 모양이라
 * DB 를 고치지 않고 Supabase 에서 옮겨 올 수 있다.
 *
 * 권한 규칙은 BUCKET_RULES 에만 있다. 목록에 없는 버킷은 전부 거절한다(아직 옮기지 않은 버킷).
 */

export interface Env {
    FILES: R2Bucket;
    SUPABASE_URL: string;
    /** 쉼표 목록. 한 칸에 * 를 쓸 수 있다: https://*.rtb-system-frontend.pages.dev */
    ALLOWED_ORIGINS: string;
    /** wrangler secret — Supabase anon(publishable) 키. 로그인 토큰 확인 요청에 쓴다 */
    SUPABASE_ANON_KEY: string;
    /** wrangler secret — 서명 주소용 비밀값. openssl rand -hex 32 */
    SIGNING_SECRET: string;
}

type Rule = "authenticated";

/** 지금 Supabase 정책과 같은 규칙을 옮겨 둔다. 버킷을 하나 옮길 때마다 여기에 더한다. */
const BUCKET_RULES: Record<string, { read: Rule; write: Rule; delete: Rule }> = {
    // Supabase 정책: authenticated 면 bucket_id 만 맞으면 읽기 · 올리기 · 지우기 모두 허용 (2026-12-15 확인)
    "work-log-recipts": { read: "authenticated", write: "authenticated", delete: "authenticated" },
};

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_SIGN_PATHS = 200;
const MAX_DELETE_PATHS = 200;
/** 지금 화면이 1년짜리 서명 주소를 쓰고 있어 같은 상한을 둔다 */
const MAX_SIGN_SECONDS = 60 * 60 * 24 * 365;
const DEFAULT_SIGN_SECONDS = 60 * 60;

export default {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        const url = new URL(request.url);
        const origin = request.headers.get("Origin");

        // 비밀값이 빠진 채 올라가면 무엇도 내주지 않고 설정 오류라고 알린다.
        if (!env.SIGNING_SECRET || env.SIGNING_SECRET.length < 32 || !env.SUPABASE_ANON_KEY) {
            console.error("config_missing", { signing: Boolean(env.SIGNING_SECRET), anon: Boolean(env.SUPABASE_ANON_KEY) });
            return json({ error: "config_missing", message: "파일 서버 설정이 끝나지 않았습니다." }, 503, matchOrigin(origin, env.ALLOWED_ORIGINS ?? ""));
        }

        try {
            // 서명 주소는 <img> · PDF 가 어디서든 읽을 수 있어야 하므로 출처 제한을 두지 않는다(서명이 곧 허락).
            if (url.pathname.startsWith("/f/")) {
                if (request.method === "OPTIONS") return preflight("*");
                if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, 405, "*");
                return await serveSigned(request, url, env);
            }

            if (!url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404, null);

            const allowOrigin = matchOrigin(origin, env.ALLOWED_ORIGINS);
            if (origin && !allowOrigin) return json({ error: "origin_not_allowed" }, 403, null);
            if (request.method === "OPTIONS") return preflight(allowOrigin);

            const user = await authenticate(request, env, ctx);
            if (!user) return json({ error: "unauthorized", message: "로그인이 필요합니다." }, 401, allowOrigin);

            if (url.pathname.startsWith("/api/object/") && request.method === "PUT") {
                return await handleUpload(request, url, env, allowOrigin);
            }
            if (url.pathname === "/api/sign" && request.method === "POST") {
                return await handleSign(request, url, env, allowOrigin);
            }
            if (url.pathname === "/api/delete" && request.method === "POST") {
                return await handleDelete(request, env, allowOrigin);
            }
            return json({ error: "not_found" }, 404, allowOrigin);
        } catch (err) {
            console.error("unhandled", err instanceof Error ? err.message : String(err));
            return json({ error: "internal", message: "파일 서버 오류입니다." }, 500, matchOrigin(origin, env.ALLOWED_ORIGINS));
        }
    },
} satisfies ExportedHandler<Env>;

// ---------------------------------------------------------------- 인증

/**
 * Supabase 에 토큰을 직접 물어본다(/auth/v1/user). JWT 서명 방식(HS256 · 비대칭 키)에 상관없이 맞고,
 * 로그아웃 · 정지된 사용자도 Supabase 가 거절해 준다. 같은 토큰은 잠깐(60초) 기억해 요청마다 묻지 않는다.
 */
const tokenCache = new Map<string, { userId: string; until: number }>();

async function authenticate(request: Request, env: Env, ctx: ExecutionContext): Promise<{ id: string } | null> {
    const header = request.headers.get("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) return null;

    const key = await sha256Hex(token);
    const now = Date.now();
    const cached = tokenCache.get(key);
    if (cached && cached.until > now) return { id: cached.userId };

    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: env.SUPABASE_ANON_KEY.trim(), Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
        // 값은 남기지 않는다. 401 이 계속되면 wrangler tail 로 이 줄을 본다.
        // 화면 키로는 되는데 여기서 401/403 이면 SUPABASE_ANON_KEY 값이 다른 것이다.
        console.warn("auth_rejected", { status: res.status, anonKeyLength: env.SUPABASE_ANON_KEY.trim().length });
        return null;
    }
    const body = (await res.json()) as { id?: string };
    if (!body.id) return null;

    const exp = jwtExp(token);
    const until = Math.min(now + 60_000, exp ? exp * 1000 : now + 60_000);
    tokenCache.set(key, { userId: body.id, until });
    if (tokenCache.size > 2000) ctx.waitUntil(Promise.resolve(pruneCache(now)));
    return { id: body.id };
}

function pruneCache(now: number) {
    for (const [k, v] of tokenCache) if (v.until <= now) tokenCache.delete(k);
}

function jwtExp(token: string): number | null {
    try {
        const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        return typeof payload.exp === "number" ? payload.exp : null;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------- 올리기

async function handleUpload(request: Request, url: URL, env: Env, allowOrigin: string | null): Promise<Response> {
    // 화면은 경로 조각마다 encodeURIComponent 로 보낸다. 풀어서 저장해야 보기 주소(JSON 으로 받은 경로)와 키가 같다.
    const target = parseObjectPath(decodeURIComponentSafe(url.pathname.slice("/api/object/".length)));
    if (!target) return json({ error: "bad_path", message: "파일 경로가 올바르지 않습니다." }, 400, allowOrigin);
    const rule = BUCKET_RULES[target.bucket];
    if (!rule || rule.write !== "authenticated") return json({ error: "forbidden", message: "이 버킷에는 올릴 수 없습니다." }, 403, allowOrigin);

    const length = Number(request.headers.get("Content-Length") ?? "NaN");
    if (!Number.isFinite(length)) return json({ error: "length_required" }, 411, allowOrigin);
    if (length <= 0) return json({ error: "empty", message: "빈 파일은 올릴 수 없습니다." }, 400, allowOrigin);
    if (length > MAX_UPLOAD_BYTES) return json({ error: "too_large", message: "파일이 너무 큽니다(25MB까지)." }, 413, allowOrigin);
    if (!request.body) return json({ error: "empty" }, 400, allowOrigin);

    const key = `${target.bucket}/${target.path}`;
    // Supabase 의 upsert:false 와 같게 — 같은 경로가 있으면 덮어쓰지 않는다.
    // (경로에 시각 + 난수가 들어가 동시에 같은 경로로 올릴 일은 없다고 보고 먼저 확인만 한다)
    if (await env.FILES.head(key)) return json({ error: "exists", message: "같은 이름의 파일이 이미 있습니다." }, 409, allowOrigin);
    const put = await env.FILES.put(key, request.body, {
        httpMetadata: {
            contentType: request.headers.get("Content-Type") || "application/octet-stream",
            cacheControl: "private, max-age=3600",
        },
    });

    return json({ bucket: target.bucket, path: target.path, size: put.size }, 200, allowOrigin);
}

// ---------------------------------------------------------------- 보기 주소

async function handleSign(request: Request, url: URL, env: Env, allowOrigin: string | null): Promise<Response> {
    const body = (await readJson(request)) as { bucket?: unknown; paths?: unknown; expiresIn?: unknown } | null;
    const bucket = typeof body?.bucket === "string" ? body.bucket : "";
    const paths = Array.isArray(body?.paths) ? body!.paths : null;
    if (!bucket || !paths || paths.length === 0) return json({ error: "bad_request" }, 400, allowOrigin);
    if (paths.length > MAX_SIGN_PATHS) return json({ error: "too_many", message: `한 번에 ${MAX_SIGN_PATHS}개까지입니다.` }, 400, allowOrigin);

    const rule = BUCKET_RULES[bucket];
    if (!rule || rule.read !== "authenticated") return json({ error: "forbidden" }, 403, allowOrigin);

    const ttl = clampTtl(body?.expiresIn);
    const exp = Math.floor(Date.now() / 1000) + ttl;

    // 화면은 R2 에 없는 파일만 Supabase 로 다시 묻는다(옮기는 동안). 그래서 없는 것은 null 로 알려 준다.
    const results = await Promise.all(
        paths.map(async (raw) => {
            const target = typeof raw === "string" ? parseObjectPath(`${bucket}/${raw}`) : null;
            if (!target) return { path: raw, url: null, error: "bad_path" };
            const head = await env.FILES.head(`${target.bucket}/${target.path}`);
            if (!head) return { path: target.path, url: null, error: "not_found" };
            const sig = await sign(env.SIGNING_SECRET, target.bucket, target.path, exp);
            const fileUrl = `${url.origin}/f/${encodePath(target.bucket)}/${encodePath(target.path)}?exp=${exp}&sig=${sig}`;
            return { path: target.path, url: fileUrl, error: null };
        }),
    );
    return json({ expiresAt: exp, results }, 200, allowOrigin);
}

async function serveSigned(request: Request, url: URL, env: Env): Promise<Response> {
    const target = parseObjectPath(decodeURIComponentSafe(url.pathname.slice("/f/".length)));
    const exp = Number(url.searchParams.get("exp"));
    const sig = url.searchParams.get("sig") ?? "";
    if (!target || !Number.isFinite(exp) || !sig) return json({ error: "bad_request" }, 400, "*");
    if (exp < Math.floor(Date.now() / 1000)) return json({ error: "expired", message: "주소가 만료되었습니다." }, 403, "*");
    const expected = await sign(env.SIGNING_SECRET, target.bucket, target.path, exp);
    if (!timingSafeEqual(sig, expected)) return json({ error: "bad_signature" }, 403, "*");
    // 서명이 맞아도 지금 규칙에서 읽을 수 없는 버킷이면 내주지 않는다(규칙을 좁혔을 때 옛 주소를 막는다).
    if (!BUCKET_RULES[target.bucket]) return json({ error: "forbidden" }, 403, "*");

    const obj = request.method === "HEAD"
        ? await env.FILES.head(`${target.bucket}/${target.path}`)
        : await env.FILES.get(`${target.bucket}/${target.path}`);
    if (!obj) return json({ error: "not_found" }, 404, "*");

    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set("ETag", obj.httpEtag);
    headers.set("Content-Length", String(obj.size));
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cache-Control", "private, max-age=3600");
    headers.set("X-Content-Type-Options", "nosniff");
    const body = "body" in obj ? (obj as R2ObjectBody).body : null;
    return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

// ---------------------------------------------------------------- 지우기

async function handleDelete(request: Request, env: Env, allowOrigin: string | null): Promise<Response> {
    const body = (await readJson(request)) as { bucket?: unknown; paths?: unknown } | null;
    const bucket = typeof body?.bucket === "string" ? body.bucket : "";
    const paths = Array.isArray(body?.paths) ? body!.paths : null;
    if (!bucket || !paths || paths.length === 0) return json({ error: "bad_request" }, 400, allowOrigin);
    if (paths.length > MAX_DELETE_PATHS) return json({ error: "too_many" }, 400, allowOrigin);

    const rule = BUCKET_RULES[bucket];
    if (!rule || rule.delete !== "authenticated") return json({ error: "forbidden" }, 403, allowOrigin);

    const keys: string[] = [];
    for (const raw of paths) {
        const target = typeof raw === "string" ? parseObjectPath(`${bucket}/${raw}`) : null;
        if (!target) return json({ error: "bad_path", message: "파일 경로가 올바르지 않습니다." }, 400, allowOrigin);
        keys.push(`${target.bucket}/${target.path}`);
    }
    await env.FILES.delete(keys);
    return json({ deleted: keys.length }, 200, allowOrigin);
}

// ---------------------------------------------------------------- 도움 함수

/** "<bucket>/<path>" 를 나눈다. 상위 폴더로 빠지는 경로 · 빈 조각 · 제어 문자는 거절한다. */
function parseObjectPath(raw: string): { bucket: string; path: string } | null {
    if (!raw || raw.length > 1024 || raw.includes("\\") || /[\u0000-\u001f\u007f]/.test(raw)) return null;
    const parts = raw.split("/");
    if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
    const [bucket, ...rest] = parts;
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket) || rest.length === 0) return null;
    return { bucket, path: rest.join("/") };
}

function encodePath(p: string): string {
    return p.split("/").map(encodeURIComponent).join("/");
}

function decodeURIComponentSafe(p: string): string {
    try {
        return p.split("/").map(decodeURIComponent).join("/");
    } catch {
        return "";
    }
}

function clampTtl(v: unknown): number {
    const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : DEFAULT_SIGN_SECONDS;
    return Math.max(60, Math.min(MAX_SIGN_SECONDS, n));
}

async function sign(secret: string, bucket: string, path: string, exp: number): Promise<string> {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v1\n${bucket}\n${path}\n${exp}`));
    return base64url(new Uint8Array(mac));
}

function timingSafeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

function base64url(bytes: Uint8Array): string {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(s: string): Promise<string> {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function readJson(request: Request): Promise<unknown> {
    try {
        return await request.json();
    } catch {
        return null;
    }
}

/** 허용 목록과 맞으면 그 출처를 그대로 돌려준다. 한 칸의 * 는 점(.) 없는 글자들과 맞는다. */
function matchOrigin(origin: string | null, allowed: string): string | null {
    if (!origin) return null;
    for (const pattern of allowed.split(",").map((s) => s.trim()).filter(Boolean)) {
        if (pattern === origin) return origin;
        if (pattern.includes("*")) {
            const re: RegExp = new RegExp("^" + pattern.split("*").map(escapeRegExp).join("[^./]+") + "$");
            if (re.test(origin)) return origin;
        }
    }
    return null;
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function corsHeaders(allowOrigin: string | null): Record<string, string> {
    if (!allowOrigin) return {};
    return {
        "Access-Control-Allow-Origin": allowOrigin,
        "Access-Control-Allow-Methods": "GET, HEAD, PUT, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
    };
}

function preflight(allowOrigin: string | null): Response {
    if (!allowOrigin) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders(allowOrigin) });
}

function json(body: unknown, status: number, allowOrigin: string | null): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(allowOrigin) },
    });
}
