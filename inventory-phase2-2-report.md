# RTB 공구·자재 관리 2-2차 — 재고 이동 RPC·연동·실제 위치 조회

작성 기준: 2026-12-17 KST · 로컬 구현 및 PGlite 격리 시험 · **운영 미적용**

**결론:** `confirm_inventory_transfer` / `return_inventory_transfer`로 이동전표·재고 증감을 한 트랜잭션에서 처리한다. 간편 위치이동은 `inventory_edit_stocks` move를 쓰지 않고 전표 RPC로 전환했다. 목록·필터는 위치 있는 재고는 `inventory_locations.site`, 미지정은 `inventory_items.site` 기준으로 본다. 운영 DB·권한·RLS는 변경하지 않았다.

표기: **[확인]** 저장소·운영 SELECT로 확인한 사실, **[구현]** 이번 로컬 변경, **[시험]** 격리 검증, **[제안]** 후속, **[미검증]** 범위 밖.

---

## 1. 작업 목표 및 완료 범위

[구현] `inventory_stocks`를 현재고 유일 기준으로 유지한 채, 이동 확정 시 인증·멱등·잠금·전표·수량 증감·총량 검증을 한 RPC 트랜잭션으로 수행한다. 5종 이동 유형, FIFO 원반출, 반납 RPC, 컷오버용 create/권한 SQL, TS 장바구니 계약(UI 없음), 위치이동 연동, 실제 위치 기반 사이트 조회, 자동화 테스트를 완료했다.

[범위 밖] PC/모바일 장바구니 UI, 복잡한 역전표·부분 반납 경합(2-3차), 운영 배포·권한 적용, 임의 수량 조정 일반 개방.

---

## 2. 신규·수정 파일 전체 경로

### 신규
1. `C:\\project\\rtb-system-frontend\\supabase\\phase2-2\\inventory_transfer_rpc.sql`
2. `C:\\project\\rtb-system-frontend\\supabase\\phase2-2\\post_cutover_permissions.sql`
3. `C:\\project\\rtb-system-frontend\\tests\\inventory-phase2-2.test.cjs`
4. `C:\\project\\rtb-system-frontend\\inventory-phase2-2-report.md`
5. `C:\\project\\rtb-system-frontend\\inventory-phase2-2-changes.patch`
6. `C:\\project\\rtb-system-frontend\\.phase2-2-baseline\\` (2-1 완료 스냅샷, 패치 기준)

### 수정 (2-2분)
1. `src/lib/inventoryApi.ts` — 위치 기반 site 필터, 이동/반납 API, 위치이동→confirm
2. `src/pages/Materials/inventory/InventoryItemSidePanel.tsx` — site 가시성·confirmInventoryStockLocationMove
3. `src/pages/Materials/inventory/InventoryLocationMovePopover.tsx` — 전표 RPC 연동
4. `tests/inventory-phase2-1.test.cjs` — IV002 메시지 정규식 호환(회귀)

### 보존(미수정 원본)
- `supabase/migrations/20261217113942_inventory_transfers_phase1.sql`
- `supabase/phase2-1/inventory_item_writes.sql`
- `supabase/phase2-1/post_cutover_permissions.sql`

---

## 3. 기존 2-1차 대비 변경사항

| 영역 | 2-1차 | 2-2차 |
|------|-------|-------|
| 위치이동 | `inventory_edit_stocks` move | `confirm_inventory_transfer` |
| edit_stocks | add/set/remove/move | move·위치 변경 차단; 수량 set은 별도 정책 |
| create_item | INVOKER→edit_stocks | DEFINER+내부 `apply_initial_stocks` (컷오버 후도 등록 가능) |
| 전표 | 스키마만(1.5) | confirm/return RPC 실처리 |
| 목록 site | `items.site` 우선 | 재고 위치 site / 미지정은 item.site |
| 제약 | revision 트리거 | qty finite, slot trim, UNIQUE NULLS NOT DISTINCT |

---

## 4. 최종 DB 구조 및 Mermaid ERD

1.5 전표 + 2-1 revision + 2-2 제약/인덱스를 합친 구조다. 운영에는 아직 미적용.

```mermaid
erDiagram
  inventory_items ||--o{ inventory_stocks : has
  inventory_locations ||--o{ inventory_stocks : holds
  inventory_transfers ||--|{ inventory_transfer_items : lines
  inventory_items ||--o{ inventory_transfer_items : snapshotted
  inventory_stocks ||--o{ inventory_transfer_items : from_stock
  inventory_transfer_items ||--o| inventory_transfer_items : original_line
  profiles ||--o{ inventory_transfers : created_by

  inventory_stocks {
    uuid id PK
    uuid item_id
    uuid location_id "NULL=미지정"
    text slot_code
    numeric quantity ">=0 finite"
    bigint revision
  }
  inventory_transfers {
    uuid id PK
    uuid request_id UK
    bytea request_hash
    text transfer_type
    text purpose
    text from_site
    text to_site
  }
```

추가: `inventory_stocks_item_bin_uidx (item_id, location_id, slot_code) NULLS NOT DISTINCT`, `quantity_finite`, `slot_trim`.

---

## 5. 신규 RPC 전체 목록

| 함수 | 역할 | SECURITY |
|------|------|----------|
| `confirm_inventory_transfer` | 이동 확정 | DEFINER |
| `return_inventory_transfer` | 원반출 기반 반납 | DEFINER |
| `inventory_create_item` (교체) | 신규+초기재고 | DEFINER |
| `inventory_edit_stocks` (교체) | move 차단, 직접 수량/위치 우회 제한 | INVOKER 계열 유지·강화 |
| `inventory_transfer_internal.*` | 잠금·FIFO·apply_move·경로·권한 | DEFINER, EXECUTE 비공개 |

기존 유지: `inventory_update_item_info`, `inventory_delete_item`, 위치 삭제 등 2-1.

---

## 6. RPC별 입력·반환·호출 예시

### confirm_inventory_transfer
입력: `p_request_id, p_transfer_type, p_from_scope, p_from_location_id, p_to_scope, p_to_location_id, p_lines, p_memo`

lines 요소: `from_stock_id, item_id, expected_revision, from_location_id, from_slot_code, to_location_id, to_slot_code, quantity, original_line_id?`

반환: `{ transfer_id, transfer_no, confirmed_at, line_count, affected_item_ids, replayed }`

```ts
await confirmInventoryTransfer({
  requestId: crypto.randomUUID(),
  transferType: 'dispatch',
  fromScope: 'site', fromLocationId: null,
  toScope: 'location', toLocationId: teamBoxId,
  lines: [{ fromStockId, itemId, expectedRevision, fromLocationId: shelfId,
    fromSlotCode: '', toLocationId: teamBoxId, toSlotCode: '', quantity: 1 }],
});
```

### return_inventory_transfer
입력: `p_request_id, p_to_location_id(공장), p_lines[{original_line_id, from_stock_id, expected_revision, quantity, to_slot_code?}]`, `p_memo`

동일 반환 형태. 원반출 없는 inbound 우회는 거부.

---

## 7. 실제 전표 생성 및 재고 이동 처리 순서

1. `assert_staff` + `actor_name` (auth.uid / profiles)
2. 유형·scope 검증, 요청 정규화 → `request_hash`
3. 동일 request_id 멱등 검사(내용·사용자 일치 시 replay, 불일치 시 충돌·전표 미노출)
4. 라인 정렬 후 출발 stock/item `FOR UPDATE`, revision·위치·슬롯·수량 검증
5. FIFO 원반출 분리(필요 시)
6. 출발 재고별 요청 합산 ≤ 보유량
7. 이동 전 회사(및 team_relocation 시 팀) 총량 스냅샷
8. **헤더 INSERT → 상세 INSERT** (1.5 트리거가 이동 전 재고를 봄)
9. `apply_move_qty` (advisory lock → 차감/합산/전량 relocate)
10. 총량 재검증 → COMMIT (오류 시 전체 ROLLBACK)

---

## 8. 이동 전후 재고 데이터 예시

[시험] 공장 전체 → 안재훈팀/공구함1

| 시점 | 위치 | 품목 | 수량 |
|------|------|------|------|
| 전 | A-01-01 | 토크렌치 | 3 |
| 전 | A-01-02 | 스패너17 | 9 |
| 전 | A-01-03 | 스패너24 | 13 |
| 후 | A-01-01 | 토크렌치 | 2 |
| 후 | A-01-02 | 스패너17 | 7 |
| 후 | A-01-03 | 스패너24 | 12 |
| 후 | 공구함1 | 위 3종 | 1 / 2 / 1 |

전표 1건·상세 3건. 회사 총량 불변. `replayed=false`, `transfer_no` ~ `TR-YYYYMMDD-N`.

---

## 9. 동시성 및 잠금 순서

1. request_id 유니크(헤더)
2. 출발 stock id 오름차순 `FOR UPDATE`
3. item `FOR UPDATE`
4. 목적지 bin: `pg_advisory_xact_lock(hash(item|loc|slot))` 후 SELECT FOR UPDATE / INSERT
5. 전량 이동 시 중간 총량 0 방지: 목적지 없으면 동일 행 relocate

