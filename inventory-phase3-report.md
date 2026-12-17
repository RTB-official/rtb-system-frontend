# RTB 공구·자재현황 3차 PC 장바구니 UI 결과

2026-12-17 · PC 위치이동 UI · **운영 DB·재고·SQL 미변경**

## 1. 구현 완료 범위

- 필터 아래 자재 위치이동 ON/OFF 바 (기본 OFF)
- ON 시 목록+우측 장바구니 분할 레이아웃 (오버레이 아님)
- FROM/TO 동적 위치 선택, 슬롯, 전환, sticky 장바구니
- 카테고리/위치/리스트·목록/카드 다중 선택·체크 UI
- 병합 카드의 복수 재고는 팝오버로 구분 선택
- 수량 ±/직접입력/전량, EA 정수, revision 보존 확정
- confirm / return RPC 일괄 1전표, requestId 재시도
- 확인·종료 모달 (역전표 RPC 미호출)
- DEV mock 미리보기 라우트 및 화면 캡처

## 2. 생성·수정 파일

| 파일 | 구분 |
|---|---|
| `src/pages/Materials/inventory/transfer/transferEndpoints.ts` | 신규 |
| `src/pages/Materials/inventory/transfer/useInventoryTransferCart.ts` | 신규 |
| `src/pages/Materials/inventory/transfer/InventoryTransferBar.tsx` | 신규 |
| `src/pages/Materials/inventory/transfer/InventoryTransferCart.tsx` | 신규 |
| `src/pages/Materials/inventory/transfer/InventoryTransferCartItem.tsx` | 신규 |
| `src/pages/Materials/inventory/transfer/InventoryTransferConfirmModal.tsx` | 신규 |
| `src/pages/Materials/inventory/transfer/InventoryTransferStockPicker.tsx` | 신규 |
| `src/pages/Materials/inventory/transfer/InventoryTransferPreviewPage.tsx` | 신규(DEV 캡처) |
| `src/pages/Materials/MaterialStatusPage.tsx` | 연동 |
| `InventoryCategoryView.tsx` / `ListView` / `LocationView` | 선택 모드 |
| `src/App.tsx` | DEV 미리보기 라우트 |
| `tests/inventory-phase3-cart.test.cjs` | 자동화 |
| `inventory-phase3-screenshots/*.png` | 캡처 8장 |

SQL·RPC·2-2/2-3 후보 SQL은 수정하지 않았다.

## 3. 장바구니 상태 구조

`useInventoryTransferCart`가 모드·FROM/TO·줄·메모·제출·모달을 보유한다.  
줄 키: `` `${itemId}|${fromStockId}` `` (도착은 패널 공통).  
UI 컴포넌트는 상태와 분리되어 4차 모바일에서 훅·확정 로직 재사용 가능하다.

## 4. FROM/TO

`buildTransferEndpointOptions(locations)`로 공장 전체·미지정·트리·작업팀 루트/하위를 만든다.  
도착은 공장 전체 제외. 슬롯 입력으로 동일 위치 슬롯 이동 지원.  
FROM 변경 시 담은 품목이 있으면 확인 후 비운다(자동 재매핑 없음).  
모드 ON 시 상단 위치 필터를 FROM에 맞추고, OFF 시 이전 필터 복원.

## 5. API·RPC

- 일반: `confirmInventoryTransfer` (한 요청에 전 줄)
- 작업팀→공장: `returnInventoryTransfer` (`inferInventoryTransferType`)
- `originalLineId` 미지정 → 서버 FIFO
- 확정 전 DB 쓰기 없음. `reverseInventoryTransfer`는 UI에서 호출하지 않음

## 6. 수량·revision

담을 때 `fetchInventoryItemDetail`로 revision 확정. 확정 시 자동 최신화하지 않음.  
EA 정수, 0/음수/초과 차단. 부족·변경 오류 시 장바구니 유지·줄 강조.

## 7. 중복 요청

확정 클릭 시 `requestId` 생성, 재시도에 동일 ID 유지. 성공 ID 재전송 방지. 제출 중 버튼 잠금.

## 8. 기존 화면 영향

OFF면 기존 너비·상세 패널·등록 FAB 유지. ON이면 상세/등록 숨김, 클릭은 장바구니 추가.  
모바일 신규 UI 없음. DEV 전용 `/dev/inventory-transfer-preview`만 추가.

## 9. 해상도 검증

브라우저 디바이스 메트릭으로 1920×1080, 1536×864에서 미리보기 캡처.  
1366·1280은 동일 flex 레이아웃(`lg` 분기)으로 대응. 실제 사용자 PC 수동 확인은 미실시.

## 10. 자동화 테스트

`tests/inventory-phase3-cart.test.cjs` 5/5 성공 (엔드포인트·범위·파일 존재).  
E2E RPC 확정은 운영/실DB 금지로 미실행.

## 11. 빌드·타입

`npm run build` 성공. tsc 기존 프로젝트 오류 패턴 유지(이번 UI로 신규 도입 없음 확인 목적의 빌드 통과).

## 12. 미구현·미검증

- 확정 전표 이력 화면의 역전표 UI
- 실계정·실재고로 MaterialStatusPage E2E
- 모바일 장바구니 UI
- 캡처는 **실제 구현 컴포넌트**의 DEV mock 페이지(`/dev/inventory-transfer-preview`)이며, 로그인·운영 재고 목록 화면 전체 캡처는 인증/운영 금지로 대체. 정적 HTML 시안 대체 아님.

## 13. 4차 모바일 재사용

훅·엔드포인트·CartItem/Confirm 로직 공유. PC 전용은 Bar 배치·페이지 레이아웃.

## 14. 운영 DB

변경 없음. 운영 재고 이동·전표·SQL·배포·commit/push 없음.
