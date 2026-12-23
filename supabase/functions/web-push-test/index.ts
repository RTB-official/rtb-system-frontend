// 알림 관리 「테스트 알림」: 로그인한 사람이 지금 쓰는, 본인이 등록한 기기 한 대로만 시험 알림을 보낸다
//   받는 값: { endpoint, testId }
//   돌려주는 값: { result: "sent" | "gone" | "failed" }
//   DB: web_push_devices (20261223090000_web_push_devices.sql)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { readPushKeys, sendWebPush } from "../_shared/webPush.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const keys = readPushKeys((name) => Deno.env.get(name));
    if (!supabaseUrl || !serviceRoleKey || !keys) {
      console.error("web-push-test: 서버 설정 없음", { keys: Boolean(keys) });
      return json({ error: "server misconfigured" }, 500);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "login required" }, 401);
    const { data: who, error: whoError } = await admin.auth.getUser(token);
    if (whoError || !who?.user?.id) return json({ error: "login required" }, 401);

    const body = (await req.json().catch(() => null)) as { endpoint?: unknown; testId?: unknown } | null;
    const endpoint = body?.endpoint;
    const testId = body?.testId;
    if (typeof endpoint !== "string" || endpoint.length > 1000 || typeof testId !== "string" || !UUID_RE.test(testId)) {
      return json({ error: "invalid request" }, 400);
    }

    // 본인 기기만. 등록 때 주소를 검사했으므로 DB 에 있는 주소로만 요청이 나간다
    const { data: device, error } = await admin
      .from("web_push_devices")
      .select("id, endpoint, p256dh, auth")
      .eq("endpoint", endpoint)
      .eq("user_id", who.user.id)
      .maybeSingle();
    if (error) {
      console.error("web-push-test: 기기 조회 실패", error);
      return json({ error: "device lookup failed" }, 500);
    }
    if (!device) return json({ result: "gone" });

    const sent = await sendWebPush(
      device,
      {
        title: "테스트 알림",
        body: "이 기기로 자재 구매 알림을 받습니다.",
        url: "/materials/notifications",
        tag: "web-push-test",
        testId,
      },
      keys,
      60,
    );
    if (sent.result === "gone") {
      const { error: deleteError } = await admin.from("web_push_devices").delete().eq("id", device.id);
      if (deleteError) console.error("web-push-test: 없어진 기기 지우기 실패", deleteError);
    }
    if (sent.result === "failed") console.error("web-push-test: 알림 서버가 거절", sent.status);
    return json({ result: sent.result });
  } catch (e) {
    console.error("web-push-test error", e);
    return json({ error: "internal error" }, 500);
  }
});
