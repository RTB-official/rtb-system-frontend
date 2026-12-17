# Inventory Phase 4 Fix Report — 결과 미확인 잠금 · 모바일 history · 동작 검증

작성일: 2026-12-17  
범위: 4차 구현 최종 보완 (UI 디자인/레이아웃 유지)  
제한: 운영 DB·SQL/RPC 계약 변경·배포·git commit/push 없음. 기존 작업자 변경사항 보존.

---

## 1. 요약

| 항목 | 결과 |
| --- | --- |
| 결과 미확인(ambiguous) 중복 이동 방지 | 수정 완료 — 신규 `requestId` 발급 차단, fingerprint 고정, sessionStorage 복구, abandon 해제 |
| 모바일 뒤로가기 history | 수정 완료 — 열릴 때 1회 push, X/딤/취소 시 정리, 확인 모달 우선 |
| Playwright 실제 동작 검증 | 10/10 통과 (문자열 계약·단위·브라우저 동작 구분) |
| fixture 실사진 썸네일 | **미교체** — 저장소에 공구 실사진 없음 (외부 반입 금지) |
| PC/모바일 재캡처 | `inventory-phase4-fix-screenshots/` 20장 unique |
| `npm run build` | 성공 |

---

## 2. 발견 원인

### 2.1 결과 미확인 + fingerprint 변경 시 신규 requestId

`useInventoryTransferCart.submit`는 soft network 실패 시 `ambiguousPending`을 세웠지만, 이후 수량·메모·출발/도착지 변경이 `invalidateRequestId`로 fingerprint를 무효화하면 **새 UUID를 발급**할 수 있었다. 장바구니 비우기·모드 종료로도 잠금을 우회할 수 있어 중복 이동 위험이 있었다. 새로고침 시 in-memory 잠금이 사라져 동일 위험이 재현됐다.

### 2.2 모바일 history 중복 push

패널이 수량 변경 등으로 리렌더될 때(또는 StrictMode 재마운트) `pushState`가 반복되면 뒤로가기 한 번에 패널이 닫히지 않았다. X/딤 닫기 시 history 정리가 없으면 잔여 엔트리가 남았다.

### 2.3 썸네일

fixture는 `data:image/svg+xml` 색상 박스. 프로젝트 `public/` 및 소스 트리에 토크렌치·스패너·소켓·전동공구 **실사진 자산이 없음**(로고·엑셀 추출 이미지뿐). 외부 다운로드는 하지 않음.

---

## 3. 변경 전후 동작

| 시나리오 | 변경 전 | 변경 후 |
| --- | --- | --- |
| 네트워크 타임아웃 후 수량 변경 | 변경 가능 → 새 requestId 가능 | 입력 잠금 + 가드 메시지 |
| 동일 내용 재시도 | fingerprint 맞으면 재사용(불완전) | 최초 requestId·snapshot 강제 재사용 |
| 장바구니 비우기/모드 OFF | 잠금 우회 가능 | 차단. OFF 시 abandon 확인 후만 해제 |
| 새로고침 | 잠금 소실 | sessionStorage(`userKey`+`siteKey`) 복구 |
| 성공/명확 실패 | — | `clearAmbiguousLock` |
| 패널 열기 | 리렌더 시 history 누적 가능 | `pushedRef`로 1회만 push |
| 뒤로가기 | 모달/패널 혼선 가능 | 확인 모달 먼저 닫기 → 패널 |
| X/딤/취소 | history 잔여 가능 | `popOwnedHistory` |

---

## 4. 변경 소스

| 파일 | 역할 |
| --- | --- |
| `transferAmbiguousStore.ts` | **신규** — user/site별 sessionStorage snapshot |
| `useInventoryTransferCart.ts` | `guardAmbiguousMutation`, submit 시 ambiguous+fingerprint 불일치 차단, persist/restore, `confirmAbandonAmbiguous` |
| `InventoryTransferMobilePanel.tsx` | history 1회 push, `requestClose`, confirm 우선, `inputsLocked` |
| `InventoryTransferCart.tsx` | PC 동일 잠금 UI·disabled |
| `MaterialStatusPage.tsx` | `persistenceKey`, abandon ConfirmDialog, 패널 `confirmOpen`/`onDismissConfirm` |
| `tests/inventory-phase4-fix-behavior.test.cjs` | 문자열·단위·Playwright 동작 |
| `scripts/phase4-fix-capture.mjs` | 재캡처 |

