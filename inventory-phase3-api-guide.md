# RTB 공구·자재 3차 UI용 API 가이드

2026-12-17 · 장바구니 UI는 구현하지 않음. 아래는 **현재 구현된** TypeScript/RPC 기준이다.

## 관련 파일

| 구분 | 경로 |
|---|---|
| 클라이언트 API | `src/lib/inventoryApi.ts` |
| 이동·반납 RPC | `supabase/phase2-2/inventory_transfer_rpc.sql` |
| 취소(역전표) RPC | `supabase/phase2-3/inventory_transfer_reversal.sql` |
| 권한 전환(미적용) | `supabase/phase2-3/post_cutover_permissions.sql` |
| 위치/목록 UI(참고) | `src/pages/Materials/inventory/*`, `MaterialStatusPage.tsx` |

## TypeScript 함수

| 함수 | 용도 |
|---|---|
| `fetchInventoryLocations(site?)` | 공장/작업팀 위치 트리 |
| `fetchInventoryItems(filters, opts)` | 사이트·위치 범위 목록(양수 재고 우선) |
| `fetchInventoryItemDetail(id, opts)` | 상세·재고 행·revision |
| `confirmInventoryTransfer(input)` | 반출·팀이동·위치이동 확정 |
| `returnInventoryTransfer(input)` | 작업팀→공장 반납(원반출 FIFO) |
| `reverseInventoryTransfer(input)` | 확정 전표 전체 취소(admin) |
| `confirmInventoryStockLocationMove(input)` | 간편 1건 이동(내부에서 confirm/return 분기) |
| `inferInventoryTransferType(...)` | 출발/도착 사이트로 유형 추론 |
| `inventoryLocationTeamRoot(locations, id)` | 작업팀 루트 UUID |
| `inventoryStockRef(stock)` | `{ id, revision }` |

## 타입·입력

```ts
type InventoryTransferType =
  | "dispatch" | "inbound" | "team_transfer" | "team_relocation" | "relocation";
type InventoryTransferScope = "site" | "location" | "unlocated";

type InventoryTransferLineInput = {
  fromStockId: string;
  itemId: string;
  expectedRevision: number; // inventory_stocks.revision
  fromLocationId: string | null;
  fromSlotCode: string;
  toLocationId: string | null;
  toSlotCode: string;
  quantity: number;
  originalLineId?: string | null; // 반납·팀이동 시 선택. 생략 시 서버 FIFO
};

// confirmInventoryTransfer
{
  requestId: string; // crypto.randomUUID(), 재시도 시 동일 값 유지
  transferType: InventoryTransferType;
  fromScope: InventoryTransferScope;
  fromLocationId?: string | null;
  toScope: InventoryTransferScope;
  toLocationId?: string | null;
  lines: InventoryTransferLineInput[];
  memo?: string;
}

// returnInventoryTransfer — transferType 고정 inbound
{
  requestId: string;
  toLocationId: string | null; // null = 공장 미지정
  lines: Array<{
    fromStockId: string;
    expectedRevision: number;
    quantity: number;
    originalLineId?: string;
    itemId?: string;
    fromLocationId?: string | null;
    fromSlotCode?: string;
    toSlotCode?: string;
  }>;
  memo?: string;
}

// reverseInventoryTransfer — 서버에서 profiles.role='admin'만 허용
{
  requestId: string;
  transferId: string;
  reason: string; // 필수, trim 후 빈 문자열 거부
}
```

반환(`InventoryTransferResult`): `transferId`, `transferNo`, `confirmedAt`, `lineCount`, `affectedItemIds`, `replayed`.

## 출발지·도착지 선택

- 출발은 **실제 재고 행**(`fromStockId` + 위치 + 슬롯 + revision) 기준이다. 전표 UUID를 출발로 쓰지 않는다.
- 도착은 위치 UUID 또는 공장 `unlocated`(위치 null). 작업팀은 미지정 도착 불가.
- `fromScope`/`toScope`:
  - `location`: 단일 위치 ID 필수
  - `unlocated`: 공장만, location_id null
  - `site`: 여러 출발 칸을 한 전표에 담을 때(도착은 한 곳). 3차 장바구니 일괄 반출에 사용