[미검증] 실제 다중 연결 PostgreSQL 동시성(§22). PGlite는 단일 연결.

---

## 10. 중복 요청 및 재시도

- 동일 사용자 + 동일 request_id + 동일 hash → 기존 결과 + `replayed: true` (재차감 없음)
- 동일 request_id + 다른 내용/사용자 → `23505` 「중복 요청이 충돌합니다」(기존 전표 미노출)
- 멱등 검사는 재고 부족·revision 검사 **이전**

hash: 정규화 JSON의 md5 이중 결합(pgcrypto 비의존).

---

## 11. 원반출 추적 및 FIFO

- dispatch 상세 id = original_line_id 기준
- team_transfer / team_relocation / return 시 유지·분리
- `open_origins`: 미반납 잔량 + 현재 팀·위치·슬롯 도착 이력, `arrived_at` 오름차순
- 한 요청 수량이 여러 원반출을 포함하면 상세 행 분리
- 출처 없는 팀 재고: team_relocation 거부; team_transfer는 origin 없이 잔량 이동 허용(보고·제한). 임의 원반출 생성 금지

---

## 12. 반납 처리

`return_inventory_transfer`: purpose=return, 공장 도착지 필수, original_line_id 필수. 잔량·현재 보유·revision 검증 후 전표→재고. 원반출 열린 inbound는 「반납 전표로 처리」.

복잡한 역전표·부분 반납 경합은 2-3차.

---

## 13. 재고 중복 및 음수 방지 제약

- `quantity >= 0 AND < Infinity`
- slot 앞뒤 공백 CHECK
- UNIQUE (item_id, location_id, slot_code) NULLS NOT DISTINCT
- [확인] 운영 SELECT 시 중복 bin 0건(적용 전 전제)
- 0수량 출발 행: **유지**(DELETE 회수·FK·이력·UNIQUE 호환). 전량 이동은 relocate 또는 0행 유지

---

## 14. 미지정 위치 및 다중 슬롯

- 공장 unlocated ↔ 위치/슬롯 이동 허용
- 작업팀 unlocated 거부
- 동일 위치·다른 슬롯 허용 / 동일 위치·동일 슬롯 거부
- 공장 scope=site: 여러 선반 출발을 한 전표로

---

## 15. 기존 재고 직접 쓰기 경로 제거 현황

| 경로 | 상태 |
|------|------|
| 위치이동 → edit_stocks move | [구현] 프론트 제거, SQL move 거부 |
| authenticated stocks DML | [제안] cutover SQL에서 REVOKE (미적용) |
| edit_stocks EXECUTE | [제안] cutover에서 REVOKE |
| 일반 수량 임의 조정 | 일반 직원 미개방; 별도 권한 경로 미설계 |

---

## 16. 기존 신규 등록 및 초기 재고

`inventory_create_item` DEFINER가 품목 INSERT + `apply_initial_stocks`로 초기 bin 생성. 컷오버 후 stocks INSERT 권한 없이도 [시험] 등록 성공.

기본정보: `inventory_update_item_info` 유지, 재고 미터치.

---

## 17. 실제 위치 기반 조회 구조

- `inventoryStockBelongsToSite`: locationId 있으면 location.site, 없으면 item.site
- 목록/카테고리/위치/검색/사이드패널 수량에 동일 기준
- 품목 `site`(등록지)는 이동해도 변경하지 않음
- 예: 총10 / 공장7 / 작업팀3(안재훈2+온권태1)

---

## 18. 작업팀 사용자 권한 검증 구조

[확인] profiles에 위치 UUID 소속 연결 없음. 팀명·이름 문자열 매칭으로 권한 부여하지 않음.

[구현] 이동 RPC: `auth.uid` + role ∈ {admin, staff} + 프로필 이름. 팀별 세분화 권한은 신뢰 가능한 FK가 없어 **미구현** → 전 staff 동일 이동 가능(제한사항).

[제안] profiles↔inventory_locations(또는 teams) 매핑 후 출발/도착 팀 제한.

---

## 19. 기존 RLS와 변경 예정 권한 비교표

| 대상 | 현재(운영) | 2-2 컷오버 후(제안) |
|------|------------|---------------------|
| stocks INSERT/UPDATE/DELETE | authenticated 가능 | REVOKE |
| edit_stocks EXECUTE | 있으면 유지 | REVOKE |
| confirm/return EXECUTE | 없음 | GRANT authenticated |
| create/info/delete EXECUTE | 2-1 후 | 유지 |
| stocks SELECT | 유지 | 유지 |

운영은 변경하지 않음. `post_cutover_permissions.sql`은 `rtb.inventory_cutover_verified=yes` 세션 플래그 필수.

---

## 20. 권한 전환 전후 RPC 실행 결과

| 시나리오 | 전환 전(격리) | 전환 후(격리) |
|----------|---------------|---------------|
| confirm 이동 | 성공 | 성공 |
| create+초기재고 | 성공 | 성공 |
| info-only | 재고 불변 | 재고 불변 |
| edit_stocks move | 거부 | EXECUTE 없음 |
| stocks 직접 UPDATE | 역할에 따라 가능 | INSERT/UPDATE/DELETE 없음 |

---

## 21. 전체 테스트별 실제 결과표

실행: `npm exec --yes --package=@electric-sql/pglite@0.3.14 -- node --test tests/inventory-phase2-2.test.cjs` → **8 pass / 0 fail** (시나리오 묶음). 항목별:

| # | 시나리오 | 결과 |
|---|----------|------|
| 1 | 공장→작업팀 | 성공 |
| 2 | 작업팀→공장(반납) | 성공 |
| 3 | 작업팀→다른 작업팀 | 성공 |
| 4 | 동일 작업팀 내부 | 성공(원반출 있는 경우) |
| 5 | 공장 내부 | 성공 |
| 6 | 동일 위치 다른 슬롯 | 성공(묶음 시험) |
| 7 | 동일 위치 동일 슬롯 차단 | 성공 |
| 8 | 미지정 공장 이동 | 성공 |
| 9 | 부분 수량 | 성공 |
| 10 | 전량 이동 | 성공 |
| 11 | 도착 합산 | 성공 |
| 12 | 신규 도착 생성 | 성공 |
| 13 | 여러 품목 일괄 | 성공 |
| 14 | 여러 출발지 일괄 | 성공 |
| 15 | 동일 재고 중복 요청 초과 | 성공(차단) |
| 16 | 부족 시 전체 롤백 | 성공 |
| 17 | 중간 오류 전체 롤백 | 성공(트랜잭션) |
| 18 | 음수·0·비정상 차단 | 성공 |
| 19 | EA 소수점 차단 | 성공 |
| 20 | 동일 요청 재전송 | 성공(replay) |
| 21 | 다른 내용 동일 request_id | 성공(거부) |
| 22 | 오래된 revision | 성공(차단) |
| 23 | 다른 사이트 분산 조회 | 성공(API 필터 단위) |
| 24 | FIFO 분리 | 성공 |
| 25 | inbound 원반출 우회 차단 | 성공 |
| 26 | 팀 간 이동 후 원반출 유지 | 성공 |
| 27 | 권한 없는 직접 쓰기 차단 | 성공(컷오버 후) |
| 28 | 신규 등록 유지 | 성공 |
| 29 | 기본정보 수정 유지 | 성공 |
| 30 | 10→13 오류 방지 | 성공(2-1 회귀+info) |
| 31 | 1·1.5 제약 회귀 | 성공(스키마 로드·지연제약) |
| 32 | 2-1 자동화 회귀 | **성공 13/13** |
| 33 | 권한 전환 후 등록·이동 | 성공 |
| 34 | 다중 연결 동시성 | **미실행** (PGlite 단일 연결, 테스트에 명시) |
| 35 | 지연 제약 COMMIT | 성공 |

---

## 22. 동시 접속 테스트 환경 및 결과

환경: PGlite 0.3.14 단일 인프로세스 연결. 다중 연결 PostgreSQL 미구축.

결과: **미실행**. 잠금 설계(§9)는 코드 반영, 실측 경합은 2-3차 또는 스테이징에서 검증 필요.

---

## 23. 기존 2-1차 테스트 회귀 결과

`tests/inventory-phase2-1.test.cjs`: **13 pass / 0 fail**. IV002 메시지 정규식만 2-2와 호환되도록 1글자 조정.

---

## 24. 빌드 및 타입 검사 결과

- `npm run build` (vite): **성공** (~10.6s). chunk size 경고는 기존과 동일 계열.
- `tsc --noEmit`: 프로젝트에 `typescript` 패키지/typecheck 스크립트 **없음**. Vite 번들 성공으로 컴파일 가능 여부만 확인. 기존 타입 오류 일괄 수정은 하지 않음.

---

## 25. 확인된 문제점 및 해결 내용

