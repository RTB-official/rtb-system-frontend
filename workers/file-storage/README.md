# rtb-file-storage (파일 Worker)

Supabase Storage 대신 Cloudflare R2 버킷 `rtb-system-files` 에 파일을 두고, 이 Worker 가 문지기를 한다.
R2 는 Supabase 로그인을 모르므로 화면은 R2 에 직접 붙지 않고 이 Worker 를 거친다.

| 요청 | 하는 일 |
|---|---|
| `PUT /api/object/<bucket>/<path>` | 올리기. 같은 경로가 있으면 409 (Supabase `upsert: false` 와 같음). `X-Upsert: 1` 이면 덮어쓰기 |
| `POST /api/sign` `{ bucket, paths[], expiresIn }` | 보기 주소. R2 에 없거나 볼 권한이 없는 파일은 `url: null` |
| `POST /api/delete` `{ bucket, paths[] }` | 지우기. 권한이 없는 파일은 남기고 `skipped` 로 알려 준다 (Supabase 와 같음) |
| `GET /f/<bucket>/<path>?exp&sig` | 서명 주소로 파일 내주기 (로그인 없이, 서명 · 만료 확인) |
| `GET /p/<bucket>/<path>` | 공개 버킷 파일 내주기 (로그인 없이). 지금은 `board-option-images` 하나뿐(글 본문에 공개 주소가 저장돼 있어서). R2 에 없으면 Supabase 공개 주소로 넘긴다. `personal-expense-receipts` · `board-attachments` 는 2026-12-16 부터 로그인한 사람만 (`/api/sign`) |

- `/api/*` 는 `Authorization: Bearer <Supabase 로그인 토큰>` 이 필요하다. Worker 가 Supabase `/auth/v1/user` 로 확인한다.
- R2 안의 키는 `<버킷>/<경로>` — DB 의 `storage_bucket` + `storage_path` 를 그대로 이어 붙인 모양이다.
- 권한 규칙은 `src/index.ts` 의 `BUCKET_RULES` 에만 있다. 목록에 없는 버킷은 전부 거절한다.
  2026-12-15 Supabase Storage 정책을 버킷마다 그대로 옮겼다(관리자 · 본인 폴더 · 경영팀 · 공무팀 admin 등).
  관리자 · 부서 · 직책은 그 사람의 토큰으로 `profiles` 를 읽어 판단하고, 60초 동안 기억한다(권한 변경이 그만큼 늦게 반영).
- `email-assets` 는 옮기지 않는다. 이미 보낸 메일 · 메일 서버가 Supabase 주소를 쓰고 있다.
- `corporate-card-receipts` 는 등록 DB 함수가 저장소를 확인하므로
  `supabase/migrations/20261215120000_corporate_card_receipts_r2.sql` 을 먼저 실행한 뒤 스위치에 넣는다.

## 처음 올리기 (R2 가 있는 Cloudflare 계정 — 사이트 계정과 다르다)

```powershell
cd C:\RTB\rtb-system-frontend\workers\file-storage
npm install
npx wrangler login                     # 브라우저에서 R2 계정으로 로그인
npx wrangler secret put SUPABASE_ANON_KEY   # 화면 .env 의 VITE_SUPABASE_ANON_KEY 와 같은 값
npx wrangler secret put SIGNING_SECRET      # 아무도 모르는 긴 값 (아래 명령으로 만든다)
npx wrangler deploy
```

`SIGNING_SECRET` 만들기: `-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Max 256) })`
이 값이 바뀌면 이미 나간 보기 주소가 모두 무효가 된다.

올린 뒤 나오는 주소(`https://rtb-file-storage.<이름>.workers.dev`)를 화면 빌드 환경변수에 넣는다.

## 화면 쪽 스위치 (Vercel · Cloudflare Pages 환경변수)

| 이름 | 값 |
|---|---|
| `VITE_FILE_STORAGE_URL` | Worker 주소 |
| `VITE_FILE_STORAGE_BUCKETS` | R2 로 옮긴 버킷, 쉼표 목록 (예: `work-log-recipts`) |

둘 중 하나라도 비면 모든 버킷이 Supabase 를 쓴다. 되돌릴 때도 이 값을 지우고 다시 배포하면 된다.

## 버킷을 하나 더 옮길 때

1. `C:\RTB\r2-migration\copy-bucket.ps1` 로 복사 · 비교
2. `BUCKET_RULES` 에 그 버킷의 규칙을 더하고 `npx wrangler deploy`
3. 그 버킷을 쓰는 화면 코드가 `src/lib/fileStorage.ts` 를 거치는지 확인
4. `VITE_FILE_STORAGE_BUCKETS` 에 이름을 더하고 화면 배포
5. 복사 시작 시각 이후 파일 다시 복사 · 비교 → Supabase 쪽 삭제

## 로컬 시험

`.dev.vars` 에 `SUPABASE_ANON_KEY`, `SIGNING_SECRET` 를 적고 `npx wrangler dev --local`. `--local` 은 이 PC 안의 가짜 R2 를 쓴다.
