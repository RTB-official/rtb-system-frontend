/**
 * rtb-file-storage — Supabase Storage 를 대신하는 R2 문지기 Worker.
 *
 * 하는 일
 *   PUT  /api/object/<bucket>/<path>   올리기 (X-Upsert: 1 이면 덮어쓰기)   (로그인 필요)
 *   POST /api/sign                     보기 주소 받기                       (로그인 필요)
 *   POST /api/delete                   지우기                               (로그인 필요)
 *   GET  /f/<bucket>/<path>?exp&sig    파일 내주기 (서명 주소로만)
 *   GET  /p/<bucket>/<path>            공개 버킷 파일 내주기 (Supabase 공개 버킷과 같음)
 *
 * R2 안의 키는 "<버킷 이름>/<원래 경로>" 이다. DB 의 storage_bucket + storage_path 를 그대로 이어 붙인 모양이라
 * DB 를 고치지 않고 Supabase 에서 옮겨 올 수 있다.
 *
 * 권한 규칙은 BUCKET_RULES 에만 있다. 지금 Supabase Storage 정책을 그대로 옮긴 것이다(2026-12-15 확인).
 * 목록에 없는 버킷은 전부 거절한다.
 */

export interface Env {
    FILES: R2Bucket;
    SUPABASE_URL: string;
    /** 쉼표 목록. 한 칸에 * 를 쓸 수 있다: https://*.rtb-system-frontend.pages.dev */
    ALLOWED_ORIGINS: string;
    /** wrangler secret — Supabase anon(publishable) 키. 로그인 토큰 확인 · 구성원 정보 조회에 쓴다 */
    SUPABASE_ANON_KEY: string;
    /** wrangler secret — 서명 주소용 비밀값. openssl rand -hex 32 */
    SIGNING_SECRET: string;
}

// ---------------------------------------------------------------- 권한 규칙

interface Profile {
    role: string | null;
    department: string | null;
    position: string | null;
}

/** 요청한 사람. 구성원 정보(profiles)는 규칙이 필요로 할 때만 한 번 읽는다. */
interface Who {
    id: string;
    email: string;
    profile: () => Promise<Profile | null>;
}

type Check = (who: Who, path: string) => boolean | Promise<boolean>;

interface BucketRule {
    /** "public" 이면 로그인 없이 /p/ 주소로 누구나 읽는다(Supabase 공개 버킷) */
    read: "public" | Check;
    /** 새 파일 올리기 (Supabase INSERT 정책) */
    write?: Check;
    /** 같은 경로 덮어쓰기 (Supabase UPDATE 정책). 없으면 덮어쓰기 불가 */
    update?: Check;
    /** 지우기 (Supabase DELETE 정책). 없으면 지우기 불가 */
    delete?: Check;
    /** 올릴 수 있는 파일 종류 (Supabase allowed_mime_types) */
    mime?: string[];
}

const anyone: Check = () => true;
/** storage.foldername(name)[1] = auth.uid() — 첫 폴더가 내 id */
const ownFolder: Check = (who, path) => {
    const parts = path.split("/");
    return parts.length >= 2 && parts[0] === who.id;
};
const isAdmin: Check = async (who) => (await who.profile())?.role === "admin";
/** public.user_can_use_corporate_card() 와 같은 조건: 공무팀 admin */
const corporateCardUser: Check = async (who) => {
    const p = await who.profile();
    return p?.role === "admin" && p?.department === "공무팀";
};
const passportWriter: Check = async (who) => {
    const p = await who.profile();
    return p?.role === "admin" || p?.department === "경영팀" || p?.position === "대표";
};
/** 자재 구매 영수증을 지울 수 있는 사람(이메일 @ 앞부분). Supabase 정책과 같은 목록 */
const MATERIAL_RECEIPT_DELETERS = ["mw.park", "brian.ko"];
const materialReceiptDeleter: Check = (who) =>
    MATERIAL_RECEIPT_DELETERS.includes(who.email.split("@")[0].toLowerCase());

const or = (...checks: Check[]): Check => async (who, path) => {
    for (const c of checks) if (await c(who, path)) return true;
    return false;
};
const and = (...checks: Check[]): Check => async (who, path) => {
    for (const c of checks) if (!(await c(who, path))) return false;
    return true;
};

const adminOrOwn = or(isAdmin, ownFolder);

