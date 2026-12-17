# 공구·자재현황 시스템 구조 분석

> 목적: 자재 위치이동·이동전표 기능 설계를 위한 현황 파악  
> 작성일: 2026-12-17  
> 범위: **읽기 전용 분석** (코드·DB 미변경)  
> 근거: 로컬 SQL 마이그레이션 + 원격 Supabase 프로젝트 `RTB-System` (`kojdzbhewqjxdqfplqzj`) 스키마 조회 + 프론트엔드 소스

### 표기 규칙

| 표기 | 의미 |
|------|------|
| **[확인]** | 마이그레이션·원격 DB·소스 코드에서 직접 확인 |
| **[데이터]** | 원격 DB 조회 시점(2026-12-17)의 스냅샷 수치 |
| **[추측]** | 코드/스키마만으로는 확정할 수 없는 해석·의도 |

---

## 요약

- 공구·자재현황은 `inventory_*` 테이블 5개 + Storage 버킷 `inventory-item-photos`로 구성된다. **[확인]**
- 재고 수량·위치는 `inventory_stocks` 행(품목×위치×슬롯×수량)으로 관리한다. **[확인]**
- 동일 품목의 다중 위치는 스키마·UI상 가능하나, **현재 데이터는 품목당 stock 1행·전부 `location_id IS NULL`** 이다. **[데이터]**
- 위치 “이동” UI는 있으나, **이동전표·입고/출고 이력 테이블·RPC는 없다**. stocks 스냅샷을 덮어쓴다. **[확인]**
- 자재 구매(`material_purchases*`)와 재고(`inventory_*`)는 **미연동**이다. **[확인]**

---

## 1. 공구·자재 관리 관련 Supabase 테이블 전체 목록

### 1.1 핵심 테이블 (자재현황) — **[확인]**

| 테이블 | 역할 |
|--------|------|
| `inventory_categories` | 카테고리 마스터 (트리, metadata 폼/해시태그/이미지) |
| `inventory_locations` | 보관 위치 마스터 (트리, site, kind) |
| `inventory_items` | 자재(품목) 마스터 |
| `inventory_stocks` | 품목별 위치·슬롯·수량 |
| `inventory_item_photos` | 품목 사진 메타 (`storage_path`) |

### 1.2 Storage — **[확인]**

| 리소스 | 역할 |
|--------|------|
| 버킷 `inventory-item-photos` | 품목·카테고리 이미지 파일 (private) |

### 1.3 인접·비연동 테이블 — **[확인]**

| 테이블 | 비고 |
|--------|------|
| `material_purchases` | 구매·가공 신청 (자재현황과 분리) |
| `material_purchase_lines` | 구매 라인 |
| `material_purchase_receipts` | 구매 영수증 |

마이그레이션 주석(`20261026013818_inventory_status_phase1.sql`):  
「자재현황(공장 재고) 1차 스키마. 구매·가공(material_purchases)과 분리.」

### 1.4 존재하지 않는 것 — **[확인]**

원격 DB·마이그레이션 기준:

- `inventory_transfers` / `inventory_movements` / `stock_ledger` / 이동전표 류 테이블 **없음**
- `inventory_%` View **0개**
- `inventory_%` 테이블 Trigger **0개**

---

## 2. 각 테이블 컬럼·타입·PK·FK·제약

> 아래 컬럼 정의는 **원격 DB**와 마이그레이션을 대조한 결과이다. **[확인]**

### 2.1 `inventory_categories`

| 컬럼 | 타입 | NULL | 기본값 | 비고 |
|------|------|------|--------|------|
| `id` | `uuid` | NO | `gen_random_uuid()` | **PK** |
| `name` | `text` | NO | — | |
| `sort_order` | `integer` | NO | `0` | |
| `is_active` | `boolean` | NO | `true` | |
| `created_at` | `timestamptz` | NO | `now()` | |
| `updated_at` | `timestamptz` | NO | `now()` | |
| `parent_id` | `uuid` | YES | — | FK → `inventory_categories(id)` **ON DELETE CASCADE** |
| `metadata` | `jsonb` | NO | `'{}'` | formFields / formButtons / formHashtags / imagePath / systemKey 등 |

