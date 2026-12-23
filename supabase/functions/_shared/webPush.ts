// 웹 푸시 한 건 보내기. 외부 라이브러리 없이 표준 암호화(WebCrypto)만 쓴다
//   내용 암호화: RFC 8291 (aes128gcm) · 서버 확인용 서명: RFC 8292 (VAPID)
// 키: node scripts/create-web-push-key.mjs 로 만들어 Supabase 비밀값에 넣는다
//   WEB_PUSH_PUBLIC_KEY · WEB_PUSH_PRIVATE_KEY

export type PushDevice = { endpoint: string; p256dh: string; auth: string };
export type PushKeys = { publicKey: string; privateKey: string; subject: string };
/** public/sw.js 가 읽는 내용 */
export type PushMessage = { title: string; body: string; url?: string; tag?: string; testId?: string };
/** gone: 기기 쪽에서 등록이 없어져 다시 보낼 수 없다. DB 에서 지워야 한다 */
export type PushResult = { result: "sent" | "gone" | "failed"; status: number };

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

function decode(base64url: string): Bytes {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function encode(bytes: Uint8Array): string {
  let raw = "";
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((n, p) => n + p.length, 0)));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(secret: Bytes, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8),
  );
}

/** 그 기기만 풀 수 있게 내용을 암호화한다 */
async function encrypt(device: PushDevice, text: string): Promise<Bytes> {
  const devicePublic = decode(device.p256dh);
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const oncePublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const peer = await crypto.subtle.importKey("raw", devicePublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256));

  const secret = await hkdf(
    shared,
    decode(device.auth),
    concat(enc.encode("WebPush: info\0"), devicePublic, oncePublic),
    32,
  );
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const contentKey = await hkdf(secret, salt, concat(enc.encode("Content-Encoding: aes128gcm\0")), 16);
  const nonce = await hkdf(secret, salt, concat(enc.encode("Content-Encoding: nonce\0")), 12);

  const aes = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  // 끝의 2 는 「마지막 조각」 표시
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2]))),
  );
  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, recordSize, new Uint8Array([oncePublic.length]), oncePublic, body);
}

/** 우리 서버가 보낸 것이라는 서명 */
async function authorization(endpoint: string, keys: PushKeys): Promise<string> {
  const pub = decode(keys.publicKey);
  const key = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: encode(pub.slice(1, 33)),
      y: encode(pub.slice(33, 65)),
      d: keys.privateKey,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const part = (o: unknown) => encode(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: keys.subject,
  })}`;
  const sign = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned)),
  );
  return `vapid t=${unsigned}.${encode(sign)}, k=${keys.publicKey}`;
}

/** Supabase 비밀값에서 키를 읽는다. 없으면 null */
export function readPushKeys(get: (name: string) => string | undefined): PushKeys | null {
  const publicKey = get("WEB_PUSH_PUBLIC_KEY")?.trim();
  const privateKey = get("WEB_PUSH_PRIVATE_KEY")?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: "https://rtb-kor.com" };
}

export async function sendWebPush(
  device: PushDevice,
  message: PushMessage,
  keys: PushKeys,
  ttlSeconds: number,
): Promise<PushResult> {
  const res = await fetch(device.endpoint, {
    method: "POST",
    headers: {
      Authorization: await authorization(device.endpoint, keys),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeconds),
      Urgency: "high",
    },
    body: await encrypt(device, JSON.stringify(message)),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  await res.body?.cancel();
  if (res.status >= 200 && res.status < 300) return { result: "sent", status: res.status };
  return { result: res.status === 404 || res.status === 410 ? "gone" : "failed", status: res.status };
}
