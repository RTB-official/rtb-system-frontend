# RTB 공구·자재현황 2-2차 외부 검토 보완 결과

2026-12-17 · 로컬 후보 SQL 및 애플리케이션 · **운영 미적용**

기존 보고서의 테스트 결과 중 실행 근거가 약했던 항목은 아래 실측 결과로 대체한다. 35개는 요구 시나리오 수로, 테스트 함수 개수와 다르다. 네이티브 PostgreSQL 17.12에서 2-2차 21개 테스트 성공, PGlite 17.5에서 2-1차 13개와 2-2차 20개 성공, 다중 연결 1개는 PGlite에서만 건너뛰었다. 대상 35개 시나리오는 두 환경을 합쳐 성공 35, 실패 0, 미실행 0이다. 실제 React 화면·외부 스토리지·운영 권한에 대한 검증을 뜻하지 않는다.

## 1. 원인과 수정

### 원반출 잔량·배분

- 이전에는 과거 도착 기록이 있는 칸에 최초 반출량을 통째로 귀속하고 다른 칸에서 발생한 반납도 차감했다. `open_origins`는 이제 품목·원반출·팀 루트·실제 위치·슬롯이 같은 입고를 더하고 출고를 뺀다. 반출은 자기 상세 ID, 후속 이동은 `original_line_id`를 사용한다. 역전표와 역전표가 참조한 원전표를 모두 제외한다. 출처 없는 직접 등록분에 가짜 원천을 부여하지 않는다.
- 실제 재고 기준은 계속 `inventory_stocks`다. 전표는 해당 칸에서 어느 원천에 얼마를 배정할 수 있는지 검증하는 데만 사용한다. 같은 요청에서 명시된 원천을 먼저 예약한 뒤 최초 반출 확정시각·상세 UUID 순으로 FIFO 배정한다. `arrived_at` 반환 열의 이름은 호환을 위해 유지하되 정렬값은 최초 반출 확정시각이다.
- 출발 재고·원천별 기배정량을 빼고 배분한다. 출발 행 전체 요청량, 해당 칸의 원천 잔량 및 전 칸에 걸친 원천별 요청 합계 대 미반납량을 검사한다. 단위 불일치나 추적량이 현재고보다 큰 경우 중단한다.
- 실측: 공장 10 → A 10 → A 7/B 3 → B에서 2 반납 후 **공장 2/A 7/B 1**. A 내부 공구함 왕복·같은 위치 슬롯 왕복·B에서 A로 복귀·반복 반납 단계마다 실제 수량과 원천 잔량을 비교했다. 3+7 혼합 후 2+2 이동 시 상세는 첫 원천 2+1, 둘째 1로 기록됐다.

### 미지정 재고·자동 반납

- 간편 이동에서 위치 없는 재고는 패널이 전달한 `itemSite`를 사용한다. 실제 위치가 있으면 해당 위치의 사이트를 사용한다. `confirmInventoryStockLocationMove`는 작업팀→공장을 `returnInventoryTransfer`로 보낸다. `originalLineId`는 선택 입력이며, 생략하면 서버가 잠금 후 배분한다. 작업자는 전표를 찾거나 번호를 입력할 필요가 없다.
- 추적분은 `inbound/return`, 해당 칸에 추적분이 전혀 없으면 `inbound/move`다. 일반 confirm으로 추적분을 반입하면 거부한다. 추적분과 직접 등록분이 섞인 칸에서 추적량보다 많이 반납하거나 한 전표에 두 목적을 섞으면 전부 거부한다. 먼저 추적분만 반납한 후 나머지를 별도 요청한다. 원천 없는 팀 내부 이동은 1.5차 제약상 계속 불가하다. 팀 간에는 추적분 소진 후 출처 없는 잔량에 한해 원천 없이 이동할 수 있다.
- 공장 등록 품목은 공장 미지정으로 반납 가능하다. 작업팀 등록 품목은 공장 실위치를 선택해야 한다. 팀 미지정 재고는 1.5차의 실제 팀 루트 요구로 이동할 수 없다.

### 표시 규격과 조회