const BUCKET_RULES: Record<string, BucketRule> = {
    "work-log-recipts": {
        read: anyone, write: anyone, delete: anyone,
        mime: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
    },
    // Supabase 에서는 공개 버킷이었지만 영수증 · 첨부는 로그인한 사람만 보게 좁혔다 (2026-12-16).
    "personal-expense-receipts": { read: anyone, write: anyone },
    "board-attachments": { read: anyone, write: anyone, delete: anyone },
    "board-option-images": { read: "public", write: ownFolder },
    "corporate-card-receipts": {
        read: and(ownFolder, corporateCardUser),
        write: and(ownFolder, corporateCardUser),
        delete: ownFolder,
    },
    "inventory-item-photos": { read: anyone, write: ownFolder, update: ownFolder, delete: or(ownFolder, isAdmin) },
    "material-purchase-receipts": {
        read: anyone,
        write: ownFolder,
        delete: or(ownFolder, materialReceiptDeleter, isAdmin),
    },
    "invoice-excel-templates": { read: anyone },
    "passport-photos": { read: adminOrOwn, write: or(passportWriter, ownFolder) },
    "profile-photos": { read: adminOrOwn, write: adminOrOwn, update: adminOrOwn, delete: adminOrOwn },
    "signatures": { read: adminOrOwn, write: adminOrOwn, update: adminOrOwn, delete: adminOrOwn },
    "safe-slogans": { read: anyone, write: anyone, update: anyone, delete: anyone },
    "vehicle-registrations": { read: isAdmin, write: isAdmin, update: isAdmin, delete: isAdmin },
};

