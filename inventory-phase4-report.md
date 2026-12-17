# Inventory Phase 4 Report — 모바일 위치이동 장바구니

작성일: 2026-12-17  
범위: 모바일 UI + 3차 잔여(pendingRevision·결과 모호) + fixture 밀도 개선  
제한: 운영 DB/SQL/RPC 계약/배포/commit·push 없음

## 1. 구현 요약

- 위치이동 ON 시 모바일(`useIsMobile`, &lt;768px): 플로팅 장바구니 FAB + 우측 슬라이드 패널(~95vw)
- OFF 시 기존 +등록·상세 사이드패널 유지
- ON 바에서 출발지 선택(연한 하늘색 배경)
- PC는 기존 인라인 sticky 장바구니 유지, 모바일과 **이중 렌더/이중 RPC 방지**
- 공통 훅 `useInventoryTransferCart` 재사용(확정·fingerprint·swap·합계)

## 2. 변경 파일 및 역할

| 파일 | 역할 |
| --- | --- |
| `InventoryTransferMobilePanel.tsx` | 모바일 장바구니 포털(헤더/푸터 고정, 100dvh·safe-area) |
| `InventoryTransferBar.tsx` | 모바일 FROM 셀렉트 옵션 |
| `InventoryTransferCartItem.tsx` | 최신 재고 적용 UI |
| `InventoryTransferCart.tsx` | 비우기 확인·revision·모호상태 배너 |
| `InventoryTransferStockPicker.tsx` | 모바일 하단 시트 |
| `useInventoryTransferCart.ts` | `resultAmbiguous`, `acceptPendingRevision` 가드, `previousAvailableQty` |
| `inventoryTransferFixture.ts` | 30+ 품목·복수 카테고리·SVG 썸네일 |
| `MaterialStatusPage.tsx` | FAB/패널 배선, clear 확인, adapters 동적 mock |
| `scripts/phase4-capture.mjs` | Playwright 캡처 |
| `tests/inventory-phase4-mobile.test.cjs` | 단위/계약 테스트 |

## 3. PC/모바일 공통 로직

단일 `useInventoryTransferCart` 인스턴스. 화면만 분기:

- 모바일: `InventoryTransferMobilePanel` + FAB
- PC/태블릿(≥768): `InventoryTransferCart` 인라인

확정 모달·ConfirmDialog·RPC adapters는 공유.

## 4. 반응형 전환

- `useIsMobile`: 768px 미만
- 리사이즈 시 장바구니 `lines` 유지, 패널은 OFF 시 닫힘
- 목록 `pb`에 FAB safe-area 여유

## 5. 장바구니 상태

- 키: `itemId|fromStockId`
- 배지: `summary.itemCount` = unique itemId
- 패널 X/딤/뒤로가기: 선택 유지
- 전체 비우기: 확인 후 `clearLines`
- 취소/OFF: 품목 있으면 종료 확인 후 초기화 (역전표 RPC 없음)

## 6. 이동 확정·오류

기존 PC와 동일: 검증 → 확인 모달 → confirm/return 1회 → 성공 시 초기화·재조회.  
실패 시 선택/수량 유지. `failStockIds`면 해당 행만 강조.

## 7. 3차 잔여 해결

| 항목 | 결과 |
| --- | --- |
| pendingRevision UI | 「최신 재고 적용」버튼, 보유량 전→후 표시, 0수량/출발지 불일치 차단, 수량 clamp 안내 |
| 네트워크 모호 | `resultAmbiguous` 배너, fingerprint 보존·동일 재시도만, 신규 ID 방지 |
| RPC/DB 추가 | 없음(계약 유지). 서버측 결과 조회 API는 미제공 → 보고서에 제한으로 기록 |

## 8. 테스트 결과

`node --test tests/inventory-phase3-*.cjs tests/inventory-phase4-mobile.test.cjs`

| | |
| --- | --- |
| 성공 | 15 |
| 실패 | 0 |
| 미실행 | 0 |