**인덱스·유니크**

- PK: `inventory_categories_pkey (id)`
- UNIQUE: `inventory_categories_parent_name_unique` on `(COALESCE(parent_id, '0000…0000'), lower(name))`
- INDEX: `inventory_categories_parent_id_idx`

### 2.2 `inventory_locations`

| 컬럼 | 타입 | NULL | 기본값 | 비고 |
|------|------|------|--------|------|
| `id` | `uuid` | NO | `gen_random_uuid()` | **PK** |
| `parent_id` | `uuid` | YES | — | FK → `inventory_locations(id)` **ON DELETE SET NULL** |
| `name` | `text` | NO | — | |
| `kind` | `text` | NO | `'zone'` | CHECK: `'zone' \| 'shelf' \| 'other'` |
| `sort_order` | `integer` | NO | `0` | |
| `created_at` | `timestamptz` | NO | `now()` | |
| `updated_at` | `timestamptz` | NO | `now()` | |
| `site` | `text` | NO | `'factory'` | CHECK: `'factory' \| 'workteam'` |

**인덱스**

- PK, `parent_id`, `site`

### 2.3 `inventory_items`

| 컬럼 | 타입 | NULL | 기본값 | 비고 |
|------|------|------|--------|------|
| `id` | `uuid` | NO | `gen_random_uuid()` | **PK** |
| `name` | `text` | NO | — | |
| `spec` | `text` | NO | `''` | |
| `category_id` | `uuid` | YES | — | FK → `inventory_categories(id)` **ON DELETE SET NULL** |
| `unit` | `text` | NO | `'EA'` | |
| `min_quantity` | `numeric` | NO | `0` | 부족 판정용 |
| `note` | `text` | NO | `''` | |
| `created_by` | `uuid` | YES | — | 앱에서 `auth.uid()` 저장. **원격 DB에 FK 제약 없음** (마이그레이션에는 `REFERENCES auth.users ON DELETE SET NULL` 정의) |
| `created_at` | `timestamptz` | NO | `now()` | |
| `updated_at` | `timestamptz` | NO | `now()` | |
| `site` | `text` | NO | `'factory'` | CHECK: `'factory' \| 'workteam'` |
| `metadata` | `jsonb` | NO | `'{}'` | fieldValues, activeButtonIds, modelName, manufacturer |

**인덱스**

- PK, `category_id`, `name`, `site`, `updated_at DESC`

### 2.4 `inventory_stocks`

| 컬럼 | 타입 | NULL | 기본값 | 비고 |
|------|------|------|--------|------|
| `id` | `uuid` | NO | `gen_random_uuid()` | **PK** |
| `item_id` | `uuid` | NO | — | FK → `inventory_items(id)` **ON DELETE CASCADE** |
| `location_id` | `uuid` | YES | — | FK → `inventory_locations(id)` **ON DELETE SET NULL** · NULL = 위치 미지정 |
| `slot_code` | `text` | NO | `''` | 선반 칸 등 |
| `quantity` | `numeric` | NO | `0` | |
| `created_at` | `timestamptz` | NO | `now()` | |
| `updated_at` | `timestamptz` | NO | `now()` | |

**중요 제약 부재 — [확인]**

- `(item_id, location_id)` 또는 `(item_id, location_id, slot_code)` **UNIQUE 없음**
- 동일 품목·동일 위치에 여러 stock 행이 DB 수준에서 허용됨
- 프론트 `buildSplitLocationStocks`는 동일 `locationId` 행을 찾아 수량을 **병합**하려 함 (앱 레벨 규칙)

### 2.5 `inventory_item_photos`

| 컬럼 | 타입 | NULL | 기본값 | 비고 |
|------|------|------|--------|------|
| `id` | `uuid` | NO | `gen_random_uuid()` | **PK** |
| `item_id` | `uuid` | NO | — | FK → `inventory_items(id)` **ON DELETE CASCADE** |
| `storage_path` | `text` | NO | — | |
| `file_name` | `text` | NO | `''` | |
| `content_type` | `text` | NO | `'image/jpeg'` | |
| `sort_order` | `integer` | NO | `0` | |
| `created_at` | `timestamptz` | NO | `now()` | |

