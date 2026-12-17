# Inventory Phase 3 Fix Report (PC 위치이동 장바구니)

작성일: 2026-12-17  
범위: 외부 검토 지적 보완 (캡처·swap·requestId·행 오류·합계·테스트)  
제한: 운영 DB/SQL/배포/commit·push 없음. 모바일 신규 UI 없음.

## 1. 수정 요약

| 항목 | 조치 |
| --- | --- |
| 캡처 | 축약 Preview 제거. DEV 라우트가 실제 `MaterialStatusPage` + fixture/mock RPC 렌더. Playwright 1920×1080·DSF1 PNG |
| FROM/TO 전환 | 선택 품목 있으면 확인 후 장바구니 초기화. 취소 시 유지. 확정 전 `linesMatchFrom` 재검증 |
| requestId | `buildRequestFingerprint`로 본문 정규화. 동일 재시도만 ID 재사용. 네트워크 모호 시 `ambiguousPending` |
| 행 오류 | mock `failStockIds` 또는 재조회로 문제 행만 강조. 정상 행 수량 유지. `pendingRevision`은 사용자 확인 후 적용 |
| 합계/수량 | `summarizeCart` = unique `itemId`. 복수 위치 라벨. `trimNum`/`addDecimal`. EA 정수·소수 draft 분리 |
| 필터 | `factory_all` vs `unlocated` 구분. 위치 미지정 상태 필터 시 지정 재고 투영 제외 |
| 레이스 | `generationRef`·`addingStockIds`·`submitLock` |

## 2. 주요 파일

- `src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts`
- `src/pages/Materials/inventory/transfer/InventoryTransferCart.tsx` / `CartItem` / `ConfirmModal` / `Bar`
- `src/pages/Materials/inventory/transfer/inventoryTransferFixture.ts`
- `src/pages/Materials/inventory/transfer/InventoryTransferPreviewPage.tsx` (DEV: 실제 페이지 래퍼)
- `src/pages/Materials/MaterialStatusPage.tsx`
- `scripts/phase3-fix-capture.mjs`
- `tests/inventory-phase3-fix-cart.test.cjs`

## 3. 테스트 결과

명령: `node --test tests/inventory-phase3-fix-cart.test.cjs tests/inventory-phase3-cart.test.cjs`

| 구분 | 결과 |
| --- | --- |
| 성공 | 12 |
| 실패 | 0 |
| 미실행(skip) | 0 |

검증 포함: summarizeCart·trimNum·qty draft·fingerprint·factory_all/unlocated·소스 가드(swap 문구·submitLock·fixture)·기존 endpoint 테스트.

실제 UI 상태 변경은 Playwright 캡처 스크립트로 검증(클릭·선택·수량·모달·성공/실패 mock RPC). 운영 DB 쓰기 없음.

## 4. 해상도별 검증

| 해상도 | 파일 | 확정 버튼 |
| --- | --- | --- |
| 1920×1080 | 01–08, contact-sheet | 정상 |
| 1536×864 | `extra-1536x864-cart-on.png` | 뷰포트 내 OK |
| 1366×768 | `extra-1366x768-cart-on.png` | 뷰포트 내 OK |
| 1280×720 | `extra-1280x720-cart-on.png` | 뷰포트 내 OK (footer `shrink-0`) |

## 5. 캡처 파일 (1920×1080, DSF=1)

중복 SHA 없음 (`dups: []`).

| 파일 | W×H | SHA-256 |
| --- | --- | --- |
| 01-PC-기본화면.png | 1920×1080 | `1b4c8cd23d98ec9a7c34b320955ea4df7a96cd4b071264c31f9d33655d810823` |
| 02-PC-위치이동활성화-빈장바구니.png | 1920×1080 | `cfed94d71e829c0a7a24cd3ddb5e796f9f77db074910878285b7ac3277205cc4` |
| 03-PC-출발지도착지선택.png | 1920×1080 | `f62cb53b88f46c203758df49146c74ceb927567927aad92621ab06f974f3d006` |
| 04-PC-공구다중선택.png | 1920×1080 | `eddea5b83076310032ae6e0404942418fba2c3e8bc12857b7336ff84700172fe` |
| 05-PC-장바구니수량변경.png | 1920×1080 | `63bb624bd320b30ad94701be5d7352b8adf56be74ea25c47e0c5a8449813d329` |
| 06-PC-이동확인모달.png | 1920×1080 | `5fb3a3f909721be729fd9ba05d89039203cc9bac3fccdd3c33fb859b7187f724` |
| 07-PC-이동완료알림.png | 1920×1080 | `54d29cc5991c72010aa6cc72b5b713b64848ab281c1f320b6332945cc0076a7c` |
| 08-PC-재고부족오류.png | 1920×1080 | `bfc13ada6bd349b693fdc5d383a5b99321f08c4cc3fa46f4f65b59fa675b512b` |
| contact-sheet.png | 1920×1080 | `52b80b71e6142f28f4d9c53c99ceec7d1a12f3fd11b29d9eefea22acc7add97f` |

시나리오 데이터: 공장 A-01-01 → 안재훈 팀 / 토크렌치 1·스패너17 2·스패너24 1 = 3품목 4 EA.  
04=각 1EA, 05=17mm→2, 07=mock 성공 토스트, 08=토크렌치 행만 재고 부족 강조.

캡처에 미리보기/미연결/필터생략/테스트전환/개발자도구 문구 없음. 장바구니·모달 잘림 없음.

재촬영: `CAPTURE_BASE_URL=http://localhost:5173 node scripts/phase3-fix-capture.mjs` (DEV 서버 + Playwright, Chromium 또는 Edge channel).

## 6. 남은 문제 / 후속

- Playwright Chromium 설치가 환경에 따라 중단될 수 있어 Edge channel 폴백 사용. CI에 browser binary 고정 권장.
- 행 오류 시 revision 수락 UI(`acceptPendingRevision`)는 API만 노출, 별도 버튼 UX는 미구현.
- 4차 모바일 장바구니 UI는 범위 외(기존 모바일 동작 유지).
- E2E를 `node:test`에 완전 편입하지는 않음(캡처 스크립트 별도).

## 7. 산출물

- `inventory-phase3-fix-report.md` (본 문서)
- `inventory-phase3-fix-changes.patch`
- `inventory-phase3-fix-screenshots/` (+ `capture-meta.json`)
- `RTB-inventory-phase3-fix-review.zip`
