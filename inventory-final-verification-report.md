# RTB 공구·자재 위치이동 1~4차 최종 통합 검증

2026-12-17 KST · 판정: **로컬 통합 시험 통과, 운영 전환 보류**

운영에는 전표 테이블·재고 버전·신규 RPC가 아직 없다. 마이그레이션 이력이 로컬과 일치하지 않으며 실제 Supabase 인증·PostgREST·Storage를 포함한 스테이징 리허설과 구버전 차단 승인이 남았다. 프론트만 먼저 배포하거나 전체 마이그레이션을 밀어 넣으면 안 된다. 아래 86개 시험 통과는 운영 승인이나 실서비스 무중단 보장이 아니다.

운영 `RTB-System`에는 프로젝트 정보·이력·카탈로그·이상치 집계 SELECT만 사용했다. 운영 재고를 복제하거나 변경하지 않았다. 모든 쓰기·장애 주입은 임시 로컬 DB와 합성 데이터에서만 수행했다. 5차 조회/이력 UI, 운영 적용·이력 변경·배포·Git commit/push 없음.

## 1. 운영 구조와 기존 이력

- 운영 PostgreSQL 17.6 계열. `inventory-final-migrations.json`에 마이그레이션 이름별 양측 버전 전수 대조를 수록했다. 로컬 73, 운영 68. 이름·버전 일치 1, 이름 같고 버전 다름 42, 로컬만 30, 운영만 25. 이 수치는 파일명과 이력 기준이다. 30개를 누락 SQL로 판정한 것이 아니며 전체 운영 DDL 본문과 로컬 파일의 바이트 일치를 확인한 것도 아니다.
- 재고 관련 이름 기준으로 일치 1, 버전 차이 11, 로컬만 2, 운영만 1이다. 예: `inventory_status_phase1` 로컬 20261026013818 / 운영 20261026013923, `inventory_category_hashtags_merge` 로컬 20261217110000 / 운영 20261217004734(운영 최신). `inventory_category_form_fields`는 로컬에만 있지만 운영 `inventory_categories.metadata`는 이미 존재한다. 운영에만 `20261209010738_seed_uncategorized_inventory_category`가 있다. `20261217113942_inventory_transfers_phase1`은 운영 이력과 실제 객체를 대조한 결과 **미설치**로 확인했다.
- 운영 기존 5개 테이블 모두 RLS 활성. categories/locations 정책 각각 2개, items/stocks/item_photos 각각 4개. 카테고리 계층과 metadata, 위치 site/parent, 품목 site/metadata, 재고 item_id/location_id/slot_code/quantity, 사진 참조, profiles.id/name/role을 확인했다. 재고 FK는 품목 삭제 CASCADE, 위치 삭제 SET NULL. 재고 PK와 item_id/location_id 인덱스는 있으나 신규 칸 유일 인덱스는 없다.
- 전표 2개 테이블·전표 시퀀스·내부 스키마·품목/재고 `revision` 없음. 신규 공개 함수 8개 이름(confirm/return/reverse/create/info/delete item/delete location/edit stocks) 중 설치 0개. 2차 후보는 `supabase/phase2-*`에 있어 migrations 폴더 실행만으로는 설치되지 않는다.
- 집계 시점 재고 109행 전부 공장 위치 미지정. 기존 슬롯 사용·팀 양수 칸·재고행 없는 품목·중복 칸·슬롯 양끝 공백·수량 0/음수/비유한·EA 소수·고아 위치·양수 사이트 불일치·다른 사이트 부모·루트에서 도달 불가한 위치·빈 품목명/단위/위치명·직원/관리자 빈 이름은 각각 0. 현재 상태를 영구 전제로 삼지 말고 동결 후 재점검한다.

## 2. 발견 사항과 로컬 수정

강화한 역전표 회귀의 최초 결과는 22개 중 19개 성공, 3개 실패였다. 오류 메시지 불일치와 실제 잘못된 취소 성공을 구분했다.