---

## 3. 테이블 간 관계 및 참조 구조

```
inventory_categories (self: parent_id CASCADE)
        ↑ SET NULL
inventory_items ──created_by──► (auth.users — 마이그레이션 정의, 원격 FK 미확인/부재)
        │
        ├──► inventory_stocks (CASCADE on item delete)
        │         └── location_id ──SET NULL──► inventory_locations (self: parent_id SET NULL)
        │
        └──► inventory_item_photos (CASCADE on item delete)
                    └── storage: inventory-item-photos
```

**사이트 범위**

- `inventory_items.site`, `inventory_locations.site` ∈ `{factory, workteam}` **[확인]**
- `inventory_stocks`에는 site 컬럼 **없음** — 위치의 site / 품목의 site로 간접 구분 **[확인]**
- **[추측]** 품목 site와 stock이 가리키는 location.site가 불일치할 수 있음. 위치이동 UI가 타 site 위치를 고를 수 있으나 `updateInventoryItem`은 `items.site`를 갱신하지 않음.

**구매 도메인**

- `material_purchases*` ↔ `inventory_*` FK/트리거/동기화 **없음** **[확인]**

---

## 4. 현재 재고 수량 및 보관 위치 관리 방식

### 4.1 수량 — **[확인]**

- “현재고” = 해당 `inventory_items`에 속한 `inventory_stocks.quantity` 합
- 프론트 `computeItemStatus(stocks, minQuantity)`:
  - 위치 없는 수량(`location_id` null) > 0 → `unlocated`
  - 총수량 ≤ `min_quantity` → `low`
  - 그 외 → `normal`
- 별도 가용/예약/출고예정 수량 컬럼 **없음**

### 4.2 위치 — **[확인]**

- 마스터: `inventory_locations` 트리 (`kind`: zone / shelf / other, 앱 상수 `INVENTORY_LOCATION_MAX_DEPTH = 3`)
- 실재고 위치: `inventory_stocks.location_id` (+ `slot_code`)
- `location_id IS NULL` = 위치 미지정 (스키마 COMMENT와 동일)

### 4.3 현재 데이터 스냅샷 — **[데이터]** (2026-12-17)

| 지표 | 값 |
|------|-----|
| `inventory_items` | 109 |
| `inventory_stocks` | 109 |
| `location_id IS NULL`인 stock | **109** (전량 미지정) |
| stock 행이 2개 이상인 품목 | **0** |
| `(item_id, location_id, slot_code)` 중복 행 | **0** |

→ 스키마/UI는 분산 보관을 지원하지만, **운영 데이터는 아직 1품목·1재고행·위치미지정 패턴**이다.

---

## 5. 동일 자재가 여러 위치에 분산 보관되는 경우

### 5.1 설계상 처리 — **[확인]**

| 계층 | 동작 |
|------|------|
| DB | 한 `item_id`에 여러 `inventory_stocks` 행 허용. 위치별 UNIQUE 없음 |
| API | `createInventoryItem` / `updateInventoryItem`이 stocks 배열 CRUD |
| 목록 UI | `expandInventoryItemsByStock` — stock 단위로 행 펼침 |
| 위치이동 UI | `buildSplitLocationStocks` — 일부 수량 이동 시 잔량 유지 + 대상 위치 병합 |

`buildSplitLocationStocks` (`InventoryLocationMovePopover.tsx`):

1. 출발 stock에서 `moveQty` 차감(잔량 0이면 행 제거 또는 위치만 변경)
2. 동일 `locationId` 대상 stock이 있으면 **수량 합산**
3. 없으면 새 stock 행 INSERT용 draft 추가
4. 결과는 `updateInventoryItem({ stocks })`로 반영

### 5.2 한계 — **[확인]** + **[추측]**

- DB UNIQUE가 없어 병합 로직을 우회하면 중복 행이 생길 수 있음 **[확인: 제약 부재]**
- 이동은 트랜잭션 RPC가 아니라 클라이언트 다단계 delete/update/insert **[확인]**  
  → **[추측]** 중도 실패 시 stocks 불일치 가능