| 문제 | 해결 |
|------|------|
| pgcrypto 부재 | md5 이중 결합 digest |
| team_root를 공장 행에 평가 | CASE/스냅샷으로 분리 |
| 전량 이동 시 중간 총량 0 | relocate-first |
| create가 edit_stocks 의존 | DEFINER create + apply_initial |
| 컷오버 후 ledger 조회 권한 | 테스트에서 role reset |
| 1.5 트리거 vs 선삭제 | 전표 먼저 INSERT 후 재고 변경 |
| 패치 CRLF | 내용 일치, 줄바꿈만 차이 |

---

## 26. 미구현 및 미검증 항목

- 다중 연결 동시성 실측
- 팀 UUID 기반 세분 권한
- 임의 수량 조정(사유·이력) 운영 정책 RPC
- 장바구니 UI
- 역전표·반복 취소·부분 반납 경합
- 운영/스테이징 실제 적용
- 공식 tsc 프로젝트 설정

---

## 27. 2-3차에서 처리할 사항

- 동시성 실측(다중 세션)
- 역전표·부분 반납 경합
- 수량 조정 권한 경로
- 팀 소속 권한 모델
- 컷오버 스테이징 통합 시험

---

## 28. 3차 PC 장바구니 API 사용법

1. 출발/도착 목록: 기존 `fetchInventoryLocations` + site/team_root
2. 위치별 재고: `fetchInventoryItems` / detail stocks + `inventoryStockBelongsToSite`
3. 장바구니: **프론트 메모리만** (담기·수량·삭제 시 DB 미변경)
4. 확정: `confirmInventoryTransfer({ requestId: crypto.randomUUID(), ... })`
5. 반납: `returnInventoryTransfer`
6. 갱신: `affectedItemIds`로 상세/목록 재조회
7. 오류 코드→한국어: `writeError` (권한 42501, 부족 P0001, 변경 IV002, 중복 23505, 수량 22023 등)

간편 1건: `confirmInventoryStockLocationMove`.

---

## 29. 운영 적용 시 SQL 실행 순서 및 파일명

1. `supabase/migrations/20261217113942_inventory_transfers_phase1.sql` (1.5, 미적용 시)
2. `supabase/phase2-1/inventory_item_writes.sql`
3. `supabase/phase2-2/inventory_transfer_rpc.sql`
4. 스테이징에서 confirm/return/create/info/delete/이동·등록 검증
5. 구버전 클라이언트 차단 후
6. `SET rtb.inventory_cutover_verified = 'yes';` 동일 세션에서 `supabase/phase2-2/post_cutover_permissions.sql`

**금지:** 검증 없이 cutover, `db push` 무단, migration repair로 이력 왜곡.

---

## 30. 구버전 클라이언트 차단 및 배포 순서

1. DB 1.5+2-1+2-2 SQL (권한은 아직)
2. 신규 프론트 배포(이동=confirm, info-only)
3. 구버전(전체 stocks sync / edit move) 접속 차단 또는 강제 갱신
4. cutover REVOKE
5. 등록·이동·수정 스모크

DB만 먼저 컷오버하면 구버전이 깨지고, 프론트만 배포하면 RPC 부재로 실패한다.

---

## 31. 실패 시 롤백 및 복구 방법

- RPC 트랜잭션: 자동 전체 ROLLBACK
- SQL 적용 후 문제: 함수 REPLACE 이전 버전 재적용(1.5/2-1 원본 보존). UNIQUE/CHECK는 충돌 데이터 확인 후 DROP(데이터 삭제 금지)
- cutover REVOKE 후 긴급: GRANT 복구 스크립트는 별도 준비 권장(본 단계 미작성)
- 프론트: 이전 빌드 롤백(전표 없는 구경로 재활성 주의)

---

## 32. 운영 DB 미변경 여부

**미변경.** 스키마·데이터·권한·RLS·migration push·repair·배포·git commit/push 없음. 검증은 로컬 PGlite 및 운영 **SELECT 전용**만 사용.

---

## 33. Git 변경 파일 및 diff 통계

2-2만 (baseline 대비):

| 파일 | 통계 |
|------|------|
| inventoryApi.ts | +262 / -14 |
| InventoryItemSidePanel.tsx | +26 / -5 |
| InventoryLocationMovePopover.tsx | +13 / -4 |
| inventory-phase2-1.test.cjs | +1 / -1 |
| phase2-2 SQL·테스트·보고서·패치 | 신규 |

패치: `inventory-phase2-2-changes.patch` (2-1 스냅샷 → 현재). 적용 검증 시 LF/CRLF만 차이 가능.

워킹트리에는 2-1 이전부터의 다른 수정·문서도 untracked/modified로 남아 있을 수 있음(이번 패치 범위 밖).

---

## 34. 신규 SQL 전체 원문

아래 부록 A·B.


---

## 부록 A. inventory_transfer_rpc.sql