- 기존 전표의 빈 배열 대신 서버가 카테고리 조상 체인, 원시 설정, 유효 입력란과 버튼 그룹, 날짜·D-day 설정, 품목 metadata, 원문 및 표시 규격을 저장한다. 4단계 이상 조상과 미분류 예외, 상속 해제, 입력란 ID·라벨 및 그룹 ID 병합, 기존 단일 버튼 목록을 처리한다. 수량·날짜를 표시 규격에서 제외하고 필드 값·단위와 선택 버튼을 정의 순서로 합쳐 `item_spec`에도 기록한다. 전표 내 동일 품목의 모든 상세는 같은 스냅샷을 공유한다.
- 시험에서 `buildInventoryItemSpecLabel`과 SQL이 모두 `17 mm · 2 kg · 롱 · 숏`을 만들었다. 상위 설정 변경과 하위 카테고리 삭제 뒤에도 해당 전표의 규격·날짜 설정·버튼·metadata가 남았다. 이전에 만들어진 전표를 고쳐 쓰지는 않는다.
- 사이트·위치(하위 포함)로 양수 재고를 먼저 좁힌 뒤 수량·상태·대표 위치·검색을 계산한다. 다른 화면에 전량 이동한 품목을 등록지에 빈 품목으로 다시 표시하지 않는다. 실제로 양수 재고가 하나도 없는 품목은 관리·삭제를 위해 등록지 목록에만 남기며 미지정 재고로 집계하지 않는다. 상세에는 선택 재고와 회사 총량을 구분한다.
- 전량 이동해 신규 도착 칸만 필요한 경우 기존 ID를 옮긴다. 기존 칸에 합산하면서 **이번 이동으로** 비워진 출발 행은 모든 상세 기록 후 0일 때만 삭제한다. 1.5차 `from_stock_id`는 이력 UUID이며 현행 재고 FK가 아니다. 기존 0행의 일괄 삭제·병합은 없다. 기존 0행과 미지정 동일 슬롯이 공존할 때 위치 삭제의 `SET NULL`이 UNIQUE와 충돌할 수 있으므로 적용 전 별도 점검이 필요하다.

### 멱등성·잠금·권한 전환

- 두 공개 RPC의 SQL 시그니처는 유지한다. 비공개 `process_transfer`가 인증, 입력 정규화·내장 SHA-256, 요청별 트랜잭션 advisory 잠금, 기존 결과 확인, 데이터 잠금, 배분, 전표 및 재고 쓰기, 총량 검사를 공통 처리한다. 같은 사용자·본문이면 재고 검증 전 기존 결과를 반환하고 충돌 시 기존 전표를 노출하지 않는다. 기존 MD5 후보본은 미적용 전제이며 구 해시 이력의 변환은 하지 않았다.
- 품목 UUID 순 `FOR UPDATE` → 관련 위치·조상 UUID 순 `FOR SHARE` → 최초 반출 상세 UUID 순 `FOR SHARE` → 해당 품목의 출발·도착 포함 재고 UUID 순 `FOR UPDATE`. 없는 도착 칸은 품목 잠금 및 칸 advisory 잠금과 UNIQUE로 보호한다. 같은 품목의 이동은 다른 칸이라도 직렬화될 수 있다. 헤더·전체 상세를 먼저 기록하고 재고 반영 후 반납도 품목별 총량을 비교한다. 팀 내부 이동은 팀 전체 합계도 비교한다.
- 클라이언트는 `requestId`를 전달할 수 있다. 패널은 출발 ID·revision·도착·수량이 같은 미완료 요청의 ID를 재사용한다. 성공 또는 입력 변경 시 구분한다. 탭 종료·새로고침을 넘는 요청 보관은 하지 않는다.
- `inventory_create_item`에도 이동과 같은 로그인·`admin/staff`·프로필 이름 검사를 적용했다. `inventory_edit_stocks`는 전환 전에도 명시적으로 거부하고 전환 후 실행권을 회수한다. 기존 품목 편집의 수량·위치 조작을 비활성화하고 변경 명령이 남아 있으면 저장 자체를 중단한다. 기본정보·사진 변경과 신규 초기 재고는 기존 전용 경로로 처리한다. 일반 수량 조정은 미개방이다.
- 전환 파일은 승인 플래그 외에 공개 RPC 6개 시그니처·실행권·보안 모드·고정 검색 경로, 내부 함수와 스키마 접근권, 조회·수정·삭제에 필요한 권한을 검사한다. 회수 후 익명·인증 역할의 테이블 및 열 쓰기 권한과 구 함수 실행권 잔존 여부를 점검한다. 플래그 누락과 정보 RPC 실행권 누락 시 전환 실패를 재현했다. 플래그는 검증 책임자의 승인 표시이지 구버전 차단이나 스테이징 시험의 자동 증명이 아니다.

## 2. 실제 검증 대응표

아래 테스트명은 `tests/inventory-phase2-2.test.cjs`의 번호 뒤 이름이다. 32번은 별도 2-1차 파일이다. 각 행의 성공은 오른쪽 검증에 한정한다.