구분: 단위(summarize/fingerprint/fixture) vs 문자열 계약 vs Playwright 캡처(동작).

`npm run build`: 성공.

## 9. 캡처 및 해시

모바일 **390×844**, PC **1920×1080**, DSF=1. 중복 없음(18 unique).

### 모바일

| 파일 | SHA-256 |
| --- | --- |
| 01-Mobile-기본화면-OFF.png | `71a7ed2c0999bf30ab3c1f756248028b7894391fc1c9b67a1c2866bb53602953` |
| 02-Mobile-위치이동-ON.png | `0853ccf171a2fa476cf8d6a6121946f6108f515d3f01e634abd93d7e3f229183` |
| 03-Mobile-출발지선택.png | `b7e3dadeb29ba86b2ba9f9af9ba67a21bc9603f8df8e64c96330f0d210e5f0c5` |
| 04-Mobile-다중선택-배지.png | `91ce65299b8d2905003214a479775ee1c90c79ee4f497be73ac54ccd398461cc` |
| 05-Mobile-장바구니패널.png | `8f2f9f4aaa797b065711539559ea47afbf9fd790695864f6378c29bd2476f5b1` |
| 06-Mobile-도착지선택.png | `7dafb0563fd7e7ec203c7a91ffae07aeaa7c2337f5bbd09e2fc4f377474eebdb` |
| 07-Mobile-수량조절.png | `06683e0a4c0756f8566f42a88b9c309038af8bf68ad091a4c3e8ac00b6d733e3` |
| 08-Mobile-이동확인.png | `36f0407eeae7e7f60a59401db943d85559c1c08e35e31dd21d5144942541e747` |
| 09-Mobile-이동완료.png | `f95c1207403555b60dce31423c89a23002d801ed2e03cbe541c3cb5ae0140ee1` |
| 10-Mobile-재고부족오류.png | `642022b7858edf5e6453ce85640382407c033dae983b337286dc9c699da8f1e9` |
| 11-Mobile-최신재고재확인.png | `313f730518a0fc5ebcf4166665c2ce4ecd6c1c002a19c5ca64a140c6671ea509` |
| 12-Mobile-장바구니취소확인.png | `ea8e60728d0e3f62decfcf831405ab5ced2d334b301d0e5247e06d2ba65a6fd9` |
| contact-sheet-mobile.png | `70ba63e2718fc5ba4327cad98ee17b7ec9c1771c90e616f8836cbdae9640ab18` |

### PC (개선 fixture 재촬영)

| 파일 | W×H |
| --- | --- |
| PC-01~04, contact-sheet-pc.png | 1920×1080 |

## 10. 회귀

- 3차 단위 테스트 통과
- PC 인라인 장바구니·확정 모달 유지
- OFF 시 등록 FAB·상세 패널 유지
- 빌드 성공

## 11. 미해결·제한

- Playwright Chromium 설치 불안정 → Edge channel 폴백
- 서버에 “요청 결과 조회” RPC 없음 → 모호 상태는 클라이언트 fingerprint 재시도만 가능
- 가로 회전 자동화는 캡처 스크립트에 포함하지 않음(리사이즈 시 상태 유지는 코드로 보장)
- fixture 썸네일은 SVG data-URL(실사진 스토리지 미사용)

## 12. 운영 적용 전 검토

- DEV fixture 라우트(`/dev/inventory-transfer-preview`) 운영 빌드 제외 확인(이미 `import.meta.env.DEV`)
- 실제 권한·RLS·이동 경로 정책과 UI 검증 정렬
- 모호 상태 UX를 운영자 가이드에 문서화

## 13. 다음 단계 권장

1. (선택) `get_inventory_transfer_by_request_id` 조회 RPC로 모호 상태 해소  
2. 모바일 E2E를 CI에 Playwright 고정 브라우저로 편입  
3. 실기기(iOS Safari safe-area) 스모크

## 산출물

- `inventory-phase4-report.md`
- `inventory-phase4-changes.patch`
- `inventory-phase4-screenshots/`
- `RTB-inventory-phase4-review.zip`