1. **동시 반납/팀 이동과 취소**: 품목 잠금 전에 후속 전표를 검사해 다른 트랜잭션의 커밋을 놓쳤다. 최초 재현에서는 후속 차단 대신 잔량 부족이 반환됐다. 기존 시험은 성공 또는 오류 어느 쪽도 허용했다. `inventory_transfer_reversal.sql`에서 품목을 정렬 잠금한 뒤 READ COMMITTED에서 후속 전표를 다시 읽도록 순서를 바꿨다. 이제 실제 대기와 후속 전표 오류, 남은 수량을 모두 단언한다. 순서 판정은 문장 시작 시간·무작위 UUID가 아닌 전표 발급 순번을 사용한다. `TR-날짜-전역순번` 형식과 순번 비초기화가 전제다.
2. **반납 후 재출고**: 일반 공장 이동은 반납의 원반출 ID를 이어받지 않는다. 공장 기존량과 합쳐진 뒤 일부를 다시 내보내도 반납 취소가 성공했다. 반납 도착 칸을 소비한 후속 이동도 차단한다. 10개 중 4개 반출, 2개 반납, 1개 재이동에서 반납 취소 거절 → 후속부터 취소 → 팀 4개·회사 10개 복원을 확인했다.
3. **빈 위치 삭제**: 수량 0인 칸을 가진 위치의 삭제가 SET NULL을 통해 기존 미지정 칸과 충돌했다. `inventory_item_writes.sql`에서 양수·미반납 보호 후 삭제 대상 위치의 수량이 0인 행만 정리한다. 기존 미지정 1행과 수량 3개가 유지됐다.
4. **슬롯 문자**: 역전표가 구분자 `|`를 포함한 슬롯을 문자열 분해하면서 잘못 조회할 수 있었다. 품목·위치·슬롯 컬럼별로 합계를 구하도록 바꾸고 `S|1` 왕복 시험을 통과했다.
5. **브라우저 종료·응답 유실**: 기존 4차는 오류를 받은 뒤에만 sessionStorage에 기록했다. 단건 바로 이동은 메모리만 사용했다. `useInventoryTransferCart.ts`와 `transferAmbiguousStore.ts`에서 두 경로를 통합하고, 전송 전에 같은 출처의 사용자·화면 사업장별 localStorage에 요청 ID, 원본 행과 revision, 경로·슬롯·메모·이동 유형·fingerprint를 기록하고 읽어 확인한다. 서명 사진 URL은 저장하지 않는다. 구 탭의 sessionStorage도 조회한다. Web Locks로 탭 간 제출을 직렬화하고 저장/잠금 불가 시 전송하지 않는다.
6. **복구 오판**: 오류 문구 정규식과 수동 해제를 제거했다. `inventoryApi.ts`가 SQLSTATE를 유지하고 응답 필수 필드를 검사한다. 정상 성공 또는 확인된 업무 오류는 잠금을 풀고, 불명확한 오류·불완전 응답·ID 충돌은 보존한다. 이전 요청의 권한이 사라져도 미처리로 간주하지 않는다. 수량/경로/메모/비우기 변경과 취소로 신규 ID 발급을 막고 확인 대화상자에서 원본 재시도 또는 지원용 요청 ID를 제공한다. 자동 재전송이나 TTL 해제는 없다.
7. **반응형과 테스트 분리**: 계정·사이트 변경 시 `MaterialStatusPage` 내부 상태를 분리했다. PC 전환 언마운트에서 패널 history를 정리하고, 닫은 뒤 다음 뒤로가기가 무시되는 상태를 제거했다. 이동 확인·종료·비우기·경로 교환·복구 등 최상위 확인창을 먼저 처리한다. DEV 경로로 fixture 사용을 제한했고 운영 빌드의 실행 JS에서 미리보기 경로·mock 전역명·fixture 토크렌치 ID 및 전용 청크가 검출되지 않았다. 이 마지막 검사는 산출물 문자열/파일 검사다.
8. **설치 경계**: `phase2-3/post_cutover_permissions.sql`의 RLS·전표 직접 쓰기 권한 검사를 보강했다. `scripts/inventory-final-sql.cjs`로 동일한 검토 원본 5개를 `supabase/inventory-final-cutover.sql` 한 트랜잭션으로 결합했다. 승인 표시 없음·중복 설치 거부, 커밋 직전 강제 실패 후 객체와 권한 롤백, 정상 설치 및 기존 합성 109행의 ID/위치/슬롯/수량 불변·revision 0을 확인했다. DB 공개 RPC 시그니처는 유지했다.

