// 웹 푸시 발송용 키 한 쌍을 만든다. 실행: node scripts/create-web-push-key.mjs
//   비밀 키  → 이 PC 의 <사용자 폴더>/.rtb/web-push.env (레포 밖). 화면에 찍지 않는다
//   공개 키  → src/lib/webPushPublicKey.ts (브라우저에 공개되는 값)
// 이미 만든 키가 있으면 다시 만들지 않는다. 키가 바뀌면 등록된 기기가 모두 알림을 못 받는다.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const envPath = join(homedir(), ".rtb", "web-push.env");
const publicPath = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "webPushPublicKey.ts");

if (!existsSync(envPath)) {
    const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
    const publicKey = Buffer.concat([
        Buffer.from([4]),
        Buffer.from(jwk.x, "base64url"),
        Buffer.from(jwk.y, "base64url"),
    ]).toString("base64url");
    mkdirSync(dirname(envPath), { recursive: true });
    writeFileSync(envPath, `WEB_PUSH_PUBLIC_KEY=${publicKey}\nWEB_PUSH_PRIVATE_KEY=${jwk.d}\n`, { flag: "wx", mode: 0o600 });
    console.log("새 키를 만들었습니다.");
} else {
    console.log("이미 만든 키가 있어 그대로 씁니다.");
}

const publicKey = readFileSync(envPath, "utf8").match(/^WEB_PUSH_PUBLIC_KEY=([A-Za-z0-9_-]{87})\s*$/m)?.[1];
if (!publicKey) {
    console.error(`키 파일을 읽지 못했습니다: ${envPath}`);
    process.exit(1);
}
const source = readFileSync(publicPath, "utf8");
const next = source.replace(/WEB_PUSH_PUBLIC_KEY: string = "[^"]*"/, `WEB_PUSH_PUBLIC_KEY: string = "${publicKey}"`);
if (!next.includes(publicKey)) {
    console.error("공개 키를 넣을 자리를 찾지 못했습니다: src/lib/webPushPublicKey.ts");
    process.exit(1);
}
writeFileSync(publicPath, next);
console.log("공개 키를 src/lib/webPushPublicKey.ts 에 넣었습니다.");
console.log(`비밀 키는 ${envPath} 에만 있습니다. 레포에 넣거나 남에게 보내지 마세요.`);