## 공장 전체·미지정·위치별 재고

- 목록: `fetchInventoryItems`에 사이트/위치 필터. 양수 재고가 있는 품목만 해당 범위에 표시.
- 상세: `fetchInventoryItemDetail` → `stocks[]` (`locationId`, `locationSite`, `slotCode`, `quantity`, `revision`).
- 위치 미지정: `locationId === null`. 간편 이동 시 `itemSite`를 함께 넘긴다(`confirmInventoryStockLocationMove`).
- 동일 품목·여러 선반: 장바구니 줄마다 **서로 다른 `fromStockId`**로 넣는다.

## 여러 품목 일괄 이동 예시

```ts
const requestId = crypto.randomUUID();
await confirmInventoryTransfer({
  requestId,
  transferType: "dispatch",
  fromScope: "site",
  toScope: "location",
  toLocationId: teamBoxId,
  lines: [
    { fromStockId: a.id, itemId, expectedRevision: a.revision,
      fromLocationId: shelf1, fromSlotCode: "", toLocationId: teamBoxId, toSlotCode: "", quantity: 2 },
    { fromStockId: b.id, itemId: item2, expectedRevision: b.revision,
      fromLocationId: shelf2, fromSlotCode: "", toLocationId: teamBoxId, toSlotCode: "", quantity: 1 },
  ],
});
```

## revision·장바구니 식별키·request_id

- 줄 식별 권장 키: `` `${itemId}|${fromStockId}|${toLocationId ?? "unlocated"}|${toSlotCode}` ``
- `expectedRevision`: 담는 시점의 `stock.revision`. 확정 시 서버 불일치 → `IV002`류 메시지.
- `requestId`: 담기 단계가 아니라 **확정 클릭 시** 생성. 동일 본문 재시도만 같은 ID 재사용. 성공·입력 변경 시 새 ID. 탭을 넘는 영속 저장은 현재 API에 없음.

## 자동 반납

- 작업팀 → 공장: `confirmInventoryStockLocationMove`가 `returnInventoryTransfer`로 보낸다.
- `originalLineId` 생략 시 서버가 해당 칸 `open_origins` FIFO로 분할한다.
- 추적 재고와 출처 없는 재고를 한 전표에 섞으면 거부. 추적분만 먼저 반납.

## 취소

```ts
await reverseInventoryTransfer({
  requestId: crypto.randomUUID(),
  transferId,
  reason: "입력 오류 정정",
});
```

- 전표 **전체** 취소만. 부분 줄 취소 없음.
- 후속이 있으면 `후속 전표 TR-…를 먼저 취소해 주세요.` → UI는 역순 안내.
- staff 호출 시 권한 오류. 클라이언트 관리자 플래그로 우회 불가.

## 오류 처리

| 증상 | 권장 UI |
|---|---|
| 재고가 변경/revision | 장바구니 해당 줄 새로고침 |
| 재고 부족 | 수량 재확인, 다른 칸 재선택 |
| 후속 전표… | 취소 순서 안내 |
| 중복 요청 충돌 | 목록 갱신 후 새 requestId |
| 관리자만 취소 | 취소 버튼 숨김 또는 안내 |
| 이미 취소/역전표 | 이력 화면으로 이동 |

`writeError`가 PostgREST/`rpc` 오류 코드를 한글 메시지로 매핑한다.

## 이동 후 목록 갱신

- `affectedItemIds`로 상세 재조회, 또는 현재 필터로 `fetchInventoryItems` 재호출.
- 사이트 합계는 `fetchInventoryStats` 또는 목록 재집계.

## 수량·단위

- `quantity > 0`, 유한. `EA`는 정수만.
- 표시 단위는 품목 `unit`. 전표 스냅샷의 `item_spec`은 확정 시점 값.

## 모바일·PC 공유

위 RPC/TS 함수를 공유한다. 차이점은 UI(장바구니 vs 간편 이동)뿐이다. 확정은 항상 서버 RPC.

PC 장바구니 확정 → `confirmInventoryTransfer` / `returnInventoryTransfer`.  
취소 화면(관리) → `reverseInventoryTransfer`.  
모바일 간편 이동 → `confirmInventoryStockLocationMove` 유지 가능.