## 3. 검증 결과

최종 두 실행의 `node:test` 기준 **47 + 39 = 86개 성공, 실패 0, 건너뜀 0**. 여러 동작을 하나의 시험으로 묶은 경우도 있다. 이전 실행이나 리허설 횟수는 더하지 않았다.

- 네이티브 PostgreSQL 17.12: 2-2차 21개, 최종 2-3차 26개(이 중 브라우저 연계 1개). 임시 클러스터, 독립 연결, 실제 SQL 함수·제약·트리거·정책. 2-2는 단계별 설치, 2-3은 최종 단일 설치본. Supabase 계정과 Storage는 로컬 모형이며 기존 마이그레이션 중 재고에 필요한 부분만 재생했다.
- PGlite 17.5: 2-1차 13개. 등록·초기 재고, 메타데이터·기본정보 부분 수정, 오래된 폼, 삭제, 사진 실패·정리, 버전 충돌. 과거 오류를 재현하는 기준선 시험 및 2-1 단계에서만 허용되는 수정도 포함한다. 최종 권한 확인과 구분한다.
- 3차·4차 26개: Playwright 실제 브라우저 9개, 로직/fixture/저장소 단위 12개, 파일 존재·문자열 계약 5개. 위 네이티브 연계 1개를 더한 **브라우저 사용 시험은 총 10개**다. 기존 4차 보완 보고서의 10건 전체가 브라우저였던 것은 아니다.
- `npm run build` 성공. CSS 선택자 경고 6개, vendor 순환 청크 및 1,500 kB 초과 경고 잔존. `tsc 5.9.3 --noEmit`은 **전체 실패**, 변경 전 87건 → 최종 82건. 재고 필드 타입, metadata 없는 목록 재조회, 위치 경로 타입 추론 5건을 수정했으며 최종 `src/lib/inventoryApi.ts`, `src/pages/Materials/`, `src/App.tsx` 진단은 0건이다. 다른 모듈은 수정하지 않았다. 변경 파일 IDE 진단 및 대상 `git diff --check` 오류 없음.

### DB 업무·멱등성·권한

- 공장 반출, 팀 간 이동, 동일 팀 내부 이동, 공장 이동, 미지정·슬롯·기존 칸 합치기, 다수 원천 FIFO·명시 배분, 일부/전량/반복 반납, 초과 반납 거부를 검증했다. 기존 형태를 모사한 109개 가상 미지정 칸 중 한 칸 7개에서 3개 반출, 1개 미지정 반납 → 5개, 후속부터 취소 후 미지정 7개 한 행으로 복원됐다.
- 관리자만 전표 전체 취소 가능. 직원·빈 사유·이중 취소·역전표 재취소·삭제된 원위치·유효 후속이 있으면 거부한다. 다품목과 여러 원천, 역순 취소, 전표 상세 작성 중 오류의 전량 롤백을 시험했다.
- 별도 PostgreSQL 백엔드와 `pg_blocking_pids`로 실제 대기를 확인했다. 동일 ID 동시 재요청은 기존 전표, 같은 출발의 서로 다른 요청은 오래된 revision 거부, 빈 목적지 병합·반대 방향·반납·삭제·역전표 경합, 수량 합계 초과·부족·비유한 수량·EA 소수 거부를 확인했다. 부하 시험이나 모든 격리 수준의 증명은 아니다.
- 4차 보고서의 해시 검증 추가 제안과 달리 **기존 2-2 후보 SQL에 이미 구현**되어 있었다. `process_transfer`가 정렬·정규화한 JSONB에 내장 SHA-256을 적용한다. `request_id` 전역 UNIQUE, `request_hash` 32바이트, 요청별 트랜잭션 잠금, 동일 작성자·동일 해시인 경우 재고 검증 전에 `replayed=true`로 반환한다. 역전표는 대상·정리한 사유도 대조한다. 동일 ID에 다른 작성자/메모/수량/슬롯/revision/취소 사유를 보내면 충돌한다. 브라우저 fingerprint는 서버 해시를 대신하지 않는다.
- 로컬 최종 7개 테이블 RLS, 공개 RPC 실행권과 내부 스키마 분리, `anon`·`authenticated`의 재고 직접 DML 및 `inventory_edit_stocks` 비허용, 직접 전표 쓰기 비허용, 정보 변경 후 재고 보존을 검사했다. 기존 UI의 기본정보 저장은 재고 변경을 허용하지 않고 위치 바로 변경도 전표 경로를 사용한다. 운영에서는 기존 정책과 구조만 읽었다. **구버전의 모든 기능이나 접속 자체를 차단한 것은 아니다.** 기존 품목·사진·마스터 쓰기, 세션·캐시와 최소 클라이언트 버전은 별도 통제 대상이다.