```sql
-- 2-2 review only. Requires 1.5 transfer schema + 2-1 item writes.
-- Stock mutations for transfers run as definer; callers stay authenticated.
BEGIN;

-- Finite non-negative qty; trim rules already on transfer lines.
-- request_hash: 32-byte digest without pgcrypto (PGlite/운영 공통).
ALTER TABLE public.inventory_stocks
    DROP CONSTRAINT IF EXISTS inventory_stocks_quantity_finite;
ALTER TABLE public.inventory_stocks
    ADD CONSTRAINT inventory_stocks_quantity_finite
    CHECK (quantity >= 0 AND quantity < 'Infinity'::numeric);
ALTER TABLE public.inventory_stocks
    DROP CONSTRAINT IF EXISTS inventory_stocks_slot_trim;
ALTER TABLE public.inventory_stocks
    ADD CONSTRAINT inventory_stocks_slot_trim
    CHECK (slot_code !~ '^[[:space:]]|[[:space:]]$');

-- Existing ops data: 0 duplicate bins (verified read-only). NULL location included.
CREATE UNIQUE INDEX IF NOT EXISTS inventory_stocks_item_bin_uidx
    ON public.inventory_stocks (item_id, location_id, slot_code) NULLS NOT DISTINCT;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.actor_name()
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    n text;
BEGIN
    SELECT nullif(btrim(p.name), '') INTO n FROM public.profiles p WHERE p.id = auth.uid();
    IF n IS NULL THEN
        RAISE EXCEPTION '프로필 이름을 확인할 수 없습니다.' USING ERRCODE = '42501';
    END IF;
    RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.assert_staff()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'staff')
    ) THEN
        RAISE EXCEPTION '재고 이동 권한이 없습니다.' USING ERRCODE = '42501';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.team_root(p_location_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    cur uuid := p_location_id;
    parent uuid;
    site text;
BEGIN
    IF p_location_id IS NULL THEN RETURN NULL; END IF;
    LOOP
        SELECT l.parent_id, l.site INTO parent, site
        FROM public.inventory_locations l WHERE l.id = cur;
        IF NOT FOUND THEN
            RAISE EXCEPTION '보관 위치를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        IF site <> 'workteam' THEN
            RAISE EXCEPTION '작업팀 위치가 아닙니다.' USING ERRCODE = '22023';
        END IF;
        IF parent IS NULL THEN RETURN cur; END IF;
        cur := parent;
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.location_path(p_location_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    parts text[] := '{}';
    cur uuid := p_location_id;
    nm text;
    parent uuid;
BEGIN
    IF p_location_id IS NULL THEN RETURN '위치 미지정'; END IF;
    LOOP
        SELECT l.name, l.parent_id INTO nm, parent
        FROM public.inventory_locations l WHERE l.id = cur;
        IF NOT FOUND THEN
            RAISE EXCEPTION '보관 위치를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        parts := nm || parts;
        EXIT WHEN parent IS NULL;
        cur := parent;
    END LOOP;
    RETURN array_to_string(parts, ' / ');
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.site_of_stock(
    p_location_id uuid, p_item_site text
) RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE
        WHEN p_location_id IS NULL THEN p_item_site
        ELSE (SELECT l.site FROM public.inventory_locations l WHERE l.id = p_location_id)
    END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.item_snapshot(p_item_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    i public.inventory_items%ROWTYPE;
BEGIN
    SELECT * INTO STRICT i FROM public.inventory_items WHERE id = p_item_id;
    RETURN jsonb_build_object(
        'raw_spec', coalesce(i.spec, ''),
        'metadata', coalesce(i.metadata, '{}'::jsonb),
        'fields', '[]'::jsonb,
        'button_groups', '[]'::jsonb
    );
END;
$$;

-- Open dispatch origins (FIFO): remaining qty at a current bin for an item.
CREATE OR REPLACE FUNCTION inventory_transfer_internal.open_origins(
    p_item_id uuid,
    p_team_id uuid,
    p_location_id uuid,
    p_slot_code text
) RETURNS TABLE(origin_id uuid, remaining numeric, unit text, arrived_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH valid AS (
        SELECT d.*, h.transfer_type, h.purpose, h.confirmed_at
        FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers h ON h.id = d.transfer_id
        WHERE h.purpose <> 'reversal'
          AND NOT EXISTS (
              SELECT 1 FROM public.inventory_transfers r WHERE r.reversed_transfer_id = h.id
          )
    ),
    origins AS (
        SELECT d.id, d.quantity, d.unit, d.confirmed_at AS dispatched_at
        FROM valid d
        WHERE d.item_id = p_item_id
          AND d.transfer_type = 'dispatch' AND d.purpose = 'move'
    ),
    arrived AS (
        SELECT o.id AS origin_id,
               o.unit,
               (SELECT min(v.created_at) FROM valid v
                WHERE (v.id = o.id OR v.original_line_id = o.id)
                  AND v.to_team_id IS NOT DISTINCT FROM p_team_id
                  AND v.to_location_id IS NOT DISTINCT FROM p_location_id
                  AND v.to_slot_code = p_slot_code
                  AND v.purpose = 'move') AS arrived_at,
               o.quantity - coalesce((
                   SELECT sum(r.quantity) FROM valid r
                   WHERE r.original_line_id = o.id AND r.purpose = 'return'
               ), 0) - coalesce((
                   SELECT sum(m.quantity) FROM valid m
                   WHERE m.original_line_id = o.id AND m.purpose = 'move'
                     AND m.id <> o.id
                     AND m.from_location_id IS NOT DISTINCT FROM p_location_id
                     AND m.from_slot_code = p_slot_code
                     AND m.from_team_id IS NOT DISTINCT FROM p_team_id
                     AND (
                         m.to_team_id IS DISTINCT FROM p_team_id
                         OR m.to_location_id IS DISTINCT FROM p_location_id
                         OR m.to_slot_code IS DISTINCT FROM p_slot_code
                     )
               ), 0) AS remaining
        FROM origins o
    )
    SELECT a.origin_id, a.remaining, a.unit, a.arrived_at
    FROM arrived a
    WHERE a.remaining > 0 AND a.arrived_at IS NOT NULL
    ORDER BY a.arrived_at ASC, a.origin_id ASC;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.lock_bin(
    p_item_id uuid, p_location_id uuid, p_slot_code text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    sid uuid;
BEGIN
    -- Advisory lock for concurrent inserts into the same empty bin.
    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_item_id::text || '|' || coalesce(p_location_id::text, '') || '|' || p_slot_code, 0)
    );
    SELECT s.id INTO sid FROM public.inventory_stocks s
    WHERE s.item_id = p_item_id
      AND s.location_id IS NOT DISTINCT FROM p_location_id
      AND s.slot_code = p_slot_code
    FOR UPDATE;
    RETURN sid;
END;
$$;

CREATE OR REPLACE FUNCTION inventory_transfer_internal.apply_move_qty(
    p_from_stock_id uuid,
    p_item_id uuid,
    p_to_location_id uuid,
    p_to_slot_code text,
    p_qty numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    src public.inventory_stocks%ROWTYPE;
    dest uuid;
BEGIN
    SELECT * INTO STRICT src FROM public.inventory_stocks WHERE id = p_from_stock_id FOR UPDATE;
    IF src.item_id <> p_item_id OR src.quantity < p_qty THEN
        RAISE EXCEPTION '재고가 부족합니다.' USING ERRCODE = 'P0001';
    END IF;
    dest := inventory_transfer_internal.lock_bin(p_item_id, p_to_location_id, p_to_slot_code);
    IF dest IS NOT DISTINCT FROM p_from_stock_id THEN
        RAISE EXCEPTION '출발과 도착이 같습니다.' USING ERRCODE = '22023';
    END IF;
    IF dest IS NULL AND p_qty = src.quantity THEN
        -- Relocate the same row so company total never dips to zero mid-statement.
        UPDATE public.inventory_stocks
        SET location_id = p_to_location_id, slot_code = p_to_slot_code
        WHERE id = src.id
        RETURNING id INTO dest;
    ELSE
        UPDATE public.inventory_stocks SET quantity = quantity - p_qty WHERE id = src.id;
        IF dest IS NULL THEN
            INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
            VALUES (p_item_id, p_to_location_id, p_to_slot_code, p_qty)
            RETURNING id INTO dest;
        ELSE
            UPDATE public.inventory_stocks SET quantity = quantity + p_qty WHERE id = dest;
            -- Keep zero source rows (staff cannot DELETE; UNIQUE remains on bin).
        END IF;
    END IF;
    RETURN dest;
END;
$$;

-- Initial stock rows for create_item (cutover-safe; no public edit_stocks).
CREATE OR REPLACE FUNCTION inventory_transfer_internal.apply_initial_stocks(
    p_item_id uuid, p_initial jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    cmd jsonb;
    loc uuid;
    slot text;
    qty numeric;
    item_site text;
BEGIN
    SELECT site INTO STRICT item_site FROM public.inventory_items WHERE id = p_item_id;
    FOR cmd IN SELECT value FROM jsonb_array_elements(p_initial) LOOP
        IF cmd->>'op' IS DISTINCT FROM 'add' THEN
            RAISE EXCEPTION '초기 재고만 등록할 수 있습니다.' USING ERRCODE = '22023';
        END IF;
        loc := (cmd->>'location_id')::uuid;
        slot := btrim(coalesce(cmd->>'slot_code', ''));
        qty := (cmd->>'quantity')::numeric;
        IF qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric THEN
            RAISE EXCEPTION '재고 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NULL AND cmd->>'site' IS DISTINCT FROM item_site THEN
            RAISE EXCEPTION '다른 사이트는 실제 보관 위치를 선택해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_locations WHERE id = loc AND site = cmd->>'site'
        ) THEN
            RAISE EXCEPTION '보관 위치가 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF inventory_transfer_internal.lock_bin(p_item_id, loc, slot) IS NOT NULL THEN
            RAISE EXCEPTION '이미 같은 위치와 슬롯에 재고가 있습니다.' USING ERRCODE = 'IV002';
        END IF;
        INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
        VALUES (p_item_id, loc, slot, qty);
    END LOOP;
END;
$$;

-- DEFINER: cutover 이후에도 authenticated가 stocks INSERT 권한 없이 등록 가능.
-- 세션 사용자 RLS를 우회하지 않도록 update_item_info(INVOKER)를 중첩 호출하지 않는다.
CREATE OR REPLACE FUNCTION public.inventory_create_item(
    p_item_id uuid, p_site text, p_unit text, p_patch jsonb, p_initial jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    meta jsonb := '{}'::jsonb;
    delta jsonb := coalesce(p_patch->'metadata', '{}'::jsonb);
    photo jsonb;
    path text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF p_site NOT IN ('factory', 'workteam') OR coalesce(btrim(p_unit), '') = '' THEN
        RAISE EXCEPTION '사이트 또는 단위가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object'
       OR p_patch - ARRAY['name','spec','note','category_id','min_quantity','metadata','add_photos','remove_photos'] <> '{}'
       OR coalesce(btrim(p_patch->>'name'), '') = '' THEN
        RAISE EXCEPTION '허용되지 않은 기본정보 입력입니다.' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(delta) = 'object' THEN
        meta := delta;
        IF delta ? 'fieldValues' AND jsonb_typeof(delta->'fieldValues') <> 'object' THEN
            RAISE EXCEPTION '허용되지 않은 기본정보 입력입니다.' USING ERRCODE = '22023';
        END IF;
    END IF;
    INSERT INTO public.inventory_items(
        id, name, site, unit, created_by, spec, note, category_id, min_quantity, metadata
    ) VALUES (
        p_item_id, btrim(p_patch->>'name'), p_site, p_unit, auth.uid(),
        coalesce(p_patch->>'spec', ''), coalesce(p_patch->>'note', ''),
        (p_patch->>'category_id')::uuid, coalesce((p_patch->>'min_quantity')::numeric, 0), meta
    );
    PERFORM inventory_transfer_internal.apply_initial_stocks(p_item_id, p_initial);
    FOR photo IN SELECT value FROM jsonb_array_elements(coalesce(p_patch->'add_photos', '[]'::jsonb)) LOOP
        path := photo->>'storage_path';
        IF path IS NULL OR NOT starts_with(path, auth.uid()::text || '/' || p_item_id::text || '/') THEN
            RAISE insufficient_privilege;
        END IF;
        INSERT INTO public.inventory_item_photos(item_id, storage_path, file_name, content_type, sort_order)
        VALUES (p_item_id, path, photo->>'file_name', photo->>'content_type', (photo->>'sort_order')::integer);
    END LOOP;
    RETURN jsonb_build_object('id', p_item_id);
END;
$$;

-- Quantity-only edits. Location changes must use transfer RPCs.
CREATE OR REPLACE FUNCTION public.inventory_edit_stocks(
    p_item_id uuid, p_changes jsonb,
    p_revision bigint DEFAULT NULL, p_patch jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    result jsonb := jsonb_build_object('id', p_item_id);
    cmd jsonb;
    source public.inventory_stocks%ROWTYPE;
    qty numeric;
    is_admin boolean;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    SELECT EXISTS (
        SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'
    ) INTO is_admin;
    IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
        RAISE EXCEPTION '재고 변경 내역이 없습니다.' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN RAISE insufficient_privilege; END IF;
        RAISE EXCEPTION '삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF p_patch IS NOT NULL THEN
        result := public.inventory_update_item_info(p_item_id, p_revision, p_patch);
    END IF;
    FOR cmd IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
        IF coalesce(cmd->>'op', '') = 'move' THEN
            RAISE EXCEPTION '위치 이동은 이동전표로 처리해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF coalesce(cmd->>'op', '') NOT IN ('add', 'set', 'remove') THEN
            RAISE EXCEPTION '잘못된 재고 명령입니다.' USING ERRCODE = '22023';
        END IF;
        IF cmd->>'op' = 'add' THEN
            IF NOT is_admin THEN
                RAISE EXCEPTION '재고 수량 조정 권한이 없습니다.' USING ERRCODE = '42501';
            END IF;
            qty := (cmd->>'quantity')::numeric;
            IF qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric THEN
                RAISE EXCEPTION '재고 수량을 확인해 주세요.' USING ERRCODE = '22023';
            END IF;
            IF inventory_transfer_internal.lock_bin(
                p_item_id, (cmd->>'location_id')::uuid, btrim(coalesce(cmd->>'slot_code', ''))
            ) IS NOT NULL THEN
                RAISE EXCEPTION '이미 같은 위치와 슬롯에 재고가 있습니다.' USING ERRCODE = 'IV002';
            END IF;
            INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
            VALUES (
                p_item_id, (cmd->>'location_id')::uuid,
                btrim(coalesce(cmd->>'slot_code', '')), qty
            );
            CONTINUE;
        END IF;
        SELECT * INTO source FROM public.inventory_stocks
        WHERE item_id = p_item_id AND id = (cmd->>'id')::uuid FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION '재고 행이 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
        END IF;
        IF source.revision IS DISTINCT FROM (cmd->>'revision')::bigint THEN
            RAISE EXCEPTION '재고가 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
        END IF;
        IF cmd->>'op' = 'remove' THEN
            IF source.quantity <> 0 THEN
                RAISE EXCEPTION '수량이 남은 재고는 삭제할 수 없습니다.' USING ERRCODE = '23514';
            END IF;
            DELETE FROM public.inventory_stocks WHERE id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
            CONTINUE;
        END IF;
        -- set: quantity only; reject location/slot change (transfer bypass).
        IF (cmd->>'location_id')::uuid IS DISTINCT FROM source.location_id
           OR btrim(coalesce(cmd->>'slot_code', '')) IS DISTINCT FROM source.slot_code THEN
            RAISE EXCEPTION '위치 변경은 이동전표로 처리해 주세요.' USING ERRCODE = '22023';
        END IF;
        qty := (cmd->>'quantity')::numeric;
        IF qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric THEN
            RAISE EXCEPTION '재고 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF qty IS DISTINCT FROM source.quantity AND NOT is_admin THEN
            RAISE EXCEPTION '재고 수량 조정 권한이 없습니다.' USING ERRCODE = '42501';
        END IF;
        UPDATE public.inventory_stocks SET quantity = qty WHERE id = source.id;
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    END LOOP;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_inventory_transfer(
    p_request_id uuid,
    p_transfer_type text,
    p_from_scope text,
    p_from_location_id uuid,
    p_to_scope text,
    p_to_location_id uuid,
    p_lines jsonb,
    p_memo text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_name text;
    v_hash bytea;
    v_norm jsonb;
    v_existing public.inventory_transfers%ROWTYPE;
    v_from_site text;
    v_to_site text;
    v_from_label text;
    v_to_label text;
    v_header_id uuid;
    v_line jsonb;
    v_lines jsonb := '[]'::jsonb;
    v_exp jsonb;
    v_stock public.inventory_stocks%ROWTYPE;
    v_item public.inventory_items%ROWTYPE;
    v_qty numeric;
    v_slot text;
    v_to_slot text;
    v_from_team uuid;
    v_to_team uuid;
    v_origin uuid;
    v_need numeric;
    v_take numeric;
    v_orig record;
    v_line_no int := 0;
    v_req_sum numeric;
    v_before numeric;
    v_after numeric;
    v_item_id uuid;
    v_ids uuid[] := '{}';
    v_stock_ids uuid[] := '{}';
    v_unit text;
    v_purpose text := 'move';
    v_dest uuid;
BEGIN
    PERFORM inventory_transfer_internal.assert_staff();
    v_name := inventory_transfer_internal.actor_name();
    IF p_request_id IS NULL OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array'
       OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION '이동 요청이 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;

    v_from_site := CASE p_transfer_type
        WHEN 'dispatch' THEN 'factory'
        WHEN 'inbound' THEN 'workteam'
        WHEN 'team_transfer' THEN 'workteam'
        WHEN 'team_relocation' THEN 'workteam'
        WHEN 'relocation' THEN 'factory'
        ELSE NULL END;
    v_to_site := CASE p_transfer_type
        WHEN 'dispatch' THEN 'workteam'
        WHEN 'inbound' THEN 'factory'
        WHEN 'team_transfer' THEN 'workteam'
        WHEN 'team_relocation' THEN 'workteam'
        WHEN 'relocation' THEN 'factory'
        ELSE NULL END;
    IF v_from_site IS NULL THEN
        RAISE EXCEPTION '지원하지 않는 이동 유형입니다.' USING ERRCODE = '22023';
    END IF;
    IF p_from_scope NOT IN ('site', 'location', 'unlocated')
       OR p_to_scope NOT IN ('site', 'location', 'unlocated') THEN
        RAISE EXCEPTION '이동 범위가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    IF (p_from_scope = 'location') <> (p_from_location_id IS NOT NULL)
       OR (p_to_scope = 'location') <> (p_to_location_id IS NOT NULL)
       OR (p_from_scope = 'unlocated' AND v_from_site <> 'factory')
       OR (p_to_scope = 'unlocated' AND v_to_site <> 'factory') THEN
        RAISE EXCEPTION '출발/도착 범위가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;

    -- Canonical hash ignores client-provided names/paths.
    v_norm := jsonb_build_object(
        'transfer_type', p_transfer_type,
        'from_scope', p_from_scope,
        'from_location_id', p_from_location_id,
        'to_scope', p_to_scope,
        'to_location_id', p_to_location_id,
        'memo', coalesce(p_memo, ''),
        'lines', (
            SELECT coalesce(jsonb_agg(x ORDER BY x->>'from_stock_id', x->>'to_location_id',
                                      x->>'to_slot_code', x->>'quantity', x->>'original_line_id'), '[]'::jsonb)
            FROM (
                SELECT jsonb_build_object(
                    'from_stock_id', e->>'from_stock_id',
                    'item_id', e->>'item_id',
                    'expected_revision', e->>'expected_revision',
                    'from_location_id', e->>'from_location_id',
                    'from_slot_code', btrim(coalesce(e->>'from_slot_code', '')),
                    'to_location_id', e->>'to_location_id',
                    'to_slot_code', btrim(coalesce(e->>'to_slot_code', '')),
                    'quantity', e->>'quantity',
                    'original_line_id', e->>'original_line_id'
                ) AS x
                FROM jsonb_array_elements(p_lines) e
            ) q
        )
    );
    v_hash := decode(md5(v_norm::text) || md5('rtb-transfer|' || v_norm::text), 'hex');

    SELECT * INTO v_existing FROM public.inventory_transfers WHERE request_id = p_request_id;
    IF FOUND THEN
        IF v_existing.created_by = v_uid AND v_existing.request_hash = v_hash THEN
            RETURN jsonb_build_object(
                'transfer_id', v_existing.id,
                'transfer_no', v_existing.transfer_no,
                'confirmed_at', v_existing.confirmed_at,
                'line_count', v_existing.line_count,
                'affected_item_ids', (
                    SELECT coalesce(jsonb_agg(DISTINCT item_id), '[]'::jsonb)
                    FROM public.inventory_transfer_items WHERE transfer_id = v_existing.id
                ),
                'replayed', true
            );
        END IF;
        RAISE EXCEPTION '중복 요청이 충돌합니다.' USING ERRCODE = '23505';
    END IF;

    IF p_to_scope = 'location' THEN
        v_to_label := inventory_transfer_internal.location_path(p_to_location_id);
        IF v_to_site = 'workteam' THEN
            v_to_team := inventory_transfer_internal.team_root(p_to_location_id);
        END IF;
    ELSIF p_to_scope = 'unlocated' THEN
        v_to_label := '공장 / 위치 미지정';
    ELSE
        v_to_label := CASE v_to_site WHEN 'factory' THEN '공장 전체' ELSE '작업팀 범위' END;
    END IF;
    IF p_from_scope = 'location' THEN
        v_from_label := inventory_transfer_internal.location_path(p_from_location_id);
    ELSIF p_from_scope = 'unlocated' THEN
        v_from_label := '공장 / 위치 미지정';
    ELSE
        v_from_label := CASE v_from_site WHEN 'factory' THEN '공장 전체' ELSE '작업팀 범위' END;
    END IF;

    -- Expand lines (FIFO) and lock stocks in deterministic order.
    FOR v_line IN
        SELECT value FROM jsonb_array_elements(p_lines)
        ORDER BY value->>'from_stock_id', value->>'to_location_id', value->>'to_slot_code'
    LOOP
        SELECT * INTO v_stock FROM public.inventory_stocks
        WHERE id = (v_line->>'from_stock_id')::uuid FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION '출발 재고를 찾을 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        SELECT * INTO v_item FROM public.inventory_items WHERE id = v_stock.item_id FOR UPDATE;
        IF v_item.id::text IS DISTINCT FROM v_line->>'item_id' THEN
            RAISE EXCEPTION '품목 정보가 일치하지 않습니다.' USING ERRCODE = '22023';
        END IF;
        IF v_stock.revision IS DISTINCT FROM (v_line->>'expected_revision')::bigint THEN
            RAISE EXCEPTION '재고가 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
        END IF;
        v_slot := btrim(coalesce(v_line->>'from_slot_code', ''));
        IF (v_line->>'from_location_id')::uuid IS DISTINCT FROM v_stock.location_id THEN
            RAISE EXCEPTION '출발 위치가 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF v_stock.slot_code IS DISTINCT FROM v_slot THEN
            RAISE EXCEPTION '출발 슬롯이 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF inventory_transfer_internal.site_of_stock(v_stock.location_id, v_item.site) IS DISTINCT FROM v_from_site THEN
            RAISE EXCEPTION '출발 사이트가 올바르지 않습니다.' USING ERRCODE = '22023';
        END IF;
        IF p_from_scope = 'location' AND v_stock.location_id IS DISTINCT FROM p_from_location_id THEN
            RAISE EXCEPTION '출발 범위 밖의 재고입니다.' USING ERRCODE = '22023';
        END IF;
        IF p_from_scope = 'unlocated' AND v_stock.location_id IS NOT NULL THEN
            RAISE EXCEPTION '위치 미지정 재고만 선택할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_qty := (v_line->>'quantity')::numeric;
        IF v_qty IS NULL OR v_qty <= 0 OR v_qty >= 'Infinity'::numeric OR v_qty <> v_qty THEN
            RAISE EXCEPTION '이동 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF upper(v_item.unit) = 'EA' AND v_qty <> trunc(v_qty) THEN
            RAISE EXCEPTION 'EA 단위는 정수만 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_to_slot := btrim(coalesce(v_line->>'to_slot_code', ''));
        IF p_to_scope = 'location' THEN
            IF (v_line->>'to_location_id') IS NOT NULL
               AND (v_line->>'to_location_id')::uuid IS DISTINCT FROM p_to_location_id THEN
                RAISE EXCEPTION '도착 위치가 전표 범위와 다릅니다.' USING ERRCODE = '22023';
            END IF;
            v_dest := p_to_location_id;
        ELSE
            v_dest := (v_line->>'to_location_id')::uuid;
            IF p_to_scope = 'unlocated' THEN
                v_dest := NULL;
            ELSIF v_dest IS NULL THEN
                RAISE EXCEPTION '도착 위치를 지정해 주세요.' USING ERRCODE = '22023';
            END IF;
        END IF;
        IF v_stock.location_id IS NOT DISTINCT FROM v_dest AND v_stock.slot_code = v_to_slot THEN
            RAISE EXCEPTION '같은 위치와 슬롯으로는 이동할 수 없습니다.' USING ERRCODE = '22023';
        END IF;
        IF v_dest IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.inventory_locations l WHERE l.id = v_dest AND l.site = v_to_site
            ) THEN
                RAISE EXCEPTION '도착 위치가 올바르지 않습니다.' USING ERRCODE = '22023';
            END IF;
        ELSIF v_to_site <> 'factory' THEN
            RAISE EXCEPTION '작업팀은 위치 미지정을 사용할 수 없습니다.' USING ERRCODE = '22023';
        END IF;

        v_from_team := CASE WHEN v_from_site = 'workteam'
            THEN inventory_transfer_internal.team_root(v_stock.location_id) ELSE NULL END;
        v_to_team := CASE WHEN v_to_site = 'workteam'
            THEN inventory_transfer_internal.team_root(v_dest) ELSE NULL END;
        IF p_transfer_type = 'team_transfer' AND v_from_team = v_to_team THEN
            RAISE EXCEPTION '다른 작업팀으로만 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;
        IF p_transfer_type = 'team_relocation' AND v_from_team IS DISTINCT FROM v_to_team THEN
            RAISE EXCEPTION '동일 작업팀 내부에서만 이동할 수 있습니다.' USING ERRCODE = '22023';
        END IF;

        v_stock_ids := array_append(v_stock_ids, v_stock.id);
        v_ids := array_append(v_ids, v_item.id);
        v_unit := v_item.unit;

        -- Origin handling / FIFO split
        IF p_transfer_type IN ('team_transfer', 'team_relocation')
           OR (p_transfer_type = 'inbound' AND coalesce(v_line->>'original_line_id', '') <> '') THEN
            IF coalesce(v_line->>'original_line_id', '') <> '' THEN
                v_origin := (v_line->>'original_line_id')::uuid;
                v_lines := v_lines || jsonb_build_array(jsonb_build_object(
                    'stock', to_jsonb(v_stock), 'item', to_jsonb(v_item),
                    'qty', v_qty, 'to_location_id', v_dest, 'to_slot', v_to_slot,
                    'from_team', v_from_team, 'to_team', v_to_team,
                    'origin', v_origin
                ));
            ELSE
                v_need := v_qty;
                FOR v_orig IN
                    SELECT * FROM inventory_transfer_internal.open_origins(
                        v_item.id, v_from_team, v_stock.location_id, v_stock.slot_code
                    )
                LOOP
                    EXIT WHEN v_need <= 0;
                    v_take := least(v_need, v_orig.remaining);
                    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
                        'stock', to_jsonb(v_stock), 'item', to_jsonb(v_item),
                        'qty', v_take, 'to_location_id', v_dest, 'to_slot', v_to_slot,
                        'from_team', v_from_team, 'to_team', v_to_team,
                        'origin', v_orig.origin_id
                    ));
                    v_need := v_need - v_take;
                END LOOP;
                IF v_need > 0 THEN
                    IF p_transfer_type = 'team_relocation' THEN
                        RAISE EXCEPTION '원반출 이력이 없는 재고는 팀 내부 이동할 수 없습니다.'
                            USING ERRCODE = 'P0001';
                    END IF;
                    -- Orphan remainder: team_transfer may move without origin.
                    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
                        'stock', to_jsonb(v_stock), 'item', to_jsonb(v_item),
                        'qty', v_need, 'to_location_id', v_dest, 'to_slot', v_to_slot,
                        'from_team', v_from_team, 'to_team', v_to_team,
                        'origin', NULL
                    ));
                END IF;
            END IF;
        ELSIF p_transfer_type = 'inbound' THEN
            -- Block bypass: if open origins exist at this bin, require return RPC.
            IF EXISTS (
                SELECT 1 FROM inventory_transfer_internal.open_origins(
                    v_item.id, v_from_team, v_stock.location_id, v_stock.slot_code
                )
            ) THEN
                RAISE EXCEPTION '원반출 재고는 반납 전표로 처리해 주세요.' USING ERRCODE = 'P0001';
            END IF;
            v_lines := v_lines || jsonb_build_array(jsonb_build_object(
                'stock', to_jsonb(v_stock), 'item', to_jsonb(v_item),
                'qty', v_qty, 'to_location_id', v_dest, 'to_slot', v_to_slot,
                'from_team', v_from_team, 'to_team', v_to_team,
                'origin', NULL
            ));
        ELSE
            -- dispatch / relocation: no original_line_id
            v_lines := v_lines || jsonb_build_array(jsonb_build_object(
                'stock', to_jsonb(v_stock), 'item', to_jsonb(v_item),
                'qty', v_qty, 'to_location_id', v_dest, 'to_slot', v_to_slot,
                'from_team', v_from_team, 'to_team', v_to_team,
                'origin', NULL
            ));
        END IF;
    END LOOP;

    -- Aggregate qty per source stock
    FOR v_stock IN
        SELECT DISTINCT ON (s.id) s.*
        FROM public.inventory_stocks s
        WHERE s.id = ANY(v_stock_ids)
        ORDER BY s.id
    LOOP
        SELECT coalesce(sum((e->>'qty')::numeric), 0) INTO v_req_sum
        FROM jsonb_array_elements(v_lines) e
        WHERE (e->'stock'->>'id')::uuid = v_stock.id;
        IF v_req_sum > v_stock.quantity THEN
            RAISE EXCEPTION '재고가 부족합니다.' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;

    -- Company totals before mutation. Team totals only for relocation (avoid evaluating
    -- team_root on factory rows — planners may reorder AND predicates).
    v_norm := (
        SELECT coalesce(jsonb_object_agg(i.id::text, jsonb_build_object(
            'before', coalesce((SELECT sum(s.quantity) FROM public.inventory_stocks s WHERE s.item_id = i.id), 0),
            'team', CASE WHEN p_transfer_type = 'team_relocation' THEN coalesce((
                SELECT sum(s.quantity)
                FROM public.inventory_stocks s
                WHERE s.item_id = i.id
                  AND s.location_id IN (
                      WITH RECURSIVE tree(id) AS (
                          SELECT root_id FROM (
                              SELECT (e->>'from_team')::uuid AS root_id
                              FROM jsonb_array_elements(v_lines) e
                              WHERE (e->'item'->>'id')::uuid = i.id AND e->>'from_team' IS NOT NULL
                              LIMIT 1
                          ) r
                          UNION ALL
                          SELECT l.id FROM public.inventory_locations l
                          JOIN tree t ON l.parent_id = t.id
                          WHERE l.site = 'workteam'
                      )
                      SELECT id FROM tree
                  )
            ), 0) ELSE 0 END
        )), '{}'::jsonb)
        FROM public.inventory_items i WHERE i.id = ANY(v_ids)
    );

    INSERT INTO public.inventory_transfers(
        request_id, request_hash, transfer_type, purpose,
        from_site, to_site, from_scope, to_scope,
        from_location_id, to_location_id, from_label, to_label,
        line_count, created_by, created_by_name, memo
    ) VALUES (
        p_request_id, v_hash, p_transfer_type, v_purpose,
        v_from_site, v_to_site, p_from_scope, p_to_scope,
        CASE WHEN p_from_scope = 'location' THEN p_from_location_id END,
        CASE WHEN p_to_scope = 'location' THEN p_to_location_id END,
        v_from_label, v_to_label,
        jsonb_array_length(v_lines), v_uid, v_name, coalesce(p_memo, '')
    ) RETURNING id INTO v_header_id;

    FOR v_exp IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
        v_line_no := v_line_no + 1;
        INSERT INTO public.inventory_transfer_items(
            transfer_id, line_no, item_id, from_stock_id,
            from_location_id, to_location_id, from_team_id, to_team_id,
            from_path, to_path, from_slot_code, to_slot_code, quantity,
            item_name, item_spec, unit, item_snapshot, original_line_id
        ) VALUES (
            v_header_id, v_line_no,
            (v_exp->'item'->>'id')::uuid,
            (v_exp->'stock'->>'id')::uuid,
            (v_exp->'stock'->>'location_id')::uuid,
            (v_exp->>'to_location_id')::uuid,
            (v_exp->>'from_team')::uuid,
            (v_exp->>'to_team')::uuid,
            CASE WHEN (v_exp->'stock'->>'location_id') IS NULL THEN '위치 미지정'
                 ELSE inventory_transfer_internal.location_path((v_exp->'stock'->>'location_id')::uuid) END,
            CASE WHEN (v_exp->>'to_location_id') IS NULL THEN '위치 미지정'
                 ELSE inventory_transfer_internal.location_path((v_exp->>'to_location_id')::uuid) END,
            v_exp->'stock'->>'slot_code',
            v_exp->>'to_slot',
            (v_exp->>'qty')::numeric,
            v_exp->'item'->>'name',
            coalesce(v_exp->'item'->>'spec', ''),
            v_exp->'item'->>'unit',
            inventory_transfer_internal.item_snapshot((v_exp->'item'->>'id')::uuid),
            (v_exp->>'origin')::uuid
        );
    END LOOP;

    -- Apply stock moves after lines exist (1.5 check_line saw pre-move bins).
    FOR v_exp IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
        PERFORM inventory_transfer_internal.apply_move_qty(
            (v_exp->'stock'->>'id')::uuid,
            (v_exp->'item'->>'id')::uuid,
            (v_exp->>'to_location_id')::uuid,
            v_exp->>'to_slot',
            (v_exp->>'qty')::numeric
        );
    END LOOP;

    FOR v_item_id IN SELECT DISTINCT unnest(v_ids) LOOP
        v_before := (v_norm -> v_item_id::text ->> 'before')::numeric;
        SELECT coalesce(sum(quantity), 0) INTO v_after
        FROM public.inventory_stocks WHERE item_id = v_item_id;
        IF v_before IS DISTINCT FROM v_after THEN
            RAISE EXCEPTION '회사 전체 재고 수량이 변경되었습니다.' USING ERRCODE = '23514';
        END IF;
        IF p_transfer_type = 'team_relocation' THEN
            v_before := (v_norm -> v_item_id::text ->> 'team')::numeric;
            SELECT coalesce(sum(s.quantity), 0) INTO v_after
            FROM public.inventory_stocks s
            WHERE s.item_id = v_item_id
              AND s.location_id IN (
                  WITH RECURSIVE tree(id) AS (
                      SELECT root_id FROM (
                          SELECT (e->>'from_team')::uuid AS root_id
                          FROM jsonb_array_elements(v_lines) e
                          WHERE (e->'item'->>'id')::uuid = v_item_id AND e->>'from_team' IS NOT NULL
                          LIMIT 1
                      ) r
                      UNION ALL
                      SELECT l.id FROM public.inventory_locations l
                      JOIN tree t ON l.parent_id = t.id
                      WHERE l.site = 'workteam'
                  )
                  SELECT id FROM tree
              );
            IF v_before IS DISTINCT FROM v_after THEN
                RAISE EXCEPTION '작업팀 보유 수량이 변경되었습니다.' USING ERRCODE = '23514';
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'transfer_id', v_header_id,
        'transfer_no', (SELECT transfer_no FROM public.inventory_transfers WHERE id = v_header_id),
        'confirmed_at', (SELECT confirmed_at FROM public.inventory_transfers WHERE id = v_header_id),
        'line_count', v_line_no,
        'affected_item_ids', to_jsonb((SELECT array_agg(DISTINCT x) FROM unnest(v_ids) x)),
        'replayed', false
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.return_inventory_transfer(
    p_request_id uuid,
    p_to_location_id uuid,
    p_lines jsonb,
    p_memo text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_name text;
    v_hash bytea;
    v_norm jsonb;
    v_existing public.inventory_transfers%ROWTYPE;
    v_line jsonb;
    v_lines jsonb := '[]'::jsonb;
    v_exp jsonb;
    v_stock public.inventory_stocks%ROWTYPE;
    v_item public.inventory_items%ROWTYPE;
    v_origin public.inventory_transfer_items%ROWTYPE;
    v_qty numeric;
    v_out numeric;
    v_from_team uuid;
    v_header_id uuid;
    v_line_no int := 0;
    v_to_slot text;
    v_ids uuid[] := '{}';
    v_to_label text;
    v_before numeric;
    v_after numeric;
BEGIN
    PERFORM inventory_transfer_internal.assert_staff();
    v_name := inventory_transfer_internal.actor_name();
    IF p_request_id IS NULL OR p_to_location_id IS NULL OR p_lines IS NULL
       OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION '반납 요청이 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.inventory_locations WHERE id = p_to_location_id AND site = 'factory'
    ) THEN
        RAISE EXCEPTION '공장 도착 위치를 확인해 주세요.' USING ERRCODE = '22023';
    END IF;
    v_to_label := inventory_transfer_internal.location_path(p_to_location_id);

    v_norm := jsonb_build_object(
        'purpose', 'return',
        'to_location_id', p_to_location_id,
        'memo', coalesce(p_memo, ''),
        'lines', (
            SELECT coalesce(jsonb_agg(x ORDER BY x->>'original_line_id', x->>'from_stock_id'), '[]'::jsonb)
            FROM (
                SELECT jsonb_build_object(
                    'original_line_id', e->>'original_line_id',
                    'from_stock_id', e->>'from_stock_id',
                    'expected_revision', e->>'expected_revision',
                    'quantity', e->>'quantity',
                    'to_slot_code', btrim(coalesce(e->>'to_slot_code', ''))
                ) AS x FROM jsonb_array_elements(p_lines) e
            ) q
        )
    );
    v_hash := decode(md5(v_norm::text) || md5('rtb-return|' || v_norm::text), 'hex');
    SELECT * INTO v_existing FROM public.inventory_transfers WHERE request_id = p_request_id;
    IF FOUND THEN
        IF v_existing.created_by = v_uid AND v_existing.request_hash = v_hash THEN
            RETURN jsonb_build_object(
                'transfer_id', v_existing.id,
                'transfer_no', v_existing.transfer_no,
                'confirmed_at', v_existing.confirmed_at,
                'line_count', v_existing.line_count,
                'affected_item_ids', (
                    SELECT coalesce(jsonb_agg(DISTINCT item_id), '[]'::jsonb)
                    FROM public.inventory_transfer_items WHERE transfer_id = v_existing.id
                ),
                'replayed', true
            );
        END IF;
        RAISE EXCEPTION '중복 요청이 충돌합니다.' USING ERRCODE = '23505';
    END IF;

    FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines)
                  ORDER BY value->>'from_stock_id', value->>'original_line_id' LOOP
        IF coalesce(v_line->>'original_line_id', '') = '' THEN
            RAISE EXCEPTION '반납은 원반출 상세가 필요합니다.' USING ERRCODE = '22023';
        END IF;
        SELECT d.* INTO v_origin
        FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers h ON h.id = d.transfer_id
        WHERE d.id = (v_line->>'original_line_id')::uuid
          AND h.transfer_type = 'dispatch' AND h.purpose = 'move'
          AND NOT EXISTS (SELECT 1 FROM public.inventory_transfers r WHERE r.reversed_transfer_id = h.id);
        IF NOT FOUND THEN
            RAISE EXCEPTION '원반출 전표를 확인할 수 없습니다.' USING ERRCODE = 'P0002';
        END IF;
        SELECT * INTO v_stock FROM public.inventory_stocks
        WHERE id = (v_line->>'from_stock_id')::uuid FOR UPDATE;
        IF NOT FOUND OR v_stock.item_id <> v_origin.item_id THEN
            RAISE EXCEPTION '반납 재고가 올바르지 않습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF v_stock.revision IS DISTINCT FROM (v_line->>'expected_revision')::bigint THEN
            RAISE EXCEPTION '재고가 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
        END IF;
        SELECT * INTO v_item FROM public.inventory_items WHERE id = v_stock.item_id FOR UPDATE;
        v_from_team := inventory_transfer_internal.team_root(v_stock.location_id);
        v_qty := (v_line->>'quantity')::numeric;
        IF v_qty IS NULL OR v_qty <= 0 OR v_qty >= 'Infinity'::numeric OR v_qty <> v_qty THEN
            RAISE EXCEPTION '반납 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF upper(v_item.unit) = 'EA' AND v_qty <> trunc(v_qty) THEN
            RAISE EXCEPTION 'EA 단위는 정수만 반납할 수 있습니다.' USING ERRCODE = '22023';
        END IF;
        IF v_qty > v_stock.quantity THEN
            RAISE EXCEPTION '재고가 부족합니다.' USING ERRCODE = 'P0001';
        END IF;
        SELECT coalesce(v_origin.quantity, 0) - coalesce((
            SELECT sum(r.quantity) FROM public.inventory_transfer_items r
            JOIN public.inventory_transfers h ON h.id = r.transfer_id
            WHERE r.original_line_id = v_origin.id AND h.purpose = 'return'
              AND NOT EXISTS (SELECT 1 FROM public.inventory_transfers x WHERE x.reversed_transfer_id = h.id)
        ), 0) INTO v_out;
        IF v_qty > v_out THEN
            RAISE EXCEPTION '원반출 잔량을 초과했습니다.' USING ERRCODE = 'P0001';
        END IF;
        -- Current bin must still hold this origin (FIFO remaining at bin).
        IF NOT EXISTS (
            SELECT 1 FROM inventory_transfer_internal.open_origins(
                v_item.id, v_from_team, v_stock.location_id, v_stock.slot_code
            ) o WHERE o.origin_id = v_origin.id AND o.remaining >= v_qty
        ) THEN
            RAISE EXCEPTION '해당 위치의 원반출 잔량이 부족합니다.' USING ERRCODE = 'P0001';
        END IF;
        v_to_slot := btrim(coalesce(v_line->>'to_slot_code', ''));
        v_ids := array_append(v_ids, v_item.id);
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
            'stock', to_jsonb(v_stock), 'item', to_jsonb(v_item),
            'qty', v_qty, 'to_location_id', p_to_location_id, 'to_slot', v_to_slot,
            'from_team', v_from_team, 'origin', v_origin.id
        ));
    END LOOP;

    INSERT INTO public.inventory_transfers(
        request_id, request_hash, transfer_type, purpose,
        from_site, to_site, from_scope, to_scope,
        from_location_id, to_location_id, from_label, to_label,
        line_count, created_by, created_by_name, memo
    ) VALUES (
        p_request_id, v_hash, 'inbound', 'return',
        'workteam', 'factory', 'site', 'location',
        NULL, p_to_location_id, '작업팀', v_to_label,
        jsonb_array_length(v_lines), v_uid, v_name, coalesce(p_memo, '')
    ) RETURNING id INTO v_header_id;

    FOR v_exp IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
        v_line_no := v_line_no + 1;
        INSERT INTO public.inventory_transfer_items(
            transfer_id, line_no, item_id, from_stock_id,
            from_location_id, to_location_id, from_team_id, to_team_id,
            from_path, to_path, from_slot_code, to_slot_code, quantity,
            item_name, item_spec, unit, item_snapshot, original_line_id
        ) VALUES (
            v_header_id, v_line_no,
            (v_exp->'item'->>'id')::uuid,
            (v_exp->'stock'->>'id')::uuid,
            (v_exp->'stock'->>'location_id')::uuid,
            p_to_location_id,
            (v_exp->>'from_team')::uuid,
            NULL,
            inventory_transfer_internal.location_path((v_exp->'stock'->>'location_id')::uuid),
            v_to_label,
            v_exp->'stock'->>'slot_code',
            v_exp->>'to_slot',
            (v_exp->>'qty')::numeric,
            v_exp->'item'->>'name',
            coalesce(v_exp->'item'->>'spec', ''),
            v_exp->'item'->>'unit',
            inventory_transfer_internal.item_snapshot((v_exp->'item'->>'id')::uuid),
            (v_exp->>'origin')::uuid
        );
    END LOOP;

    FOR v_exp IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
        PERFORM inventory_transfer_internal.apply_move_qty(
            (v_exp->'stock'->>'id')::uuid,
            (v_exp->'item'->>'id')::uuid,
            p_to_location_id,
            v_exp->>'to_slot',
            (v_exp->>'qty')::numeric
        );
    END LOOP;

    RETURN jsonb_build_object(
        'transfer_id', v_header_id,
        'transfer_no', (SELECT transfer_no FROM public.inventory_transfers WHERE id = v_header_id),
        'confirmed_at', (SELECT confirmed_at FROM public.inventory_transfers WHERE id = v_header_id),
        'line_count', v_line_no,
        'affected_item_ids', to_jsonb((SELECT array_agg(DISTINCT x) FROM unnest(v_ids) x)),
        'replayed', false
    );
END;
$$;

-- Grant table DML to transfer owner functions via definer; keep grants for invoker paths until cutover.
REVOKE ALL ON FUNCTION inventory_transfer_internal.actor_name(),
    inventory_transfer_internal.assert_staff(),
    inventory_transfer_internal.team_root(uuid),
    inventory_transfer_internal.location_path(uuid),
    inventory_transfer_internal.item_snapshot(uuid),
    inventory_transfer_internal.open_origins(uuid,uuid,uuid,text),
    inventory_transfer_internal.lock_bin(uuid,uuid,text),
    inventory_transfer_internal.apply_move_qty(uuid,uuid,uuid,text,numeric),
    inventory_transfer_internal.apply_initial_stocks(uuid,jsonb)
    FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text),
    public.return_inventory_transfer(uuid,uuid,jsonb,text)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text),
    public.return_inventory_transfer(uuid,uuid,jsonb,text)
    TO authenticated;

-- Recreate create/edit grants after OR REPLACE
REVOKE ALL ON FUNCTION public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)
    TO authenticated;

COMMIT;

```