- 이동 이력(누가·언제·얼마·어디서→어디로) 미기록 **[확인]**

---

## 6. 등록·수정·삭제 데이터 처리 흐름

### 6.1 등록 — **[확인]**

```
InventoryItemSidePanel / InventoryItemForm
  → createInventoryItem (inventoryApi.ts)
       1) inventory_items INSERT (created_by = auth user, site, metadata…)
       2) inventory_stocks INSERT (1행 이상)
       3) (선택) Storage 업로드 + inventory_item_photos INSERT
       실패 시 item DELETE로 보상 시도 (클라이언트)
```

### 6.2 수정 — **[확인]**

```
updateInventoryItem
  1) inventory_items UPDATE (site는 이 경로에서 변경하지 않음)
  2) 기존 stocks 조회 → keepIds 밖 DELETE
  3) id 있는 stock UPDATE / 없는 stock INSERT
  4) 사진 remove / new upload
```

위치만 바꿀 때도 **동일 `updateInventoryItem`** (전표 API 없음).

### 6.3 삭제 — **[확인]**

```
deleteInventoryItem
  1) photos storage_path로 Storage 파일 삭제 시도
  2) inventory_items DELETE
     → stocks / photos 행은 FK ON DELETE CASCADE로 함께 삭제 (원격 FK 확인됨)
```

특정 위치 행만 제거: UI에서 stocks 배열에서 제외 후 `updateInventoryItem`.

### 6.4 마스터 CRUD — **[확인]**

| 대상 | Create | Update | Delete |
|------|--------|--------|--------|
| 카테고리 | `createInventoryCategory` | 이름/폼/이미지/`moveInventoryCategory`(형제 sort) | `deleteInventoryCategory` (미분류 금지) |
| 위치 | `createInventoryLocation` | `updateInventoryLocationName`만 | `deleteInventoryLocation` (하위 id 선삭제) |

위치의 kind/parent 변경 전용 API **없음**. **[확인]**

---

## 7. 입고·출고·위치이동·이력 관리 여부

| 기능 | 존재 | 근거 |
|------|------|------|
| 위치 변경(부분 수량 포함) UI | **있음** | `InventoryLocationMovePopover` + `buildSplitLocationStocks` → `updateInventoryItem` |
| 이동전표(문서번호·승인·출력) | **없음** | 테이블·화면·API 없음 |
| 입고/출고 전표·이력 | **없음** | ledger/history 테이블·함수 없음 |
| 수량 변경 감사 로그 | **없음** | `updated_at`만 |
| 구매 완료 → 재고 반영 | **없음** | `materialPurchaseApi`와 `inventoryApi` 상호 참조 없음 |
| 구매 “이력” UI | 구매 신청 목록 필터일 뿐 | 재고 입출고와 무관 **[확인]** |

**결론:** 현재는 **현재고 스냅샷 CRUD + 클라이언트 측 위치 재배치**이며, 전표·이력 기반 WMS는 미구축이다. **[확인]**

---

## 8. RPC · Function · Trigger · View · RLS

### 8.1 Functions (원격 DB) — **[확인]**

모두 **카테고리 시드/해시태그 마이그레이션용**. 재고 이동·입출고와 무관. 프론트 `inventoryApi.ts`는 `supabase.rpc`를 **호출하지 않음**.

| 함수 | 용도 |
|------|------|
| `inventory_ensure_category(parent, name, sort)` | 카테고리 upsert(시드) |
| `inventory_append_category_if_missing(parent, name)` | 없을 때만 insert |
| `inventory_category_path(id)` / `inventory_category_path_joined(id, sep)` | 경로 문자열 |
| `inventory_walk_category_nodes(jsonb, parent)` | JSON 트리 삽입 |
| `inventory_apply_category_additions(jsonb)` | 대량 카테고리 추가 |
| `inventory_merge_category_hashtags_batch(jsonb)` | 해시태그 병합 |

### 8.2 Trigger / View — **[확인]**

- inventory 테이블 Trigger: **0**
- inventory 관련 View: **0**