### 실제 브라우저와 장애 주입

- Windows Playwright 1.49.1, Chromium 계열 159, 재시작 시험은 Edge 영속 임시 프로필. 외부 HTTP 요청을 차단한 DEV `MaterialStatusPage`에서 실행했다. 로그인·운영 데이터 없이 합성 fixture를 사용했다.
- 모바일 390px에서 확정 → 다른 연결이 품목 잠금 보유 → 실제 DB 쿼리 대기 확인 → **브라우저 종료 후** 잠금 해제·커밋 → 같은 프로필로 1280px 재기동 → 원본 재확정. 최초/재시도 본문과 ID 동일, 전표번호를 가진 동일 전표 ID, `replayed=false → true`, 전표 1건, 목적지 1개, 회사 3개.
- PC 상세 위치 바로 변경 → 실제 커밋 후 응답 대신 연결 종료 오류 주입 → 새로고침 후 장바구니에서 재시도. 동일한 전표 1건·목적지 1개·회사 3개. 추가로 API 응답에서 전표번호가 빠진 경우 성공으로 처리하지 않고 같은 ID 재응답으로 복구했다.
- 두 장애 시험은 Playwright 바인딩에서 합성 식별자만 로컬 UUID로 바꾸고 실제 TypeScript API와 PostgreSQL을 호출한다. 브라우저 종료는 정상 프로필 종료이고, 실제 인터넷 단절·전원 차단·PostgREST 연결 취소나 물리 기기 시험이 아니다. 그 외 9개 브라우저 시험은 RPC 대역이다.
- 패널 열기/닫기 5회 및 push 횟수·라우터 상태 보존, X·배경·뒤로가기, 수량 변경 10회 후 선택과 수량 유지, 확인창·종료창 우선, 연속 터치 3회에 RPC 1회, fingerprint 불일치 실제 제출 시 호출 0회, 최신 재고 적용 후 성공, PC 위치 교환 취소/확인, 저장 실패와 다른 탭 잠금 중 호출 0회, 360/390/430px·가로 740×360·768px 전환을 확인했다.

## 4. 이전 단계 잔여 및 운영 승인 조건

