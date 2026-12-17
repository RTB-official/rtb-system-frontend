# RTB 공구·자재현황 2-3차 결과

2026-12-17 · 로컬 후보 SQL·API·시험 · **운영 미적용**

## 1. 작업 완료 범위

- `reverse_inventory_transfer` RPC(전표 전체 취소·역전표 생성·재고 복원)
- admin 전용 서버 검증, request_id/SHA-256 멱등, 2-2와 동일한 잠금 순서
- 후속 전표·재고 부족·위치 삭제·단위 변경·재취소·역전표 재취소 차단
- 원반출 FIFO 반납 취소 시 잔량 복원 검증, 체인 역순 취소 복원
- 컷오버 SQL에 취소 RPC 포함, 운영 사전점검 읽기 전용 SQL
- TS `reverseInventoryTransfer`, 3차 UI용 API 가이드
- 격리 DB 시험 20개(요구 시나리오 1–30 대응), 2-1·2-2 회귀

## 2. 수정·생성 파일

| 파일 | 구분 |
|---|---|
| `supabase/phase2-3/inventory_transfer_reversal.sql` | 신규 |
| `supabase/phase2-3/post_cutover_permissions.sql` | 신규(2-2 컷오버+reverse) |
| `supabase/phase2-3/inventory-phase2-3-precheck.sql` | 신규 읽기 전용 |
| `tests/inventory-phase2-3.test.cjs` | 신규 |
| `src/lib/inventoryApi.ts` | `reverseInventoryTransfer`·오류 매핑 |
| `inventory-phase2-3-report.md` | 본 보고서 |
| `inventory-phase2-3-changes.patch` | 2-3 변경분 |
| `inventory-phase3-api-guide.md` | 3차 UI API |
| `RTB-inventory-phase2-3-review.zip` | 검토 묶음 |

1.5·2-1 SQL 원본 및 2-2 RPC 원본은 수정하지 않았다.

## 3. 역전표 설계·취소 허용

- 원전표 불변. `purpose='reversal'`, `reversed_transfer_id`/`reversed_line_id`, `original_line_id` 유지.
- 사이트·슬롯·팀 루트 반전. `dispatch↔inbound` 유형 전환, 동사이트 유형 유지.
- 출발 재고는 **원전표 도착 칸의 현재고**(품목·위치·슬롯). 과거 `from_stock_id`에 의존하지 않음.
- 허용: 반출·반납·팀간·팀내·공장내(슬롯 포함) **전체** 취소.
- 거부: 이미 취소, 역전표 재취소, 사유 없음, 재고 부족, 위치 삭제, 단위 불일치, 유효 후속 전표, 존재하지 않는 전표.

## 4. 원반출·FIFO 복원

- 반납 전표 취소 시 해당 반납이 `open_origins`에서 제외되며 원반출 잔량이 복원된다.
- 혼합 원반출 FIFO 반납 후 취소 시 원천별 잔량이 시험으로 복원됨(테스트 26).
- 후속 이동/반납이 남아 있으면 원전표 취소를 막고 전표번호로 역순을 안내한다.

## 5. 권한

| 작업 | admin | staff |
|---|---|---|
| confirm / return / create | ○ | ○ |
| reverse | ○ | × |
| 재고 직접 DML / edit_stocks | 컷오버 후 × | × |

클라이언트 역할 입력 없음. `profiles.role`만 사용. 팀 매핑 테이블 없음.

## 6. 동시성

네이티브 PostgreSQL 17.12, 독립 백엔드 2개.

- 동일 request_id 취소 재시도 → replay
- 다른 request_id로 이미 취소된 전표 → 명확한 오류
- 반납 vs 원반출 취소, 팀이동 vs 원반출 취소 → 잠금 후 한쪽 성공·총량 보존

PGlite는 단일 연결로 동시성 항목을 이 스위트에서 네이티브만 실행.

## 7. 테스트 대응표

| # | 내용 | 판정 |
|---|---|---|
| 1 | 반출 취소 | 성공 |
| 2–3 | 부분·전량 반납 취소 | 성공 |
| 4–7 | 팀간·팀내·공장·슬롯 취소 | 성공 |
| 8–9 | 다품목·다출발 복원 | 성공 |
| 10–11 | 합산·출발행 소멸 후 취소 | 성공 |
| 12–13 | 재취소·역전표 거부 | 성공 |
| 14–16 | staff 거부·admin·사유 | 성공 |
| 17–19 | 후속·중복복원·위치삭제 | 성공 |
| 20 | 멱등 재시도 | 성공 |
| 21–23 | 동시성(native) | 성공 |
| 24 | 상세 후 주입 오류 롤백 | 성공 |
| 25 | 총량·체인 LIFO 복원 | 성공 |
| 26 | 혼합 FIFO 반납 취소 | 성공 |
| 27 | 0수량 칸 복원 | 성공 |
| 28 | 컷오버 후 RPC | 성공 |
| 29–30 | 2-1·2-2 회귀 스위트 | 성공(별도 실행) |

성공 20 / 실패 0 / 미실행 0(네이티브 2-3). 동시성 3시나리오는 native에서 실행.

## 8. 회귀

- `inventory-phase2-1.test.cjs`: 13/13 성공(PGlite)
- `inventory-phase2-2.test.cjs`: 21/21 성공(native, skip 0)

## 9. 빌드·타입

- `npm run build` 성공
- `tsc --noEmit`: 기존과 동일 **86건**(2-3 추가·제거 0). `inventoryApi` 취소 API로 신규 오류 없음

## 10. 운영 적용 순서(격리 검증용 · 운영 미실행)

1. 운영 호환 스키마(기존 마이그레이션)
2. 1.5 `…_inventory_transfers_phase1.sql`
3. 2-1 `phase2-1/inventory_item_writes.sql`
4. 2-2 `phase2-2/inventory_transfer_rpc.sql`
5. 2-3 `phase2-3/inventory_transfer_reversal.sql`
6. `SET rtb.inventory_cutover_verified='yes'` 후 `phase2-3/post_cutover_permissions.sql`

사전: `phase2-3/inventory-phase2-3-precheck.sql` 읽기 전용.  
롤백: 컷오버 REVOKE 전으로 권한 복구 스크립트는 별도 준비 필요. 이미 발행된 역전표는 삭제하지 않는다.

구버전 클라이언트가 `inventory_edit_stocks`/직접 재고 쓰기를 쓰면 컷오버 후 실패한다. 신 RPC와 구 직접쓰기가 공존하면 이력·수량 불일치 위험이 있으므로 **컷오버 전 구 경로 차단**이 필요하다.

## 11. 미검증·남은 문제

- 운영/스테이징 DB·PostgREST·실제 브라우저 UI 미검증
- 부분 줄 취소 미지원
- 팀별 직원 매핑·세분 권한 없음
- 로컬 73 vs 운영 68 마이그레이션 불일치는 기존 분석 참고, 이번에도 운영 미적용
- NULL 위치 0행 UNIQUE 충돌 가능성은 사전점검으로 확인

## 12. 3차 UI 준비

`inventory-phase3-api-guide.md`에 함수·타입·장바구니 키·request_id·취소·오류·갱신 방식을 정리했다. 장바구니 UI 자체는 미구현.

## 13. 운영 DB 미변경 확인

운영 스키마·데이터·RLS·migration repair/`db push`/배포/Git commit·push 없음. 모든 쓰기는 임시 embedded-postgres/PGlite만 사용.