### 8.3 RLS (public 테이블) — **[확인]** (원격 `pg_policies`)

| 테이블 | 정책 요약 |
|--------|-----------|
| `inventory_categories` | SELECT 전원 / ALL write `authenticated` (`write_authenticated`) |
| `inventory_locations` | SELECT 전원 / ALL write `authenticated` |
| `inventory_items` | SELECT 전원 / INSERT `created_by = auth.uid()` / UPDATE 전원 / DELETE 작성자 또는 admin |
| `inventory_stocks` | SELECT·INSERT·UPDATE 전원 / DELETE는 부모 item 작성자 또는 admin |
| `inventory_item_photos` | SELECT·INSERT·UPDATE 전원 / DELETE는 부모 item 작성자 또는 admin |

초기 마이그레이션은 categories/locations 쓰기를 admin만 허용했으나,  
`20261026015413_inventory_masters_write_authenticated.sql`에서 **authenticated 전원 쓰기**로 완화됨. **[확인]**

### 8.4 Storage RLS — **[확인]**

버킷 `inventory-item-photos`:

- SELECT: authenticated + 해당 버킷
- INSERT/UPDATE: 첫 폴더명 = `auth.uid()`
- DELETE: 본인 폴더 또는 admin

---

## 9. 관련 프론트엔드 파일 및 주요 함수

### 9.1 API

| 경로 | 역할 |
|------|------|
| `src/lib/inventoryApi.ts` | 인벤토리 전역 API·타입·헬퍼 |

**주요 함수**

- 조회: `fetchInventoryCategories`, `fetchInventoryLocations`, `fetchInventoryItems`, `fetchInventoryItemDetail`, `fetchInventoryStats`
- 품목: `createInventoryItem`, `updateInventoryItem`, `deleteInventoryItem`, `assignInventoryItemCategory`
- 카테고리: `createInventoryCategory`, `updateInventoryCategoryName/FormConfig/Image`, `deleteInventoryCategory`, `moveInventoryCategory`
- 위치: `createInventoryLocation`, `updateInventoryLocationName`, `deleteInventoryLocation`
- 상태/목록: `computeItemStatus`, `filterInventoryItems`, `expandInventoryItemsByStock`, `mergeInventoryStockListRows`

### 9.2 페이지·UI

| 경로 | 역할 |
|------|------|
| `src/pages/Materials/MaterialStatusPage.tsx` | 공구·자재현황 엔트리 (`/materials/status/:site`) |
| `.../inventory/InventoryItemSidePanel.tsx` | 등록·상세·수정·삭제·위치이동 저장 |
| `.../inventory/InventoryItemForm.tsx` | 입력 폼·위치 캐스케이드 |
| `.../inventory/InventoryLocationMovePopover.tsx` | 위치이동 UI + `buildSplitLocationStocks` |
| `.../inventory/InventoryListView.tsx` | 리스트/카드 |
| `.../inventory/InventoryCategoryView.tsx` | 카테고리별 |
| `.../inventory/InventoryLocationView.tsx` | 보관 위치별 |
| `.../inventory/InventoryStatusFilterBar.tsx` | 필터(고정 검색 포함) |
| `.../inventory/InventoryMasterManageSidePanel.tsx` | 카테고리·위치 마스터 |
| `.../inventory/InventoryCategoryFieldsSidePanel.tsx` | 카테고리 폼 설정 |
| `.../inventory/InventorySignedImage.tsx` | 서명 URL 이미지 |
| `.../inventory/InventoryStatsCards.tsx` | 통계 카드 (**현재 페이지에서 미연결**) |
| `.../inventory/CategoryAppearanceImageBox.tsx` | 카테고리 외형 사진 |
| `.../inventory/CategoryOrgMapViewport.tsx` | 카테고리 조직도 뷰포트 |
| `.../inventory/SidePanelBreadcrumb.tsx` | 사이드패널 경로 |

### 9.3 라우팅

- `src/App.tsx`: `/materials/status/:site`
- `src/utils/paths.ts`: `materialsStatusFactory`, `materialsStatusWorkteam`

### 9.4 구매(비연동 참고)