- **해결 또는 확인**: 1~2차 재고 분산 조회·미지정 유일성·원천 잔량·동시성·전체 역전표·구 재고 쓰기 권한, 3~4차 모바일·최신 재고 재확인·브라우저 종료 및 재응답·회전·개발 경로 빌드 분리. 시험용 사진은 저장소 내 실사진이 없어 기존 SVG다.
- **운영 전 필수**: 이력 차이와 변경 등록 방식 승인, 실제 역할/소속·퇴직자 정책 및 구버전 차단 승인, 스테이징에서 Auth·PostgREST·스키마 캐시·Storage/R2·실단말·카메라·카테고리 편집 및 복원 리허설. 대량 이력 성능·자정 경합·타 서비스와의 경합은 별도 확인한다. 앱 전체 타입 실패를 릴리스 정책에 따라 처리한다.
- **정책/범위**: 직원 UUID와 팀 소관 매핑, 팀 재편 시 잔량 귀속, 미추적분의 팀 내부 이동, 수량 조정·단위 환산, 부분 줄 취소, 보관기간·일련번호 정책은 임의로 확대하지 않았다. 부분 반납과 부분 취소는 다르다. 전표번호는 KST 날짜와 전역 순번이며 후속 판정이 순번에 의존하므로 초기화하거나 형식을 바꾸지 않는다. 5차 이력·역전표 UI는 보류했다.
- **복구 범위**: 전용 결과 조회 RPC는 없다. 같은 ID 재시도는 조회가 아니라 미처리 이동을 실제 실행할 수도 있다. 저장된 메모·품목 표시 데이터는 같은 브라우저 출처에 남으므로 공용 단말 사용 정책과 개인정보 보관 승인이 필요하다. 키 분리는 접근권한 통제가 아니다. HTTPS 및 Web Locks와 지속 저장소가 필요하다. 다른 기기·프로필, 저장소 삭제/손상, 장기 권한 상실은 자동 복구하지 않는다. 수동 판단은 `inventory-deployment-guide.md`에 따른다.

## 5. 변경 위치와 재현

SQL 원본은 `supabase/phase2-1/inventory_item_writes.sql`, `supabase/phase2-3/inventory_transfer_reversal.sql`, `supabase/phase2-3/post_cutover_permissions.sql`. 단일 설치 후보는 `supabase/inventory-final-cutover.sql`이며 **원본과 중복 적용 금지**. 앱은 `src/App.tsx`, `src/lib/inventoryApi.ts`, `src/pages/Materials/MaterialStatusPage.tsx`, `inventory/InventoryItemSidePanel.tsx`, `InventoryCategoryView.tsx`, `inventory/transfer/`의 훅·저장소·패널·바·endpoint·fixture/미리보기를 수정했다. 관련 `tests/`와 `scripts/`도 포함한다.

기존 프로젝트 루트와 의존성이 필요하다. ZIP은 리뷰용이며 독립 실행 프로젝트가 아니다. 로컬에 Playwright 1.49.1과 Edge, npm 캐시의 아래 고정 버전이 준비된 조건이다. 브라우저는 별도 터미널의 `npm run dev -- --host localhost --port 5196 --strictPort`에 연결한다. ZIP 작성 전 일반 Vite를 종료하면 Windows 파일 감시 충돌을 피할 수 있다.

```powershell
$env:CAPTURE_BASE_URL='http://localhost:5196'
$env:RTB_FINAL_BROWSER='1'
node scripts/inventory-final-sql.cjs
npm exec --offline --yes --package=embedded-postgres@17.12.0-beta.19 -- node --test tests/inventory-phase2-2.test.cjs tests/inventory-phase2-3.test.cjs
npm exec --offline --yes --package=@electric-sql/pglite@0.3.14 -- node --test tests/inventory-phase2-1.test.cjs tests/inventory-phase3-cart.test.cjs tests/inventory-phase3-fix-cart.test.cjs tests/inventory-phase4-mobile.test.cjs tests/inventory-phase4-fix-behavior.test.cjs
npm run build
npm exec --offline --yes --package=typescript@5.9.3 -- tsc -p tsconfig.json --noEmit --pretty false
node scripts/inventory-final-review.cjs
```

`RTB-inventory-final-review.zip`은 보고서·가이드·이력 대조 JSON·후보 SQL과 원본·시험용 기존 SQL·변경 소스·테스트·생성 스크립트·`SHA256SUMS.txt`를 포함한다. 2-1/2-2의 권한 템플릿과 과거 API 가이드는 회귀 시험 의존성이지 최종 적용 지침이 아니다. 운영 데이터 행·환경파일·브라우저 프로필은 포함하지 않는다.
