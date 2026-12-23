// 자재(구매·가공) 품목 알림: 구매를 등록하거나 고친 뒤 화면이 부른다
//   받는 값: { purchaseId }   돌려주는 값: { lines: 알린 품목 수 }
//   누구에게 무엇을 알릴지는 DB 함수가 정한다: claim_material_purchase_notifications
//   (20261223140000_material_purchase_notify_send.sql). 이미 알린 품목은 다시 나오지 않으므로 여러 번 불러도 된다.
// 품목마다 종 알림 한 줄과 웹 푸시 하나. 누르면 그 품목 상세가 열린다.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { type PushDevice, type PushMessage, readPushKeys, sendWebPush } from "../_shared/webPush.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 폰이 꺼져 있어도 하루 안에 켜면 받는다 */
const TTL_SECONDS = 24 * 60 * 60;

type ClaimedLine = {
  line_id: string;
  material_name: string;
  amount: number | string | null;
  currency: string;
  urgent: boolean;
  author_name: string;
  user_ids: string[];
};
type Device = PushDevice & { id: string; user_id: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function buildMessage(purchaseId: string, line: ClaimedLine): PushMessage & { url: string } {
  const amount = line.amount == null ? NaN : Number(line.amount);
  const amountText = Number.isFinite(amount)
    ? ` ${amount.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}${line.currency || "원"}`
    : "";
  return {
    title: `${line.urgent ? "긴급 구매" : "자재 구매"}${amountText}`,
    // 푸시 하나에 담을 수 있는 크기가 정해져 있어 긴 자재명은 자른다
    body: [line.material_name.trim().slice(0, 100), line.author_name].filter(Boolean).join(" · "),
    url: `/materials?purchase=${purchaseId}&line=${line.line_id}`,
    tag: `material-line-${line.line_id}`,
  };
}

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const keys = readPushKeys((name) => Deno.env.get(name));
    if (!supabaseUrl || !serviceRoleKey || !keys) {
      console.error("material-purchase-notify: 서버 설정 없음", { keys: Boolean(keys) });
      return json({ error: "server misconfigured" }, 500);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "login required" }, 401);
    const { data: who, error: whoError } = await admin.auth.getUser(token);
    if (whoError || !who?.user?.id) return json({ error: "login required" }, 401);

    const body = (await req.json().catch(() => null)) as { purchaseId?: unknown } | null;
    const purchaseId = body?.purchaseId;
    if (typeof purchaseId !== "string" || !UUID_RE.test(purchaseId)) return json({ error: "invalid request" }, 400);

    const { data: claimed, error: claimError } = await admin.rpc("claim_material_purchase_notifications", {
      p_purchase_id: purchaseId,
      p_actor: who.user.id,
    });
    if (claimError) {
      if (claimError.code === "42501") return json({ error: "forbidden" }, 403);
      console.error("material-purchase-notify: 알릴 품목 조회 실패", claimError);
      return json({ error: "claim failed" }, 500);
    }
    const lines = (claimed ?? []) as ClaimedLine[];
    if (lines.length === 0) return json({ lines: 0 });

    const messages = lines.map((line) => ({ line, message: buildMessage(purchaseId, line) }));

    // 종 알림. 실패해도 푸시는 보낸다
    const { error: bellError } = await admin.from("notifications").insert(
      messages.flatMap(({ line, message }) =>
        line.user_ids.map((user_id) => ({
          user_id,
          title: message.title,
          message: message.body,
          type: "other",
          meta: JSON.stringify({ kind: "material_purchase", route: message.url }),
        }))
      ),
    );
    if (bellError) console.error("material-purchase-notify: 종 알림 저장 실패", bellError);

    const { data: deviceRows, error: deviceError } = await admin
      .from("web_push_devices")
      .select("id, user_id, endpoint, p256dh, auth")
      .in("user_id", [...new Set(lines.flatMap((line) => line.user_ids))]);
    if (deviceError) console.error("material-purchase-notify: 기기 조회 실패", deviceError);
    const devices = (deviceRows ?? []) as Device[];

    const gone = new Set<string>();
    for (const { line, message } of messages) {
      await Promise.all(
        devices
          .filter((d) => line.user_ids.includes(d.user_id) && !gone.has(d.id))
          .map(async (d) => {
            try {
              const sent = await sendWebPush(d, message, keys, TTL_SECONDS);
              if (sent.result === "gone") gone.add(d.id);
              if (sent.result === "failed") console.error("material-purchase-notify: 알림 서버가 거절", sent.status);
            } catch (e) {
              // 한 기기가 실패해도 나머지는 보낸다
              console.error("material-purchase-notify: 푸시 실패", e);
            }
          }),
      );
    }
    if (gone.size > 0) {
      const { error } = await admin.from("web_push_devices").delete().in("id", [...gone]);
      if (error) console.error("material-purchase-notify: 없어진 기기 지우기 실패", error);
    }
    return json({ lines: lines.length });
  } catch (e) {
    console.error("material-purchase-notify error", e);
    return json({ error: "internal error" }, 500);
  }
});