- `src/lib/materialPurchaseApi.ts`
- `src/pages/Materials/MaterialsPage.tsx`, `MaterialPurchasePage.tsx` 등

---

## 10. DB 구조를 확인할 수 있는 SQL 마이그레이션 파일

경로: `supabase/migrations/`

### 10.1 스키마·정책 (구조 파악 핵심)

| 파일 | 내용 |
|------|------|
| `20261026013818_inventory_status_phase1.sql` | **테이블 생성**, RLS 초기, Storage 버킷·정책, 시드 |
| `20261026015413_inventory_masters_write_authenticated.sql` | 카테고리/위치 쓰기 정책 완화 |
| `20261026042121_inventory_categories_hierarchy.sql` | `parent_id`, 부모별 이름 유니크 |
| `20261027010728_inventory_tool_categories_phase4_schema.sql` | `metadata`, `inventory_ensure_category` |
| `20261028235425_inventory_category_form_fields.sql` | metadata COMMENT (폼 필드) |
| `20261029014500_inventory_items_form_metadata.sql` | `inventory_items.metadata` |
| `20261203090000_inventory_site_scope.sql` | `site` 컬럼 추가 (초기 factory/ulsan) |
| `20261209020000_inventory_site_ulsan_to_workteam.sql` | site 값 `ulsan` → `workteam` |

### 10.2 데이터/시드 (구조보다 콘텐츠)

| 파일 | 내용 |
|------|------|
| `20261027010952_inventory_tool_categories_phase4_seed.sql` | 공구 카테고리 시드 |
| `20261027011433_inventory_tool_categories_under_gonggu.sql` | 공구 하위 정리 |
| `20261215100000_inventory_measuring_tools_digital_categories.sql` | 측정공구 디지털 카테고리 |
| `20261217100000_inventory_category_additions_insert_only.sql` | 카테고리 추가 함수·실행 |
| `20261217110000_inventory_category_hashtags_merge.sql` | 해시태그 병합 함수·실행 |

### 10.3 구매 도메인 (분리 확인용)

- `20260930090500_material_purchases.sql` 및 `material_purchase_*` 후속 마이그레이션들  
  → inventory FK 없음 **[확인]**

---

## 위치이동·이동전표 도입 시 참고 포인트 (분석만, 구현 아님)

아래는 설계 시 고려사항이며 **구현 제안이 아닌 현황 기반 메모**이다.

1. **현재 이동 = stocks 덮어쓰기**이므로, 전표·이력을 넣으려면 신규 테이블(헤더/라인) + (권장) 원자적 RPC가 필요해 보인다. **[추측: 설계 방향]** / 현황 자체는 **[확인]**
2. `(item_id, location_id[, slot_code])` UNIQUE 부재 → 전표 반영 시 병합 규칙을 DB에도 둘지 결정 필요. **[확인: 제약 부재]**
3. 운영 데이터가 아직 위치 미지정 100% → 위치 마스터 정리·기존 stock 위치 부여가 선행될 수 있음. **[데이터]**
4. `items.site` vs `locations.site` 정합성, 사이트 간 이동 전표 범위를 명시해야 함. **[확인: site는 item/location에만 존재]**
5. 구매 입고와 재고 연동은 별 프로젝트 수준(현 스키마 미연결). **[확인]**

---

## 부록 A. 관계 한눈에

```
[마스터]  categories ←── items ──→ locations
                      │              ↑
                      └── stocks ────┘
                      └── photos → Storage
```

## 부록 B. 확인 방법 (재검증용)

원격 스키마 재확인 예시:

```sql
-- 테이블·컬럼
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_name LIKE 'inventory%';

-- FK
SELECT conrelid::regclass, conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE contype = 'f' AND conrelid::regclass::text LIKE 'inventory%';

-- RLS
SELECT tablename, policyname, cmd FROM pg_policies
WHERE tablename LIKE 'inventory%';
```

로컬: `supabase/migrations/20261026013818_inventory_status_phase1.sql`부터 시계열로 읽기.

---

*본 문서는 분석 시점의 코드·DB 상태를 반영한다. 이후 마이그레이션/배포로 달라질 수 있다.*
