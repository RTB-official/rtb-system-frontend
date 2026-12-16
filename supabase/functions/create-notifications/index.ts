import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 알림을 눌렀을 때 갈 곳은 앱 안 경로("/..." 한 개)만. "//다른사이트", "/\다른사이트", 공백·제어 문자는 버린다.
const SAFE_ROUTE_RE = /^\/(?![\/\\])[^\\\s\u0000-\u001f\u007f]*$/;
const MAX_USERS = 500;
const MAX_TITLE = 200;
const MAX_MESSAGE = 2000;
const MAX_TYPE = 50;
const MAX_META = 4000;

function text(body: string, status: number) {
  return new Response(body, { status, headers: corsHeaders });
}

/** meta 안의 route/path 가 앱 안 경로가 아니면 지운다. meta 는 JSON 문자열이나 객체로 온다. */
function sanitizeMeta(meta: unknown): unknown {
  if (meta === undefined || meta === null) return null;
  let obj: Record<string, unknown> | null = null;
  let wasString = false;
  if (typeof meta === "string") {
    wasString = true;
    try {
      const parsed = JSON.parse(meta);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed;
    } catch {
      return meta; // JSON 이 아니면 화면이 경로로 쓰지 않는다
    }
  } else if (typeof meta === "object" && !Array.isArray(meta)) {
    obj = { ...(meta as Record<string, unknown>) };
  }
  if (!obj) return meta;
  for (const k of ["route", "path"]) {
    if (k in obj && !(typeof obj[k] === "string" && SAFE_ROUTE_RE.test(obj[k] as string))) delete obj[k];
  }
  return wasString ? JSON.stringify(obj) : obj;
}

serve(async (req) => {
  try {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }
    if (req.method !== "POST") return text("method not allowed", 405);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return text("server misconfigured", 500);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    // 로그인 확인 (2026-12-16 추가). 예전에는 누구나 아무에게나 알림을 넣을 수 있었다.
    // 화면은 로그인한 사람의 토큰을, 서버 쪽 호출은 service_role 키를 보낸다.
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return text("login required", 401);
    if (token !== serviceRoleKey) {
      const { data: who, error: whoError } = await admin.auth.getUser(token);
      if (whoError || !who?.user?.id) return text("login required", 401);
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return text("invalid json", 400);
    }
    const { userIds, title, message, type, meta } = body as {
      userIds?: unknown;
      title?: unknown;
      message?: unknown;
      type?: unknown;
      meta?: unknown;
    };

    if (!Array.isArray(userIds) || userIds.length === 0) {
      return text("userIds is required", 400);
    }
    if (userIds.length > MAX_USERS || !userIds.every((id) => typeof id === "string" && UUID_RE.test(id))) {
      return text("userIds must be user ids", 400);
    }
    if (typeof title !== "string" || typeof message !== "string" || typeof type !== "string" || !title || !message || !type) {
      return text("title/message/type is required", 400);
    }
    if (title.length > MAX_TITLE || message.length > MAX_MESSAGE || type.length > MAX_TYPE) {
      return text("title/message/type too long", 400);
    }

    const rowPayload: Record<string, unknown> = { title, message, type };
    const safeMeta = sanitizeMeta(meta);
    if (safeMeta !== undefined && safeMeta !== null) {
      const size = typeof safeMeta === "string" ? safeMeta.length : JSON.stringify(safeMeta).length;
      if (size > MAX_META) return text("meta too long", 400);
      rowPayload.meta = safeMeta;
    }

    const rows = [...new Set(userIds as string[])].map((user_id) => ({
      user_id,
      ...rowPayload,
    }));

    const { data, error } = await admin
      .from("notifications")
      .insert(rows)
      .select();

    if (error) {
      console.error("notifications insert failed", error);
      return text("insert failed", 500);
    }

    return new Response(JSON.stringify({ data }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("create-notifications error", e);
    return text("internal error", 500);
  }
});