async function canRead(rule: BucketRule, who: Who, path: string): Promise<boolean> {
    return rule.read === "public" ? true : await rule.read(who, path);
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_SIGN_PATHS = 200;
const MAX_DELETE_PATHS = 200;
/** 지금 화면이 1년짜리 서명 주소를 쓰고 있어 같은 상한을 둔다 */
const MAX_SIGN_SECONDS = 60 * 60 * 24 * 365;
const DEFAULT_SIGN_SECONDS = 60 * 60;
/** 같은 사람의 로그인 · 구성원 정보를 기억하는 시간. 권한을 바꾸면 이만큼 늦게 반영된다 */
const CACHE_MS = 60_000;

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
            // 서명 주소 · 공개 주소는 <img> · PDF 가 어디서든 읽을 수 있어야 하므로 출처 제한을 두지 않는다.
            if (url.pathname.startsWith("/f/") || url.pathname.startsWith("/p/")) {
                if (request.method === "OPTIONS") return preflight("*");
                if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, 405, "*");
                return url.pathname.startsWith("/f/") ? await serveSigned(request, url, env) : await servePublic(request, url, env);
            }

            if (!url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404, null);

            const allowOrigin = matchOrigin(origin, env.ALLOWED_ORIGINS);
            if (origin && !allowOrigin) return json({ error: "origin_not_allowed" }, 403, null);
            if (request.method === "OPTIONS") return preflight(allowOrigin);

            const who = await authenticate(request, env, ctx);
            if (!who) return json({ error: "unauthorized", message: "로그인이 필요합니다." }, 401, allowOrigin);

            if (url.pathname.startsWith("/api/object/") && request.method === "PUT") {
                return await handleUpload(request, url, env, who, allowOrigin);
            }
            if (url.pathname === "/api/sign" && request.method === "POST") {
                return await handleSign(request, url, env, who, allowOrigin);
            }
            if (url.pathname === "/api/delete" && request.method === "POST") {
                return await handleDelete(request, env, who, allowOrigin);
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
const tokenCache = new Map<string, { id: string; email: string; until: number }>();
const profileCache = new Map<string, { profile: Profile | null; until: number }>();

async function authenticate(request: Request, env: Env, ctx: ExecutionContext): Promise<Who | null> {
    const header = request.headers.get("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) return null;

    const key = await sha256Hex(token);
    const now = Date.now();
    let user = tokenCache.get(key);
    if (!user || user.until <= now) {
        const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
            headers: { apikey: env.SUPABASE_ANON_KEY.trim(), Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
            // 값은 남기지 않는다. 401 이 계속되면 wrangler tail 로 이 줄을 본다.
            // 화면 키로는 되는데 여기서 401/403 이면 SUPABASE_ANON_KEY 값이 다른 것이다.
            console.warn("auth_rejected", { status: res.status, anonKeyLength: env.SUPABASE_ANON_KEY.trim().length });
            return null;
        }
        const body = (await res.json()) as { id?: string; email?: string };
        if (!body.id) return null;
        const exp = jwtExp(token);
        user = { id: body.id, email: body.email ?? "", until: Math.min(now + CACHE_MS, exp ? exp * 1000 : now + CACHE_MS) };
        tokenCache.set(key, user);
        if (tokenCache.size > 2000 || profileCache.size > 2000) ctx.waitUntil(Promise.resolve(pruneCache(now)));
    }

    const id = user.id;
    let loaded: Promise<Profile | null> | null = null;
    return {
        id,
        email: user.email,
        // 이 사람의 토큰으로 읽는다(profiles 는 로그인한 사람이면 읽을 수 있다). 실패하면 관리자 아님으로 본다.
        profile: () => (loaded ??= loadProfile(env, token, id)),
    };
}

async function loadProfile(env: Env, token: string, id: string): Promise<Profile | null> {
    const now = Date.now();
    const cached = profileCache.get(id);
    if (cached && cached.until > now) return cached.profile;
    try {
        const res = await fetch(
            `${env.SUPABASE_URL}/rest/v1/profiles?select=role,department,position&id=eq.${encodeURIComponent(id)}`,
            { headers: { apikey: env.SUPABASE_ANON_KEY.trim(), Authorization: `Bearer ${token}`, Accept: "application/json" } },
        );
        if (!res.ok) {
            console.warn("profile_lookup_failed", { status: res.status });
            return null; // 실패는 기억하지 않는다. 다음 요청에서 다시 묻는다.
        }
        const rows = (await res.json()) as Profile[];
        const profile = rows[0] ?? null;
        profileCache.set(id, { profile, until: now + CACHE_MS });
        return profile;
    } catch (err) {
        console.warn("profile_lookup_failed", err instanceof Error ? err.message : String(err));
        return null;
    }
}

function pruneCache(now: number) {
    for (const [k, v] of tokenCache) if (v.until <= now) tokenCache.delete(k);
    for (const [k, v] of profileCache) if (v.until <= now) profileCache.delete(k);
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

async function handleUpload(request: Request, url: URL, env: Env, who: Who, allowOrigin: string | null): Promise<Response> {
    // 화면은 경로 조각마다 encodeURIComponent 로 보낸다. 풀어서 저장해야 보기 주소(JSON 으로 받은 경로)와 키가 같다.
    const target = parseObjectPath(decodeURIComponentSafe(url.pathname.slice("/api/object/".length)));
    if (!target) return json({ error: "bad_path", message: "파일 경로가 올바르지 않습니다." }, 400, allowOrigin);
    const rule = BUCKET_RULES[target.bucket];
    if (!rule) return json({ error: "forbidden", message: "이 버킷에는 올릴 수 없습니다." }, 403, allowOrigin);

    const contentType = request.headers.get("Content-Type") || "application/octet-stream";
    if (rule.mime && !rule.mime.includes(contentType.split(";")[0].trim().toLowerCase())) {
        return json({ error: "bad_type", message: "올릴 수 없는 파일 종류입니다." }, 415, allowOrigin);
    }

    const length = Number(request.headers.get("Content-Length") ?? "NaN");
    if (!Number.isFinite(length)) return json({ error: "length_required" }, 411, allowOrigin);
    if (length <= 0) return json({ error: "empty", message: "빈 파일은 올릴 수 없습니다." }, 400, allowOrigin);
    if (length > MAX_UPLOAD_BYTES) return json({ error: "too_large", message: "파일이 너무 큽니다(25MB까지)." }, 413, allowOrigin);
    if (!request.body) return json({ error: "empty" }, 400, allowOrigin);

    const key = `${target.bucket}/${target.path}`;
    const upsert = request.headers.get("X-Upsert") === "1";
    const exists = Boolean(await env.FILES.head(key));
    // Supabase 와 같게: 없으면 INSERT 권한, 있으면 덮어쓰기(upsert) 때만 UPDATE 권한으로 바꾼다.
    if (exists && !upsert) return json({ error: "exists", message: "같은 이름의 파일이 이미 있습니다." }, 409, allowOrigin);
    const check = exists ? rule.update : rule.write;
    if (!check || !(await check(who, target.path))) {
        return json({ error: "forbidden", message: "이 파일을 올릴 권한이 없습니다." }, 403, allowOrigin);
    }

    const put = await env.FILES.put(key, request.body, {
        httpMetadata: {
            contentType,
            cacheControl: rule.read === "public" ? "public, max-age=3600" : "private, max-age=3600",
        },
    });
    return json({ bucket: target.bucket, path: target.path, size: put.size }, 200, allowOrigin);
}

// ---------------------------------------------------------------- 보기 주소

async function handleSign(request: Request, url: URL, env: Env, who: Who, allowOrigin: string | null): Promise<Response> {
    const body = (await readJson(request)) as { bucket?: unknown; paths?: unknown; expiresIn?: unknown } | null;
    const bucket = typeof body?.bucket === "string" ? body.bucket : "";
    const paths = Array.isArray(body?.paths) ? body!.paths : null;
    if (!bucket || !paths || paths.length === 0) return json({ error: "bad_request" }, 400, allowOrigin);
    if (paths.length > MAX_SIGN_PATHS) return json({ error: "too_many", message: `한 번에 ${MAX_SIGN_PATHS}개까지입니다.` }, 400, allowOrigin);

    const rule = BUCKET_RULES[bucket];
    if (!rule) return json({ error: "forbidden" }, 403, allowOrigin);

    const ttl = clampTtl(body?.expiresIn);
    const exp = Math.floor(Date.now() / 1000) + ttl;

    // 화면은 R2 에 없는 파일만 Supabase 로 다시 묻는다(옮기는 동안). 그래서 없는 것은 null 로 알려 준다.
    // 볼 권한이 없는 파일도 null 이다(Supabase 도 그 파일의 주소를 만들어 주지 않는다).
    const results = await Promise.all(
        paths.map(async (raw) => {
            const target = typeof raw === "string" ? parseObjectPath(`${bucket}/${raw}`) : null;
            if (!target) return { path: raw, url: null, error: "bad_path" };
            if (!(await canRead(rule, who, target.path))) return { path: target.path, url: null, error: "forbidden" };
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
    // 서명이 맞아도 지금 규칙 목록에 없는 버킷이면 내주지 않는다.
    if (!BUCKET_RULES[target.bucket]) return json({ error: "forbidden" }, 403, "*");
    return await serveObject(request, env, target, "private, max-age=3600");
}

/**
 * 공개 버킷(Supabase 에서 public 이던 버킷)만. 로그인 없이 읽는다.
 * 옮기는 동안 R2 에 아직 없는 파일은 Supabase 공개 주소로 넘긴다.
 */
async function servePublic(request: Request, url: URL, env: Env): Promise<Response> {
    const target = parseObjectPath(decodeURIComponentSafe(url.pathname.slice("/p/".length)));
    if (!target) return json({ error: "bad_request" }, 400, "*");
    if (BUCKET_RULES[target.bucket]?.read !== "public") return json({ error: "forbidden" }, 403, "*");
    const res = await serveObject(request, env, target, "public, max-age=3600");
    if (res.status !== 404) return res;
    const fallback = `${env.SUPABASE_URL}/storage/v1/object/public/${encodePath(target.bucket)}/${encodePath(target.path)}`;
    return new Response(null, { status: 302, headers: { Location: fallback, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
}

async function serveObject(request: Request, env: Env, target: { bucket: string; path: string }, cacheControl: string): Promise<Response> {
    const key = `${target.bucket}/${target.path}`;
    const obj = request.method === "HEAD" ? await env.FILES.head(key) : await env.FILES.get(key);
    if (!obj) return json({ error: "not_found" }, 404, "*");

    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set("ETag", obj.httpEtag);
    headers.set("Content-Length", String(obj.size));
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cache-Control", cacheControl);
    headers.set("X-Content-Type-Options", "nosniff");
    const body = "body" in obj ? (obj as R2ObjectBody).body : null;
    return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

// ---------------------------------------------------------------- 지우기

/**
 * Supabase remove() 와 같게: 지울 권한이 있는 파일만 지우고, 권한이 없는 파일은 남긴 채 오류 없이 끝낸다.
 * (화면 코드가 그 동작을 전제로 DB 정리를 이어 간다)
 */
async function handleDelete(request: Request, env: Env, who: Who, allowOrigin: string | null): Promise<Response> {
    const body = (await readJson(request)) as { bucket?: unknown; paths?: unknown } | null;
    const bucket = typeof body?.bucket === "string" ? body.bucket : "";
    const paths = Array.isArray(body?.paths) ? body!.paths : null;
    if (!bucket || !paths || paths.length === 0) return json({ error: "bad_request" }, 400, allowOrigin);
    if (paths.length > MAX_DELETE_PATHS) return json({ error: "too_many" }, 400, allowOrigin);

    const rule = BUCKET_RULES[bucket];
    if (!rule) return json({ error: "forbidden" }, 403, allowOrigin);

    const keys: string[] = [];
    const skipped: string[] = [];
    for (const raw of paths) {
        const target = typeof raw === "string" ? parseObjectPath(`${bucket}/${raw}`) : null;
        if (!target) return json({ error: "bad_path", message: "파일 경로가 올바르지 않습니다." }, 400, allowOrigin);
        if (rule.delete && (await rule.delete(who, target.path))) keys.push(`${target.bucket}/${target.path}`);
        else skipped.push(target.path);
    }
    if (keys.length > 0) await env.FILES.delete(keys);
    return json({ deleted: keys.length, skipped }, 200, allowOrigin);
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
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Upsert",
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