---

## 부록 B. post_cutover_permissions.sql

```sql
-- 2-2 cutover template. Do NOT run on production without staging verification.
-- Preconditions (all required):
--   1) 1.5 + 2-1 + phase2-2/inventory_transfer_rpc.sql applied
--   2) confirm/return/create/info/delete RPCs verified under authenticated
--   3) Legacy clients blocked or expired
--   4) SET rtb.inventory_cutover_verified = 'yes' in the same session
BEGIN;
DO $$
BEGIN
    IF current_setting('rtb.inventory_cutover_verified', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION '컷오버 검증 플래그가 없습니다.';
    END IF;
    IF to_regprocedure('public.confirm_inventory_transfer(uuid,text,text,uuid,text,uuid,jsonb,text)') IS NULL
       OR to_regprocedure('public.return_inventory_transfer(uuid,uuid,jsonb,text)') IS NULL
       OR to_regprocedure('inventory_transfer_internal.apply_initial_stocks(uuid,jsonb)') IS NULL THEN
        RAISE EXCEPTION '필수 RPC 또는 create용 initial_stocks 함수가 없습니다.';
    END IF;
END;
$$;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES
    ON public.inventory_stocks FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES
    ON public.inventory_items, public.inventory_locations, public.inventory_item_photos
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.inventory_edit_stocks(uuid, jsonb, bigint, jsonb)
    FROM PUBLIC, anon, authenticated;

-- Keep SELECT on stocks/items/photos/locations for app reads.
-- Keep EXECUTE on: create_item, update_item_info, delete_item, delete_location_tree,
-- confirm_inventory_transfer, return_inventory_transfer.

DO $$
BEGIN
    IF has_table_privilege('authenticated', 'public.inventory_stocks', 'INSERT')
       OR has_table_privilege('authenticated', 'public.inventory_stocks', 'UPDATE')
       OR has_table_privilege('authenticated', 'public.inventory_stocks', 'DELETE')
       OR has_function_privilege('authenticated', 'public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION '재고 직접 쓰기 또는 edit_stocks 실행권이 남아 있습니다.';
    END IF;
END;
$$;
COMMIT;

```