| # | 테스트명 | 실제 확인한 결과 | 판정 |
|---|---|---|---|
| 1 | multi-shelf dispatch | 공장 3·9·13 → 잔여 2·7·12, 팀 1·2·1 | 성공 |
| 2 | explicit return and EA decimal | 반납 purpose, 공장 2·팀 1, 동일 반납 재시도 결과 | 성공 |
| 3 | bin ledger, slot, re-entry and repeated returns | A→B 3개, 두 팀 루트 UUID 및 7/3 | 성공 |
| 4 | bin ledger, slot, re-entry and repeated returns | A 공구함1→2 4개, 2개 복귀, 원천·팀 합계 | 성공 |
| 5 | factory relocation and merge | 공장 선반 간 이동 후 3/2 | 성공 |
| 6 | bin ledger, slot, re-entry and repeated returns | 동일 공구함 빈 슬롯→S→빈 슬롯 수량·원천 | 성공 |
| 7 | factory relocation and merge | 같은 칸 이동 예외 | 성공 |
| 8 | unlocated via popover API and retry | 위치·위치 사이트 NULL에서 실제 TS 간편 이동, 미지정 복귀 | 성공 |
| 9 | factory relocation and merge | 5 중 2 부분 이동 | 성공 |
| 10 | factory relocation and merge | 남은 3 전량 이동, 1행 잔존 | 성공 |
| 11 | factory relocation and merge | 목적지 기존 2+3=5 | 성공 |
| 12 | factory relocation and merge | 없던 선반 B에 수량 2 생성 | 성공 |
| 13 | multi-shelf dispatch | 반환 전표 ID의 실제 상세 3개와 각 품목 총량 | 성공 |
| 14 | multi-shelf dispatch | 출발 선반 세 곳 각각 차감 | 성공 |
| 15 | aggregate, insufficient batch and fault after slip | 같은 5개 재고에 3+3 거부, 원행 동일 | 성공 |
| 16 | aggregate, insufficient batch and fault after slip | 2개 중 한 품목 부족 시 양쪽 원행·상세 불변 | 성공 |
| 17 | aggregate, insufficient batch and fault after slip | 상세 2개·도착 2행 확인 후 예외 주입, 헤더·상세 없음, 재고·revision 복원 | 성공 |
| 18 | finite quantities and exact decimal | 음수·0·NaN·±Infinity·NULL 거부, numeric 19자리 소수 보존 | 성공 |
| 19 | explicit return and EA decimal | EA 1.5 반납 거부 | 성공 |
| 20 | replay and conflict | 같은 ID 재시도 시 replayed, 전표 ID 일치 및 목적지 2 유지 | 성공 |
| 21 | replay and conflict | 다른 사용자 및 다른 메모 각각 거부 | 성공 |
| 22 | stale revision and inbound bypass | 오래된 출발 revision 거부 | 성공 |
| 23 | scoped query before status, search and counts | 전체 10·공장 7·작업팀 3·A 2·B 1, 0행·상태·초성·타 사이트 위치 검색 | 성공 |
| 24 | FIFO split, reservations, explicit origin and over-return | 상세 원천·수량 순서, 중복 지정 및 초과 반납 거부 | 성공 |
| 25 | stale revision and inbound bypass | 추적 재고의 일반 inbound 거부 | 성공 |
| 26 | bin ledger, slot, re-entry and repeated returns | 팀 간 이동·B 반납·팀 내부 이동 모두 최초 상세 UUID 일치 | 성공 |
| 27 | cutover direct DML denied, lifecycle and photos | 전환 후 INSERT·UPDATE·DELETE 모두 42501 | 성공 |
| 28 | stale info, blocked edit, cutover registration | 신규 등록 ID와 초기 1개 조회 | 성공 |
| 29 | stale info, blocked edit, cutover registration | 비고 반영 및 전체 재고 행 동일 | 성공 |
| 30 | stale info, blocked edit, cutover registration | 이동 전 상세로 저장, 7+3=10 유지 | 성공 |
| 31 | immutable history, incomplete commit, constraints and reversal exclusion | 수정·삭제 차단, 누락 상세 COMMIT 실패, NULL 중복·수량·슬롯 제약, 역전표 쌍 집계 제외 | 성공 |
| 32 | inventory-phase2-1.test.cjs | 원본 13개 모두 성공, 실패·건너뜀 0 | 성공 |
| 33 | cutover direct DML denied, lifecycle and photos | 전환 후 등록·4개 반출·2개 자동 반납·사진 교체·정보 수정·양수 삭제 보호·빈 품목 및 위치 삭제 | 성공 |
| 34 | independent sessions: replay, stale source, new destination, opposite moves, return, delete | 네이티브 6종 실제 대기와 커밋 결과. PGlite에서는 skip | 성공 |
| 35 | deferred check_complete commits under authenticated | 명시적 BEGIN, authenticated 확인, COMMIT 성공, 도착 1개 조회 | 성공 |

추가 5개 테스트도 성공했다. 동시각 원천 UUID 정렬과 명시 예약 우선, 반납 중 총량 변조 감지 및 롤백, 직접 등록분 혼합 차단, 불완전한 전환 거부, 상속 스냅샷 보존이다. 27·33번 묶음에서는 미인증·업무 역할 외 사용자의 생성/이동 거부, 관리자 이동도 확인했다.