---

## 5. 서버 멱등성 계약 (확인만, 변경 없음)

기존 계약(1차 보고서·클라이언트 `inventoryApi`):

- `inventory_transfers.request_id` **UNIQUE**
- RPC `confirm_inventory_transfer` / `return_inventory_transfer`에 `p_request_id` 전달
- 응답에 `replayed` 포함 — 동일 request_id 재시도 시 동일 전표 재응답 의도
- 클라이언트는 성공 또는 soft-network 모호 시에만 동일 ID 유지; hard fail 시 잠금 해제

**이번 작업에서 SQL/RPC 시그니처·DB는 변경하지 않음.**

---

## 6. 테스트 결과

### 6.1 구분

| 종류 | 내용 |
| --- | --- |
| string-contract | 소스에 가드·store·history·abandon 배선 존재 |
| unit | ambiguous store user/site 분리 |
| behavior (Playwright) | 실제 Chromium/Edge 브라우저 동작 |

명령: `CAPTURE_BASE_URL=http://localhost:5175 node --test tests/inventory-phase4-fix-behavior.test.cjs`

### 6.2 Playwright 시나리오 (전부 통과)

1. 장바구니 열기/닫기 5회 — history 순증가 없음  
2. 수량 변경 10회 후 뒤로가기 — 패널만 닫힘, FAB 배지 유지  
3. 이동 확정 연속 터치 — RPC 1회·동일 requestId  
4. 응답 유실 → 잠금 → 수량 disabled → 새로고침 복구 → 동일 requestId 성공  
5. 미확인 상태에서 취소 → abandon 확인(우회 차단)  
6. 최신 재고 적용 후 이동  
7. 확인 모달 + 뒤로가기 → 모달만 닫힘, 패널 유지  
8. 360/390/430/768 viewport 및 모바일↔PC 전환 시 선택 유지  

### 6.3 빌드

`npm run build` 성공.

---

## 7. 캡처

경로: `inventory-phase4-fix-screenshots/`  
모바일 390×844 13장 + contact-sheet, PC 1920×1080 5장 + contact-sheet.  
메타: `capture-meta.json` (20 unique SHA-256).

추가 컷: `12-Mobile-결과미확인잠금.png`, `PC-05-결과미확인잠금.png`, abandon 확인(`13-Mobile-…`).

fixture 썸네일은 SVG 유지(실사진 없음).

---

## 8. 미해결 · 서버 측 후속 DB 작업 (임의 구현 안 함)

1. **결과 조회 RPC 부재** — 클라이언트가 서버에서 “이 request_id가 이미 확정됐는지”를 조회할 API가 없음. 현재는 sessionStorage + 동일 ID 재시도에 의존.  
   - 후속 제안: `get_inventory_transfer_by_request_id(p_request_id)` 또는 confirm 응답과 동일 shape의 조회 RPC.
2. **서버 측 replayed/해시 검증 강화** — UNIQUE만으로는 “다른 payload + 같은 request_id” 거부를 보장하지 않을 수 있음(1차 보고서 기술).  
   - 후속: `request_hash`와 payload 대조 후 불일치 시 명확한 도메인 오류.
3. **탭/기기 간 잠금** — sessionStorage는 탭 단위. 다중 탭·다른 브라우저는 공유되지 않음 → 서버 조회 API로 보완 필요.
4. **실사진 썸네일** — 운영 스토리지/에셋 파이프라인에서 공구 사진 확보 후 fixture 교체.
5. **TTL/관리자 강제 해제** — 영구 잠금 방지는 abandon UI로 처리. 서버 측 만료·관리자 해제는 미구현(DB 작업).

---

## 9. 산출물

- `inventory-phase4-fix-report.md` (본 문서)
- `inventory-phase4-fix-changes.patch`
- `inventory-phase4-fix-screenshots/`
- `RTB-inventory-phase4-fix-review.zip`

ZIP 포함: 변경 소스, 테스트, 캡처 원본, 보고서, 패치.