## 3. 실행 환경과 한계

Windows, Node.js 26.13.1. 아래 명령은 프로젝트 의존성 파일을 변경하지 않는다. 테스트는 기존 DB 주소를 받지 않고 임시 로컬 클러스터 또는 메모리 DB에 시험 스키마를 구성한다.

```powershell
npm exec --yes --package=embedded-postgres@17.12.0-beta.19 -- node --test --test-reporter=spec tests/inventory-phase2-2.test.cjs
npm exec --yes --package=@electric-sql/pglite@0.3.14 -- node --test --test-reporter=spec tests/inventory-phase2-1.test.cjs tests/inventory-phase2-2.test.cjs
npm exec --yes --package=typescript@5.9.3 -- tsc -p tsconfig.json --noEmit --pretty false
npm run build
```

- 네이티브 시험은 서로 다른 백엔드 2개와 관찰 연결을 사용했다. 첫 트랜잭션을 열어 두고 두 번째 요청의 `pg_blocking_pids`에 첫 PID가 나온 뒤 커밋했다. 동시 confirm·return 재전송은 각각 전표 1개 결과 재사용, 동일 출발·반대 방향 경합은 두 번째 `IV002`, 서로 다른 출발→빈 목적지는 1행 2개, 이동 중 위치 삭제는 `23514` 거부였다. 최종 총량 12개 유지. 반복 부하·모든 격리 수준·복잡한 부분 취소 경합 시험은 아니다.
- 타입 검사 **실패**: 수정 전후 각각 86건. 위치 번호를 제외한 파일·진단 코드·메시지의 중복 포함 목록을 비교해 추가·제거 0건이었다. `inventoryApi.ts`의 기존 필드 타입·metadata 재조회 타입 오류와 `InventoryCategoryView.tsx`의 기존 TS7022 포함. 수정 범위 외 오류는 변경하지 않았다. IDE 린트 신규 오류 없음.
- `npm run build` **성공**(16.24초). CSS 선택자 최적화 경고와 1,500kB 초과 청크 경고가 남았다.
- Supabase·Postgres 지침에 따라 실행권·검색 경로와 잠금 순서를 검토했다. Supabase 클라이언트는 테스트 어댑터이며 실제 TypeScript API와 PostgreSQL 함수·제약·RLS를 실행했다. 사진은 파일 전송을 메모리 대역으로 대체하고 DB 행과 업로드·정리 호출을 확인했다. 실제 브라우저 클릭, 외부 파일 저장소, PostgREST·운영/스테이징 통합 검증은 미실행이다.

## 4. 정책 검토와 전달 파일

현재 `admin`과 `staff`가 등록·이동·반납 가능하며 팀별 차등은 없다. 품목 작성자 여부는 기존 삭제 RLS와 별개로 팀 권한의 근거가 아니다. 이름 매칭이나 신규 소속 정책을 추가하지 않았다. 선택지는 현행 전 직원 허용 유지, 관리자 한정, 별도 직원 UUID↔작업팀 루트 UUID 매핑과 업무별 권한 도입이다. 소속 변경·공장 담당자·타 팀 인수 권한 결정이 선행되어야 한다. 팀 루트 재편 시에는 기존 미반납 칸과 팀 UUID 대조도 필요하다.

기존 `inventory-phase2-2-report.md` 및 패치, 1.5·2-1차 SQL은 그대로 두었다. 기존 2-2차 보고서의 SQL 사본 대신 아래 **수정된 두 파일**을 검토해야 한다. 운영 데이터·스키마·권한·RLS 변경, 운영 배포, 마이그레이션 적용·repair, Git 커밋·푸시 없음.

- `supabase/phase2-2/inventory_transfer_rpc.sql`
- `supabase/phase2-2/post_cutover_permissions.sql` (미적용)
- `src/lib/inventoryApi.ts`
- `src/pages/Materials/MaterialStatusPage.tsx`
- `src/pages/Materials/inventory/InventoryItemForm.tsx`
- `src/pages/Materials/inventory/InventoryItemSidePanel.tsx`
- `src/pages/Materials/inventory/InventoryLocationView.tsx`
- `tests/inventory-phase2-2.test.cjs`

`inventory-phase2-2-fix-changes.patch`는 작업 시작 시점의 미커밋 파일 사본 대비 위 8개만 포함한다(+1,299/−683). 보고서와 패치 자체는 제외했다. 별도 시작본 사본에서 `git apply --check`와 실제 적용 후 LF 기준 전체 내용 일치를 확인했다. 이미 보완된 현재 작업 트리에 재적용하지 않는다.
