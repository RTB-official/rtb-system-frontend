# RTB 공구·자재 관리 2-1차 — 기본정보와 재고 쓰기 분리

작성 기준: 2026-12-17 KST · 로컬 구현 및 격리 시험 · **운영 미적용**

**결론:** 수정 화면을 연 뒤 다른 직원이 10개 중 3개를 옮겨도, 새 API로 비고만 저장하면 세 역할 모두 공장 7개·작업팀 3개가 남았다. 재고 행의 모든 열까지 동일했다. 수정 전 순서를 모사한 SQL에서는 작성자·관리자가 이동 결과를 지웠고, 일반 직원은 총량을 13개로 늘렸다. 이 결과는 새 코드와 후보 SQL을 함께 사용한 격리 시험 결과이며 운영 반영 결과가 아니다.

**출시 조건:** 현재 운영 DB에는 전표 스키마도 `revision`도 없다. 새 프론트만 배포하면 상세 조회와 쓰기가 실패한다. 반대로 DB만 바꾸면 구버전의 직접 UPDATE는 여전히 가능하다. 1.5차와 2-1차 SQL 검토, 구버전 쓰기 차단 대책, 스테이징 통합 시험을 마치기 전까지 배포를 보류한다. 부록 B는 2-1차 적용 대상에서 제외한다.

표기: **[확인]** 저장소·운영 SELECT로 확인한 사실, **[구현]** 이번 로컬 변경, **[시험]** 실행한 격리 검증, **[제안]** 후속 조치, **[미검증]** 검증 범위 밖의 사항이다.

## 1. 작업 개요 및 완료 범위

[확인] `inventory-system-analysis.md`, `inventory-phase1-report.md`, `inventory-phase1-5-report.md`, `supabase/migrations/20261217113942_inventory_transfers_phase1.sql`과 실제 폼·패널·API·기존 테이블 정의 및 정책을 대조했다. 1.5차의 전표 설계, 현재고 원장 `inventory_stocks`, 카테고리·커스터마이징 구조는 그대로 둔다.

[구현] 기본정보 전용 API, 변경된 재고 행만 처리하는 과도기 경로, 서버 버전 검사, 관계형 데이터의 원자적 등록·저장, 삭제 보호, 실제 API를 실행하는 격리 테스트를 작성했다. 일반 정보 저장 시점에 재고를 다시 읽어 맞추지 않는다. 목록과 상세를 다시 읽는 것은 커밋 **이후 화면 갱신**이다.

[범위 밖] 다중 선택·장바구니 UI, 전표 확정·반납·역전표 RPC, 전표 이력 쓰기, 구매 연동, 운영 배포·권한 변경은 하지 않았다. 별도 재고 테이블을 만들지 않았다.

## 2. 수정 전 문제의 원인

[확인] `detailToFormValues`는 수정 시작 시 품목과 모든 재고 행을 복제했다. 비고만 변경해도 `save`가 수량·위치·슬롯을 포함한 배열을 보냈다. `updateInventoryItem`은 먼저 품목을 바꾸고 서버의 재고 ID를 조회한 뒤, 폼에 없는 ID를 삭제하고 폼의 기존 행을 ID만으로 덮었다. 버전 조건과 변경 행 수 검사가 없었고 각 네트워크 요청이 독립 커밋됐다.

예를 들어 A가 X=10을 본 뒤 B가 X=7, Y=3으로 나누면, A의 폼에는 Y가 없다. 작성자·관리자는 Y를 삭제한 뒤 X를 10으로 돌린다. 일반 직원은 Y DELETE가 RLS에서 0행이지만 오류가 아니므로 X UPDATE가 그대로 실행돼 10+3이 된다. 확인창이나 저장 직전 재조회로는 이 잘못된 삭제 기준과 요청 사이의 경쟁을 해결할 수 없다.

## 3. 수정 전후 데이터 처리 흐름

- **이전 일반 저장:** 품목 UPDATE → 현재 재고 ID SELECT → 누락 DELETE → 기존 전체 UPDATE/신규 INSERT → 사진 처리. 앞 요청이 성공하고 뒤 요청이 실패할 수 있었다.
- **이후 일반 저장:** 편집 시작값과 허용 필드 비교 → `inventory_update_item_info` 한 번 → 품목 잠금·버전 확인 → 허용 정보 및 필요한 사진 행만 처리 → 커밋 → 재조회. 재고 SQL은 없다.
- **이후 재고만 수정:** 최초 상세에 있는 ID와 행 버전을 참조하여 `add/set/remove/move` 중 필요한 명령만 `inventory_edit_stocks`에 전달한다. 재고 전용 처리는 품목 행을 잠그지만 품목 정보를 UPDATE하지 않는다.
- **혼합 저장:** `inventory_edit_stocks`가 동일 거래 내에서 정보 함수를 호출하고 재고 명령을 검증한다. 재고 충돌·권한 부족·위치 오류가 나면 정보 및 사진 행도 롤백한다. 정보 전용 함수가 재고 처리를 호출하는 역방향 경로는 없다.
- **파일:** 업로드는 DB 요청 전, 삭제는 DB 커밋 후다. 물리 파일은 PostgreSQL 트랜잭션에 속하지 않는다.

## 4. 신규 생성 파일 전체 경로

1. `C:\project\rtb-system-frontend\supabase\phase2-1\inventory_item_writes.sql`
2. `C:\project\rtb-system-frontend\supabase\phase2-1\post_cutover_permissions.sql`
3. `C:\project\rtb-system-frontend\tests\inventory-phase2-1.test.cjs`
4. `C:\project\rtb-system-frontend\inventory-phase2-1-report.md`
5. `C:\project\rtb-system-frontend\inventory-phase2-1-changes.patch`

## 5. 수정 파일 전체 경로

1. `C:\project\rtb-system-frontend\src\lib\inventoryApi.ts`
2. `C:\project\rtb-system-frontend\src\pages\Materials\inventory\InventoryItemForm.tsx`
3. `C:\project\rtb-system-frontend\src\pages\Materials\inventory\InventoryItemSidePanel.tsx`
4. `C:\project\rtb-system-frontend\src\pages\Materials\inventory\InventoryLocationMovePopover.tsx`

## 6. 파일별 변경사항

- `inventoryApi.ts`: 상세 쿼리에 품목·재고 revision 추가. 허용 필드 패치, 행 단위 변경 명령, RPC 응답·오류 검사 및 파일 준비/정리를 분리했다. 기존 전체 동기화와 클라이언트 보상 DELETE를 제거했다.
- `InventoryItemForm.tsx`: 편집 시 카테고리 전환이 수량·단위를 바꾸지 않게 했다. 수량은 metadata보다 실제 재고를 따른다. 다중 행일 때 수량 입력 대상 위치를 표시하고 삭제 버튼으로 지정한 ID를 별도 기록한다. 같은 위치 재선택 시 슬롯을 초기화하지 않는다.
- `InventoryItemSidePanel.tsx`: 저장·개별 행 삭제·품목 삭제·간편 이동 분기 변경. 선택한 위치 재고를 수량 입력 대상으로 우선 배치하고 상세 수량은 실제 합계를 표시한다. 저장 뒤 재조회 실패와 쓰기 실패를 구분한다.
- `InventoryLocationMovePopover.tsx`: 화면에서 전체 재고 배열을 분할·병합하던 `buildSplitLocationStocks`를 제거했다. 기존 팝오버에서 출발 행 ID와 버전, 선택한 목적지·사이트, 빈 목적 슬롯, 이동량만 전달한다.
- `inventory_item_writes.sql`: 버전 열 2개, 비공개 트리거 함수 2개, 트리거 5개, 공개 스키마의 인증 사용자용 호출 함수 5개를 하나의 후보 트랜잭션으로 정의한다.
- `post_cutover_permissions.sql`: 전환 검증 전 실행을 거부하는 별도 권한 회수 초안이다. 현재 기능이 의존하는 권한을 당장 회수하지 않는다.
- `inventory-phase2-1.test.cjs`: 현행 마이그레이션을 읽어 메모리 PostgreSQL에 테스트 스키마·정책을 구성하고 TS 모듈의 실제 로직을 호출한다. 운영 클라이언트는 불러오지 않는다. 보고서·패치는 각각 검토용 설명과 재현 가능한 코드 차이다.

## 7. 주요 함수의 변경 전후 코드

아래는 핵심 부분 발췌다. 생략 부분·삭제된 구현 전체는 별첨 패치에 있다.

이전 `updateInventoryItem` — 새로 추가된 서버 행까지 삭제 대상으로 계산했다.

```ts
const keepIds = new Set(input.stocks.map((s) => s.id).filter(Boolean) as string[]);
const toDelete = (existingStocks ?? []).filter((s) => !keepIds.has(s.id)).map((s) => s.id);
if (toDelete.length > 0) {
    const { error: delError } = await supabase.from("inventory_stocks").delete().in("id", toDelete);
    if (delError) throw new Error(delError.message || "재고 삭제에 실패했습니다.");
}
// 이후 input.stocks를 순회해 ID만으로 수량·위치·슬롯을 갱신했다.
```

변경 후 `save` — 폼 전체를 네트워크로 전달하지 않는다.

```ts
const changes = buildInventoryStockChanges(detail, form.stocks, form.removedStockIds);
const patch = buildInventoryInfoPatch(detail, {
    name: form.name, spec, categoryId: form.categoryId || null,
    minQuantity: Number(form.minQuantity) || 0, note: form.note, formData,
});
if (form.removePhotoIds.length) patch.remove_photos = form.removePhotoIds;
const warning = await saveInventoryItemEdits(detail, patch, changes, form.newPhotos);
```

변경 후 API — 재고 명령이 없으면 재고 함수로 진입하지 않는다.

```ts
export function saveInventoryItemEdits(
    { id, revision }: InventoryItemDetail, patch: InfoPatch, changes: InventoryStockChange[], files: File[]
) {
    if (!changes.length) return updateInventoryItemInfo(id, revision, patch, files);
    const hasInfo = Object.keys(patch).length > 0 || files.length > 0;
    return editInventoryStocks(id, changes, hasInfo ? { revision, patch, files } : undefined);
}

export function updateInventoryItemInfo(id: string, revision: number, patch: InfoPatch, files?: File[]) {
    return writeItem({ rpc: "inventory_update_item_info", id, args: { p_revision: revision }, patch, files });
}
```

이전 분할 계산은 목적지 슬롯을 무시하고 같은 `locationId`의 첫 행을 선택했다. 새 팝오버의 명령은 다음과 같다. 계산은 현재 DB 행을 잠근 뒤 수행한다.

```ts
void onConfirm({
    op: "move", ...inventoryStockRef(sourceStock),
    site, location_id: locationId || null, slot_code: "", quantity: moveQty,
});
```

## 8. 기본정보 저장 API의 최종 구조

[구현] `updateInventoryItemInfo(id, revision, patch, files?)` → `inventory_update_item_info(p_item_id uuid, p_revision bigint, p_patch jsonb)` → `{id, removed?: string[]}`. TS 호출 결과는 정상이면 `null`, DB 반영 후 파일 삭제 예외면 경고 문자열, 저장 거부면 예외다.

- `name`, `spec`, `note`, `category_id`, `min_quantity` 및 `metadata`만 편집한다. 사진 추가·삭제는 `add_photos`/`remove_photos`로 같은 거래에서 처리한다. 그 밖의 최상위 키는 DB에서 거부한다.
- `metadata`는 `fieldValues`, `activeButtonIds`, `modelName`, `manufacturer`만 허용한다. 날짜는 기존 동적 입력 ID에 대한 문자열이다. 입력값은 바뀐 키만 기존 JSON 객체에 병합한다. 알 수 없는 최상위 키와 현재 카테고리에서 보이지 않는 입력값은 지우지 않는다. 선택 버튼 배열은 변경 시에만 교체한다. 빈 문자열을 지정한 입력값은 빈 문자열로 남는다.
- 상세 `spec`은 원본 규격 또는 카테고리 필드와 버튼으로 계산한 표시 문자열이다. 비고만 저장할 때 표시 규격을 DB에 일괄 복사하지 않는다. 미변경 버튼 배열은 저장 시 순서를 다시 쓰지 않는다. 서버는 동적 필드 ID의 실제 카테고리 소속까지 검증하지 않는다.
- `unit`, `site`는 등록에서만 받는다. 일반 수정에서 `created_by`, 생성·수정일시, 버전 직접 설정, `stocks`, 위치·수량, 임의 metadata 키를 받지 않는다. 작성자는 등록 시 `auth.uid()`이다. 단위 변환·품목 귀속지 변경은 잔량과 이력을 검토하는 별도 업무가 필요하다.
- 빈 패치도 존재·권한·버전을 확인하되 UPDATE하지 않는다. 응답 ID가 요청 ID와 다르거나 없으면 성공으로 처리하지 않는다.

## 9. 재고 변경 API와의 분리 방식

`buildInventoryStockChanges`는 편집 시작 때의 `detail.stocks`와 화면의 행을 비교하는 **로컬 함수**다. 최초 ID가 아닌 행을 업데이트하려 하거나, 원래 행이 삭제 표시 없이 폼에서 사라지면 예외다. 원래 재고가 없는 품목에 표시되는 빈 0개 입력란은 자동 INSERT하지 않는다. 이후 서버에서 생긴 행은 비교 대상조차 아니다.

`editInventoryStocks` → `inventory_edit_stocks(p_item_id, p_changes, p_revision?, p_patch?)`. 품목을 먼저 잠가 동일 API의 신규 위치 추가와 병합을 직렬화한다. `set/remove/move`는 반드시 같은 품목에 속하는 출발 ID와 예상 재고 revision으로 검사한다.

- `add`: 명시한 위치·슬롯에 새 행 생성. `set`: 명시적으로 변경된 행의 수량·위치·슬롯 수정. 수량 조정은 전체 수량을 바꿀 수 있는 별도 의도이며 이동과 다르다.
- `remove`: 명시적으로 삭제한 저장 완료 0개 행만 허용한다. 화면에서 0으로 바꾸고 바로 삭제하면 먼저 변경을 저장하도록 안내한다. 다른 사용자가 양수로 바꿨으면 버전 충돌이다.
- `move`: 출발 수량 이하의 양수만 허용한다. 전량·빈 목적지면 원 행 ID를 유지하여 위치만 변경한다. 부분 이동은 원 행 차감 후 새 행 생성 또는 현재 목적 수량에 가산한다. 기존 목적지로 전량을 합치면 일반 직원의 DELETE 권한이 없으므로 출발 0행을 남긴다. 이동 전후 합계는 동일하다. 목적 행은 오래된 목적 수량을 대입하지 않는다.
- 키는 품목+실제 위치(`NULL` 동등 비교)+슬롯이다. 기존에 같은 키가 여러 개면 단일 행 선택이 실패해 거래가 취소된다. 음수·비유한 수량, 같은 출발·도착 칸 이동, 중복 목적지 등록은 거부한다. 미지정은 품목의 `site`로만 표현 가능하며 다른 사이트는 실제 위치를 요구한다. 기존 팝오버는 슬롯 선택기가 아니므로 다른 위치의 빈 슬롯만 지정한다.
- 정보와 재고가 모두 바뀌었을 때만 정보 패치와 그 버전을 재고 거래에 포함한다. 재고만 바뀌면 품목의 최신 비고를 덮어쓰지 않는다. 전표가 없는 임시 경로로, 2-2차 전환 후에는 이 함수를 계속 열어 두지 않는다.

## 10. 기존 `updateInventoryItem` 호출부 전체 현황

[확인] 저장소의 기존 TS 호출은 모두 `InventoryItemSidePanel.tsx`의 세 곳이었다. 변경 후 기존 함수 정의와 호출은 0건이다.

1. `save`: 종전 기본정보+전체 `form.stocks` → `saveInventoryItemEdits`의 정보/명령 분기.
2. `handleDelete`: 종전 삭제할 행을 제외한 나머지 배열 → `remove` 한 건 또는 `deleteInventoryItem(id, revision)`.
3. `handleLocationMove`: 종전 재계산한 전체 배열 → `editInventoryStocks(id, [move])`.

별도 `assignInventoryItemCategory`는 현재 프로젝트 호출부가 없지만 직접 UPDATE 대신 revision 필수 정보 경로로 바꿨다. `MaterialStatusPage.tsx`는 목록 조회·패널·`onChanged`를 연결하고 `InventoryMasterManageSidePanel.tsx`의 `handleDelete`는 기존 `deleteInventoryLocation`을 호출한다. 둘 다 수정 없이 새 하위 API를 사용한다. 위치 등록·이름/부모 변경은 기존 API를 유지한다. 외부 클라이언트나 수동 SQL의 부재까지 확인한 것은 아니다.

## 11. 기본정보 저장 시 실제 DB 요청 목록

[시험] 비고만 바꾼 각 역할의 `supabase.rpc` 호출을 기록하고 **정확히 한 건**인지, 다음과 같은 인자만 있는지 검사했다. 아래 값은 형식 예시다.

```json
{"p_item_id":"<품목 UUID>","p_revision":1,"p_patch":{"note":"비고 변경"}}
```

1. `inventory_update_item_info`: `auth.uid()` 검사 → `inventory_items` 1행 `SELECT ... FOR UPDATE` → revision 비교 → 변경 시 `UPDATE ... WHERE id=... AND revision=...` → 트리거가 revision·수정시간 갱신 → ID 반환. 존재 여부를 추가 확인하는 쿼리는 잠금 대상이 없을 때만 실행된다.
2. 사진 작업이 있으면 선택된 해당 품목의 사진 행 DELETE/INSERT가 이 거래에 추가된다. 파일이 있으면 별도 인증 사용자 확인과 파일 업로드가 선행된다. 비고만 수정하는 함수에는 재고 SELECT/INSERT/UPDATE/DELETE가 모두 없다.
3. [코드 확인] 성공한 패널은 `onChanged`로 부모 목록을 갱신하고 `fetchInventoryItemDetail`로 품목·카테고리·재고·사진 조인을 다시 읽는다. 필요시 카테고리를 추가 조회하고 URL을 발급한다. 화면 후속 요청까지 한 건이라는 의미가 아니다. [미검증] HTTP 트래픽을 실제 PostgREST에서 캡처한 결과는 아니다.

## 12. 동시 편집 충돌 방지 방식

[확인] 운영 주요 4개 테이블의 사용자 트리거는 0개였다. 기존 일부 경로는 브라우저 시계로 `updated_at`을 지정하며 DB에서 모든 수정마다 갱신한다는 보장이 없다.

[구현] `inventory_items.revision`, `inventory_stocks.revision`은 각각 `bigint NOT NULL DEFAULT 0`이다. 기존 행은 0부터 시작하며 BEFORE UPDATE 트리거가 지정된 값과 무관하게 `OLD.revision + 1`, `clock_timestamp()`를 사용한다. 새 등록은 최초 정보 패치까지 마쳐 품목이 보통 1, 초기 재고는 0이다. 상세 응답에 버전이 없거나 안전한 정수가 아니면 무버전 수정을 허용하지 않는다.

품목과 개별 재고의 버전은 독립적이다. 다른 직원이 재고만 이동한 경우 품목 버전은 같으므로 비고 저장이 가능하다. 같은 정보를 편집한 두 사람 중 나중 요청은 잠금 이후 최신 버전을 보고 거부된다. 사진만 수정해도 새 API에서는 품목 버전이 증가한다.

- `42501`: GRANT 부족, UPDATE 잠금·DELETE에서 SELECT 가능한 행이 RLS로 제외되는 경우 등 권한 오류.
- `P0002`: 이미 삭제된 품목 또는 위치. 기존 인증 사용자 SELECT 허용 정책을 전제로 한다. 향후 SELECT 범위 축소 시 비공개 행과 부재를 구분할지 재검토한다.
- `IV001`: 오래된 품목 버전 또는 바뀐 사진. `IV002`: 재고 행 누락·버전 불일치·목적지 상태 변화. 클라이언트는 상태를 구분해 다시 열도록 안내하며 자동 덮어쓰기 재시도는 하지 않는다.
- `23514`: 잔량·미반납 보호, `22023`: 잘못된 입력. DML의 `FOUND`/영향 행 수와 반환 ID를 검사한다. 명시적인 무변경 요청은 존재와 버전이 일치할 때만 허용한다.

## 13. 신규 등록 및 초기 재고 처리 방식

이전에는 품목 INSERT → 재고 INSERT → 사진 업로드·행 INSERT 순이었고 실패하면 품목을 다시 DELETE했다. 네트워크 실패·보상 삭제 실패·FK CASCADE 위험이 있었다.

새 `createInventoryItem`은 클라이언트 UUID를 정하고 사진을 먼저 준비한다. `inventory_create_item`이 인증 사용자로 품목을 생성하고 같은 거래에서 허용 정보·사진 및 `add` 전용 초기 재고를 반영한다. 단일 재고 입력과 다중 `stocks` 초기 입력은 등록에서만 받는다. 실패 시 DB는 전부 롤백하며 기존 품목에 대한 보상 삭제는 없다. 연속 등록 모드의 기존 UI 흐름을 유지했다. 실제 전송 결과가 불명확할 때 자동 재등록하는 멱등 기능은 없다.

## 14. 삭제 및 사진 처리 관련 변경사항

- 품목 FK의 `inventory_stocks.item_id`와 `inventory_item_photos.item_id`는 기존 `ON DELETE CASCADE`를 유지한다. 품목 삭제 전에 재고를 잠그고 0이 아닌 수량이나 열린 반출이 있으면 거부한다. 특정 재고 직접 DELETE도 0이 아니면 트리거가 거부한다.
- `inventory_locations.parent_id` 및 `inventory_stocks.location_id`의 기존 `SET NULL`을 유지한다. 기존 하위 삭제와 상위 삭제 두 요청을 재귀 CTE 하나의 거래로 통합했다. 상위만 직접 삭제하려 해도 트리거가 하위까지 확인한다. 양수 행이나 보호 대상이 있으면 전체 실패한다. **0행은 위치 삭제 시 미지정으로 남을 수 있다.** 빈 행·중복 키 정리는 사전 검토 대상이다.
- 전표를 읽을 수 없는 일반 사용자를 위해 삭제 보호 트리거만 `SECURITY DEFINER`, 빈 `search_path`, 스키마 한정 참조, 실행권 회수 및 테이블 확인을 사용한다. 1.5차의 확정 전표 중 역전표 자체와 역전표가 연결된 원전표를 제외하고 `dispatch/move` 수량에서 같은 `original_line_id`에 대한 유효 `return` 합을 뺀다. 양수면 품목과 유효 경로의 위치·팀 루트를 보수적으로 보호한다. 단순 inbound를 반납으로 간주하지 않는다. 현재 재고가 0이라도 미반납이 있으면 막는다.
- 삭제 성공 전 원본 파일을 제거하지 않는다. DB가 삭제한 경로만 커밋 후 정리한다. 중간 업로드 실패 또는 확정적인 DB 거절이면 새로 올린 파일만 정리한다. 연결 오류 등 결과 불명 시 이미 커밋된 사진을 지우지 않기 위해 보존한다. 정리 중 예외 시 DB 성공과 파일 정리 실패를 구분한다. 업로드 실패 후 정리 실패는 콘솔 경고를 남긴다.
- `fileStorage.ts`는 환경에 따라 Supabase Storage 또는 R2를 사용할 수 있다. 원본 Storage 정책상 업로드 경로 첫 부분은 사용자 UUID다. 사진 행 삭제 권한(품목 작성자/관리자)과 파일 삭제 권한(업로더/관리자)이 같지 않을 수 있다. 실제 파일 삭제 여부 확인과 고아 파일 정리 작업은 별도 과제다.

## 15. 기존 RLS 및 권한 검토 결과

[운영 확인] PostgreSQL 17.6. 관련 4개 테이블에 RLS 정책 14개(품목 4, 재고 4, 사진 4, 위치 2). 대상은 `authenticated`이다.

- `inventory_items_select`, `inventory_items_update`: 참. `inventory_items_insert`: `created_by=auth.uid()`. `inventory_items_delete`: 작성자 또는 `profiles.role='admin'`인 본인.
- `inventory_stocks_select/insert/update`: 참. `inventory_stocks_delete`: 부모 품목 작성자 또는 관리자. `inventory_item_photos`도 같은 구조다. 따라서 다른 직원의 재고 수정이 가능한 반면 DELETE는 0행이 될 수 있다.
- `inventory_locations_select`와 `inventory_locations_write_authenticated`(ALL)는 참이다. 위치 구조 변경 권한 자체를 이번에 축소하지 않았다.
- 인증 사용자에게 재고 `SELECT, INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES`가 부여되어 있다. RLS는 TRUNCATE를 막는 장치가 아니다. 기존 테이블 정책과 GRANT는 부록 A에서 손대지 않는다.
- 신규 공개 함수 다섯 개는 `SECURITY INVOKER`이며 `PUBLIC`, `anon`, `service_role`에 대한 해당 함수 실행권을 회수하고 `authenticated`에만 명시적으로 부여한다. 기존 테이블 권한을 우회하지 않는다. 내부 삭제 검사 함수 소유자는 전체 관련 행과 비공개 전표에 접근할 수 있어야 한다. 전표 자체에 일반 사용자 직접 권한을 추가하지 않는다.

## 16. 향후 RPC 전환 시 변경할 권한 목록

[제안] 부록 B는 **모든 쓰기 대체 후** 검토할 초안이다. 인증 사용자·익명·공개 역할의 재고 INSERT/UPDATE/DELETE와 TRUNCATE/TRIGGER/REFERENCES를 회수하고 재고 SELECT는 유지한다. 관련 품목·위치·사진의 미사용 세 권한도 함께 검토한다. 임시 `inventory_edit_stocks`의 실행권을 닫는다. 컬럼별·상속 권한까지 확인한다.

지금 실행하면 기존 등록도 재고 명령 함수를 호출하므로 중단된다. `rtb.inventory_cutover_verified` 확인과 확정 함수 존재 검사는 오실행 방지용일 뿐, 전환 완료를 증명하지 않는다. 신규 등록·조정·삭제·이동을 모두 대체하고 역할별 검증 뒤에만 승인한다. `inventory_stocks_insert/update/delete`의 포괄적 정책도 신뢰 역할과 API 전환이 끝난 뒤 축소 또는 폐기한다. 품목의 `unit/site/created_by` 등 보호 열과 사진 직접 쓰기 역시 별도 최소권한 설계가 필요하다. 일반 사용자의 직접 품목 UPDATE까지 철회할 경우 정보 함수도 현재 INVOKER 그대로는 동작하지 않는다.

## 17. 기존 UI와 기능에 대한 영향

[구현] 상세·등록 패널, 연속 등록, 사진, 카테고리 선택, 입력값, 버튼 그룹, 날짜, 간편 이동을 유지한다. 검색·필터·해시태그·카드·목록·카테고리 관리 코드는 바꾸지 않았다. 기본정보 저장에서는 품목 단위가 카테고리에 맞춰 자동 변경되지 않는다. 수량 편집은 기존 단일 입력란으로 첫 재고 행을 대상으로 하되, 특정 행으로 들어오면 그 행을 먼저 배치하고 다중 행에서 대상 위치를 표시한다. 상세의 합계는 모든 위치의 재고 합이다.

잔량이 있는 품목·위치·개별 행 삭제는 이전과 달리 거부된다. 필요한 경우 별도 이동 또는 명시적 수량 조정 후 빈 행을 삭제한다. 소속이 표현되지 않는 타 사이트 미지정 재고는 실제 위치를 선택해야 한다. 전량 병합 시 남는 0행은 목록 노출·위치 건수에 영향을 줄 수 있다. [미검증] 브라우저에서 모든 화면이 동일하게 동작함을 확인했다는 의미는 아니다.

## 18. 신규 SQL 필요 여부 및 의존관계

[구현] 클라이언트만으로 다중 행 쓰기의 원자성, 일관된 버전 증가, FK 동작 전 보호를 보장할 수 없으므로 별도 SQL이 필요하다. 자동 적용 폴더가 아닌 `supabase/phase2-1/`에 두었다. 기존 마이그레이션을 편집하지 않았다.

필수 선행 조건은 기존 `auth.uid()`, `profiles`, 인벤토리 테이블·사이트·metadata·RLS와 1.5차 `inventory_transfer_internal`, `inventory_transfers`, `inventory_transfer_items`다. 후자가 없을 때 미반납 검사를 조용히 건너뛰지 않는다. 부록 A는 `BEGIN/COMMIT` 포함, 반복 적용용이 아니다. 기존 PK·FK·전표·카테고리 데이터는 유지한다. 기존 재고 전체의 UNIQUE/CHECK 강제는 이번 범위에서 제외했다. 부록 B는 별도 시점의 템플릿이다.

## 19. 10개 → 13개 오류의 수정 전후 테스트 결과

[시험] 첫 단계는 **수정 전 SQL 순서 모사**다. 2-1차 SQL 적용 전 격리 DB에서 역할마다 별도의 품목을 만들었다. X=10 → X=7, Y=3 → 구형 DELETE와 X=10 UPDATE만 재현했다. 구버전 브라우저나 TS 함수를 실행한 것은 아니다.

두 번째는 **수정된 실제 TypeScript API + 격리 PostgreSQL**이다. 등록 → A 상세 조회와 초기값 보관 → B가 실제 `editInventoryStocks`로 3개 이동 → A가 옛 상세로 `buildInventoryInfoPatch`, `buildInventoryStockChanges`, `saveInventoryItemEdits` 호출 → 정보 RPC 확인 → 재고 원본 비교 → 상세 재조회로 비고 확인. 2-2차 전표 RPC를 대신 구현하지 않았다.

이동 직후와 비고 저장 직후의 `SELECT * FROM inventory_stocks WHERE item_id=... ORDER BY id` 결과를 깊은 동등 비교했다. ID, 품목 ID, 위치, 슬롯, 수량, 행 개수, 생성·수정 시각, revision이 모두 같았다. 재고 쓰기 권한을 제거한 시험에서도 정보 저장이 성공했다.

## 20. 작성자·일반 직원·관리자별 테스트 결과

- **품목 작성자:** 이전 공장 10, 팀 행 삭제, 총 10(이동 소실) → 이후 공장 7, 팀 3, 총 10. 통과.
- **일반 직원:** 이전 공장 10, 팀 3, 총 13(3개 증가) → 이후 공장 7, 팀 3, 총 10. 통과.
- **관리자:** 이전 공장 10, 팀 행 삭제, 총 10(이동 소실) → 이후 공장 7, 팀 3, 총 10. 통과.

`SET ROLE authenticated`(비수퍼유저·RLS 우회 없음), 모의 `auth.uid()`와 합성 `profiles`로 구분했다. A와 B는 다른 UUID다. 실제 고객 데이터나 운영 로그인은 사용하지 않았다.

## 21. 실제 실행한 테스트 명령어 및 결과

프로젝트 루트, Windows PowerShell, Node.js 26.13.1. 기존 프로젝트 의존성 파일을 수정하지 않고 실행했다.

```powershell
npm exec --yes --package=@electric-sql/pglite@0.3.14 -- node --test tests/inventory-phase2-1.test.cjs
```

[시험] PostgreSQL 17.5(PGlite 메모리), **13개 통과, 실패 0, 건너뜀 0**. 기존 인벤토리 초기 SQL은 Storage 버킷 부분 전까지 적용하고 마스터 쓰기, 계층, 도구 카테고리, metadata, site, workteam, 1.5차 전표 SQL 순으로 구성했다. 정책 비교용 구형 사례를 먼저 실행하고 부록 A를 적용했다.

1. 구형 SQL 3역할 오류 재현.
2~4. 작성자·일반 직원·관리자별 7/3 및 호출 인자·재고 전체 동일성.
5. 등록·상세, 위치 미지정, 품명/규격/비고/최소 재고/카테고리 각각 변경, metadata만 변경, 숨은 값·날짜·버튼·모델·제조사 보존, 금지 키 거절.
6. 기존 행 초기 버전과 구형 직접 UPDATE 이후 오래된 정보 거절.
7. 같은 위치 두 슬롯, 단일 행만 명령 생성, 전량 이동·목적지 병합, 과거 재고로 혼합 저장 시 정보까지 롤백.
8. 10개 전량 이동 후 비고 저장, 같은 정보 버전 두 번째 저장 거절, 양수 품목/재고 행 삭제 실패, 삭제 후 오래된 화면 저장 거부.
9. 일반 직원 삭제 RLS 0행, 재고 쓰기 GRANT 임시 회수 시 명시적 재고 실패·정보 저장 성공. 권한 조작은 메모리 DB에서만 했다.
10. 사진만 수정, 중간 업로드 실패, 충돌 시 새 파일만 정리, 사진 삭제 권한 부족, DB 반영 후 파일 정리 경고, 등록 도중 잘못된 수량·사진 실패 시 새 품목 없음.
11. 재고가 있는 하위 위치와 부모 삭제 차단, 정보+명시적 수량/추가 동시 저장, 폼에서 조용히 누락된 행 거절, 빈 행만 지정 삭제, 빈 하위 트리 삭제.
12. SQL로 열린 반출 전표를 만든 후 0개 품목 및 관련 팀 삭제 API 거절.
13. 전환 전 부록 B 실행 거부 및 롤백. 허용 조건에서 실제 권한 회수까지 검증한 것은 아니다.

`esbuild`로 현재 `inventoryApi.ts`를 번들하여 실제 함수를 실행했다. Supabase 요청 전송부는 인자 이름으로 DB 함수를 호출하는 로컬 어댑터이며 상세 조인은 동일 형태의 SQL로 대체했다. 인증·파일 서비스·압축은 모의 구현이다. RLS·행 잠금 구문·트리거·제약·원자적 실패는 실제 메모리 PostgreSQL에서 실행했다.

## 22. 타입 검사 및 빌드 결과

```powershell
npm exec --yes --package=typescript@5.9.3 -- tsc -p tsconfig.json --noEmit --pretty false
npm run build
git diff --check -- src/lib/inventoryApi.ts src/pages/Materials/inventory/InventoryItemForm.tsx src/pages/Materials/inventory/InventoryItemSidePanel.tsx src/pages/Materials/inventory/InventoryLocationMovePopover.tsx
```

- 전체 TypeScript 검사는 **실패**했다. 동일 명령에서 수정 전 `error TS` 87건 → 최종 86건. 편집 폼의 새 재고 기본 행에 누락됐던 `site` 타입 오류 1건은 해결됐다. 변경 파일에는 기존 `inventoryApi.ts`의 폼 필드 파서 타입 2건과 목록 metadata 폴백 추론 오류 1건이 남았다. 새 저장·삭제·이동 경로의 타입 오류는 확인되지 않았다. 무관한 타입 오류는 고치지 않았다.
- `npm run build` 성공(최종 Vite 11.69초, 종료 0). CSS 선택자와 번들 크기 경고가 있다. 빌드 성공은 타입 검사 통과를 의미하지 않는다.
- 변경 파일 IDE 진단 오류 없음. 대상 소스 `git diff --check` 통과. Windows의 LF/CRLF 변환 예고는 공백 오류와 별개다.

## 23. 미검증 항목과 사유

- 운영 DB 쓰기·배포, 실서비스 로그인, PostgREST 스키마 캐시·함수 오버로드 해석, Storage/R2와 브라우저·모바일 E2E는 실행하지 않았다. 운영 쓰기 금지와 격리 환경 범위 때문이다.
- PGlite는 실제 다중 세션 부하 환경이 아니다. 두 사용자가 동일한 이전 상태를 두고 순차 커밋한 충돌 시나리오를 확인했으며 물리적으로 겹친 트랜잭션의 대기·교착·동시 삭제까지 증명하지 않는다.
- 2-2차의 전표 처리, 다중 라인 총량 보존·중복 요청·부분 반납/역전표의 모든 조합, 컷오버 후 권한 템플릿 성공 경로, 실제 운영 크기의 삭제 검사 비용은 미검증이다.
- 초기 DB 전체 복제 대신 필요한 스키마·정책과 합성 데이터만 사용했다. 화면에서 검색·카드·필터·카메라·카테고리 관리 동작의 시각적 회귀 여부는 별도 확인해야 한다.

## 24. 남아 있는 위험 요소

1. **구버전 우회:** 양수 DELETE 보호만으로 구버전의 개별 UPDATE가 사라지지 않는다. 일반 직원의 RLS 0행 후 UPDATE나 새 재고가 없는 전량 이동의 덮어쓰기도 가능하다. 신규 API 사용 경로에서 해결됐다는 것과 모든 클라이언트에서 차단됐다는 것은 다르다.
2. **직접 권한:** 전환 전에는 인증 사용자에게 직접 재고 및 품목·사진 쓰기가 남는다. 구형 사진 직접 변경은 품목 revision을 올리지 않는다. 신규 추가는 품목 잠금에 협력하는 함수끼리만 직렬화된다. 과거 중복, 직접 INSERT와의 경쟁, 슬롯 공백 규칙을 정리하고 DB 제약을 후속 적용해야 한다.
3. **조회 범위:** `queryInventoryItemRows`의 `inventory_items.site` 필터와 패널의 `next.site` 검사는 기존 동작이다. 실제 위치의 사이트가 다른 재고가 상대 사이트 목록에서 빠질 수 있다. 이 문제를 품목 site 덮어쓰기로 해결하면 안 된다. 품목 소속과 재고 위치 필터를 구분해야 한다.
4. **보호 범위:** 삭제 검사는 열린 원반출의 유효 경로를 보수적으로 보호한다. 위치 부모 변경, 조직 재편, 미반납 중 재고 조정, 전표 작성과 삭제가 동시에 진행되는 경쟁은 별도 통제해야 한다. 제로 재고가 남아 있는 위치 삭제 시 SET NULL 결과와 기존 미지정 행의 중복 가능성을 점검한다.
5. **파일·통신:** 네트워크 단절, 스토리지의 무응답 삭제, 브라우저 종료 시 고아 파일이 남을 수 있다. 반영 여부가 불명확하면 먼저 재조회하고 자동 반복 등록하지 않는다. `crypto.randomUUID()`를 쓸 수 있는 보안 컨텍스트가 필요하다.

## 25. 2-2차 개발 시 반드시 알아야 하는 사항

[제안] 1.5차 전표와 `inventory_stocks`를 같은 거래에서 처리한다. `dispatch`, `inbound`, `team_transfer`, `team_relocation`, `relocation` 다섯 유형, 팀 루트·실제 위치·슬롯 구분, 동일 칸 차단, 미지정 공장과 전체 공장 조회 범위를 구분한다. 설계된 전표번호는 한국 날짜와 전역 시퀀스를 사용하며 날짜 변경 시 초기화하지 않고 결번을 허용한다.

인증·업무 권한과 `request_id`/정규화 해시 확인 → 품목·위치·재고를 합의된 순서로 잠금 → 같은 출발 행의 중복 요청량 합산, 버전·가용량·실제 위치·슬롯 검증 → 전표와 당시 품명·규격·단위·metadata·설정·위치 경로 스냅샷 기록 → 출발 차감/목적 증가 → 품목별 회사 총량과 전표 완결성 확인 → 전체 커밋 또는 롤백. 출발행 위치를 먼저 바꾸면 1.5차 상세 트리거가 원천 검증에 실패할 수 있다. 지연 검사까지 실제 COMMIT을 확인한다.

최초 반출 상세별 미반납량 및 팀·칸별 보유량을 따로 검증한다. 팀 내부 이동은 같은 루트와 `original_line_id`를 유지하고 팀 합계를 바꾸지 않는다. 팀 간 이동도 원천을 보존한다. 부분 반납은 유효 반납 누계로 제한하고 취소는 원전표·원상세에 대응하는 역전표로 한다. 원전표가 이미 후속 이동·반납에 사용된 경우의 취소 순서를 고정한다.

`InventoryLocationMovePopover` 및 `handleLocationMove`를 전표 경로로 바꾸고, `inventory_edit_stocks`의 `set` 위치 변경도 우회로로 남기지 않는다. 초기 등록·수량 조정·제로 행 정리·위치 관리에 별도 권한과 사유·감사를 제공한다. 서버가 품목 정보를 건드리지 않고 재고 UPDATE만 하면 현재 버전 트리거와 독립적으로 동작한다.

## 26. 권장 RPC 입력값과 반환값

[제안, 미구현] 모든 요청은 클라이언트 발급 `request_id uuid`, 선택 `memo text`를 받는다. 작성자·생성시각·스냅샷·전표번호는 서버가 만든다.

- `confirm_inventory_transfer`: `transfer_type`, `from_scope`, `to_scope`, 대표 위치·사이트 및 `lines[]`. 각 행은 `item_id`, `from_stock_id`, `expected_stock_revision`, `to_location_id`, `to_slot_code`, `quantity`, 필요 시 `original_line_id`. 출발 실제 위치·슬롯은 잠근 재고에서 확정한다.
- `return_inventory_transfer`: 최초 반출별 `original_line_id`, 현재 보유 `from_stock_id`와 버전, 반납 수량, 공장 도착 위치·슬롯 배열. 동일 원천을 여러 번 반납할 수 있으나 잔여량을 초과할 수 없다.
- `reverse_inventory_transfer`: 원전표 `transfer_id`, 사유, 요청 ID와 필요한 현재 재고 예상 버전. 역방향 라인은 서버가 원상세로부터 계산한다.
- 공통 응답: `transfer_id`, `transfer_no`, `request_id`, `status`, `confirmed_at`, `replayed`, `lines[]`, `affected_stocks[]`(ID·위치·슬롯·수량·새 revision), 필요 시 원천별 `outstanding_quantity`. 같은 키·같은 요청은 기존 결과를 반환하고 다른 내용은 충돌 처리한다.
- 권한 부족·항목 삭제·재고 충돌·잔량 부족·무효 이동·반납 초과·중복 취소를 구분한다. 교착/직렬화 실패만 같은 요청 ID로 제한 재시도한다. 부분 성공 응답은 허용하지 않는다. 권한이 필요한 함수는 최소 권한 전용 소유자와 고정 `search_path`, 명시적 EXECUTE 및 역할별 테스트를 전제로 한다.

## 27. 배포 순서 및 롤백 방법

[제안, 실행하지 않음]

1. 운영 백업·복구 지점, 현행 정책/GRANT, 미지정·중복·음수·비유한 재고, 미반납, 파일 경로, 후보 객체명과 SQL 해시를 확인한다. 1.5차에서 확인된 이력 차이 때문에 전체 로컬 마이그레이션을 일괄 적용하거나 기존 이력을 임의 보정하지 않는다.
2. 별도 스테이징에 실제 기존 스키마·정책과 승인된 1.5차 SQL을 먼저 준비한다. 신규 승인분만 이력에 기록할 독립 배포 단위를 사용한다. 다음 순서로 부록 A를 적용하고 비공개 트리거 소유자의 실제 권한과 함수 노출·스키마 캐시를 확인한다. 부록 B는 제외한다.
3. 실제 Supabase HTTP·Storage, 구버전 차단, 장시간 열린 탭, 모바일·여러 세션, 삭제·등록·동시 수정 회귀를 통과시킨다. 구버전 직접 쓰기와 신규 INVOKER를 같은 GRANT만으로 구분할 수 없으므로 강제 새로고침만 믿지 않는다. 검증된 쓰기 게이트 또는 직접 DML을 대체하는 완전한 전환 전에는 전표 기능을 열지 않는다.
4. 별도 운영 승인이 있을 때 유지보수 시간에 쓰기를 멈추고 선행 SQL → 부록 A → 새 앱 순으로 적용한다. 오래된 앱·캐시의 접근을 통제한 뒤 새 버전만 쓰기를 재개한다. 독립적인 구버전 차단이 안 되면 2-2차의 권한 전환까지 운영 반영을 미룬다.
5. 2-2차 이후 새 등록·조정·전표 RPC가 직접 DML 없이 동작할 때만 부록 B와 RLS 축소안을 재검토한다. 실제 권한 목록과 기본 권한, 역할 상속, 호출권과 음성 시험을 확인하고 별도 승인한다.

**롤백:** 부록 A 적용 도중 실패하면 해당 트랜잭션을 롤백한다. 커밋 이후에는 먼저 쓰기를 멈춘다. 앱 장애라면 기존 전체 동기화 빌드로 쓰기를 재개하지 말고 읽기 전용 또는 검증된 호환 빌드로 전환한다. 새 버전 열·삭제 보호는 우선 유지한다. 필요한 경우에만 사용 중인 호출을 끊고 신규 공개 함수 → 보호·버전 트리거 → 신규 비공개 함수 순으로 제거하는 역마이그레이션을 스테이징에서 검증한다. 버전 열 제거는 충돌 이력을 잃으므로 마지막 수단이다. 전표·품목·재고 행을 일괄 삭제하거나 1.5차 스키마까지 연쇄 삭제하지 않는다. 이미 커밋된 재고 조정과 물리 파일 삭제는 DDL 롤백으로 되돌아오지 않는다. 백업·파일 복구와 대사가 별도로 필요하다.

## 28. 운영 DB 미변경 여부

[운영 확인] 2026-12-17 12:58 KST 착수 조회와 13:05:52 KST 재조회에서 품목 109개, 재고 109행, 위치 미지정 109행, 총량 235가 같았다. 재조회 시 `revision` 열 0개, 신규 공개 함수 0개, 대상 네 테이블의 사용자 트리거 0개, `inventory_transfers` 부재와 기존 재고 권한 7종을 확인했다.

운영 접속은 SELECT로만 수행했다. 운영 DDL/DML·정책 변경·마이그레이션 적용·`db push`·`repair`·서비스 배포·Git 커밋/푸시는 하지 않았다. 이 확인은 이번 작업의 수행 내역과 주요 지표 비교이며 다른 접속자의 모든 행 변경이 전혀 없었다는 전체 감사 증명은 아니다.

## 29. Git 변경 파일 목록 및 diff 통계

[확인] 수정한 추적 파일 4개는 작업 시작 시 모두 깨끗했다. 신규 SQL 2개와 자동화 테스트 1개를 포함한 **7개 파일만** `inventory-phase2-1-changes.patch`에 넣었다. 보고서와 패치 자체, 1.5차 SQL, 기존 분석 자료, 환경 설정·인증값·운영 데이터는 포함하지 않았다. 따라서 새 체크아웃에서 테스트하려면 별도로 1.5차 선행 SQL 파일이 있어야 한다.

작업 전부터 변경된 `package.json`, `package-lock.json`, `Header.tsx`, `MaterialStatusPage.tsx`, `InventoryCategoryView.tsx`, `InventoryLocationView.tsx`와 미추적 `InventoryStatusFilterBar.tsx`, 기존 JSON·보고서·SQL은 유지했다. 추적 소스는 경로 한정 `git diff HEAD`, 신규 파일은 각각 `git diff --no-index`로 생성했다. 경로 허용 목록과 민감정보 패턴을 검사했고 `git apply --reverse --check inventory-phase2-1-changes.patch`로 현재 작업 트리와 일치하는지 확인했다. 실제 역적용하지 않았다.

아래는 `git apply --numstat`과 `git apply --stat` 기준이다. 열은 추가 행, 삭제 행, 파일 경로 순이다. 부록은 로컬 SQL 파일 원문을 순서대로 삽입한 뒤 각 코드블록과 원본을 비교했다.

<!-- generated -->
```text
205	244	src/lib/inventoryApi.ts
25	9	src/pages/Materials/inventory/InventoryItemForm.tsx
55	77	src/pages/Materials/inventory/InventoryItemSidePanel.tsx
8	99	src/pages/Materials/inventory/InventoryLocationMovePopover.tsx
340	0	supabase/phase2-1/inventory_item_writes.sql
28	0	supabase/phase2-1/post_cutover_permissions.sql
346	0	tests/inventory-phase2-1.test.cjs
7 files changed, 1007 insertions(+), 429 deletions(-)
```

패치 SHA-256: `b5e89344a93fcda548a7d09d11a7967543578efeb5a77849ef5c94cfbba77a52`

## 부록 A — `supabase/phase2-1/inventory_item_writes.sql` (운영 미적용)

SHA-256: `b8109cd78e059f071724ac97a5fbd6492ee66e71bd8ae89f9715000d6ebdb843`

```sql
-- 2-1 review only. Requires the 1.5 transfer schema. No transfer slips are issued here.
BEGIN;

ALTER TABLE public.inventory_items ADD COLUMN revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.inventory_stocks ADD COLUMN revision bigint NOT NULL DEFAULT 0;

CREATE FUNCTION inventory_transfer_internal.advance_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_item_revision BEFORE UPDATE ON public.inventory_items
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.advance_revision();
CREATE TRIGGER inventory_stock_revision BEFORE UPDATE ON public.inventory_stocks
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.advance_revision();

-- The ledger is not readable by API roles. Check outstanding dispatches as its owner.
-- Conservatively retain every location touched by an open origin, including team roots.
CREATE FUNCTION inventory_transfer_internal.guard_inventory_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    item uuid;
    locations uuid[];
BEGIN
    IF TG_RELID = 'public.inventory_items'::regclass THEN
        item := OLD.id;
    ELSIF TG_RELID = 'public.inventory_locations'::regclass THEN
        WITH RECURSIVE subtree(id) AS (
            SELECT OLD.id UNION
            SELECT l.id FROM public.inventory_locations l JOIN subtree t ON l.parent_id = t.id
        ) SELECT array_agg(id) INTO locations FROM subtree;
    ELSIF TG_RELID = 'public.inventory_stocks'::regclass THEN
        IF OLD.quantity <> 0 THEN
            RAISE EXCEPTION '수량이 남은 재고는 삭제할 수 없습니다.' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    ELSE
        RAISE EXCEPTION 'invalid delete context' USING ERRCODE = '42501';
    END IF;

    PERFORM 1 FROM public.inventory_stocks s
    WHERE s.item_id = item OR s.location_id = ANY(locations) ORDER BY s.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.inventory_stocks s
               WHERE (s.item_id = item OR s.location_id = ANY(locations)) AND s.quantity <> 0) THEN
        RAISE EXCEPTION '해당 품목 또는 하위 위치에 재고가 남아 있습니다.' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
        WITH valid AS (
            SELECT d.*, h.transfer_type, h.purpose
            FROM public.inventory_transfer_items d
            JOIN public.inventory_transfers h ON h.id = d.transfer_id
            WHERE h.purpose <> 'reversal' AND NOT EXISTS (
                SELECT 1 FROM public.inventory_transfers r WHERE r.reversed_transfer_id = h.id
            )
        )
        SELECT 1 FROM valid origin
        WHERE origin.transfer_type = 'dispatch' AND origin.purpose = 'move'
          AND (origin.item_id = item OR EXISTS (
              SELECT 1 FROM valid leg
              WHERE (leg.id = origin.id OR leg.original_line_id = origin.id)
                AND ARRAY[leg.from_location_id, leg.to_location_id, leg.from_team_id, leg.to_team_id] && locations
          ))
          AND origin.quantity > (SELECT coalesce(sum(ret.quantity), 0) FROM valid ret
                                 WHERE ret.original_line_id = origin.id AND ret.purpose = 'return')
    ) THEN
        RAISE EXCEPTION '미반납 전표에 연결된 품목 또는 위치입니다.' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER inventory_guard_item BEFORE DELETE ON public.inventory_items
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.guard_inventory_delete();
CREATE TRIGGER inventory_guard_location BEFORE DELETE ON public.inventory_locations
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.guard_inventory_delete();
CREATE TRIGGER inventory_guard_stock BEFORE DELETE ON public.inventory_stocks
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.guard_inventory_delete();
REVOKE ALL ON FUNCTION inventory_transfer_internal.advance_revision(),
    inventory_transfer_internal.guard_inventory_delete() FROM PUBLIC, anon, authenticated, service_role;

-- Versioned info/photo patch. No stock query, stock payload or stock DML.
CREATE FUNCTION public.inventory_update_item_info(p_item_id uuid, p_revision bigint, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    current_item public.inventory_items%ROWTYPE;
    meta jsonb;
    delta jsonb := coalesce(p_patch->'metadata', '{}'::jsonb);
    photo jsonb;
    removed text[] := '{}';
    path text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object'
       OR p_patch - ARRAY['name','spec','note','category_id','min_quantity','metadata','add_photos','remove_photos'] <> '{}'
       OR jsonb_typeof(delta) <> 'object'
       OR delta - ARRAY['fieldValues','activeButtonIds','modelName','manufacturer'] <> '{}'
       OR jsonb_typeof(delta->'fieldValues') <> 'object'
       OR jsonb_typeof(delta->'activeButtonIds') <> 'array'
       OR jsonb_typeof(delta->'manufacturer') <> 'string'
       OR jsonb_typeof(delta->'modelName') <> 'string'
       OR jsonb_typeof(p_patch->'name') <> 'string'
       OR jsonb_typeof(p_patch->'spec') <> 'string'
       OR jsonb_typeof(p_patch->'note') <> 'string'
       OR jsonb_typeof(p_patch->'min_quantity') <> 'number'
       OR jsonb_typeof(p_patch->'add_photos') <> 'array'
       OR jsonb_typeof(p_patch->'remove_photos') <> 'array' THEN
        RAISE EXCEPTION '허용되지 않은 기본정보 입력입니다.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(delta->'fieldValues') WHERE jsonb_typeof(value) <> 'string')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(delta->'activeButtonIds') WHERE jsonb_typeof(value) <> 'string') THEN
        RAISE EXCEPTION '입력값과 버튼 ID는 문자열이어야 합니다.' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO current_item FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN
            RAISE insufficient_privilege;
        END IF;
        RAISE EXCEPTION '삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF current_item.revision IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION '다른 사용자가 품목 정보를 변경했습니다. 다시 열어 주세요.' USING ERRCODE = 'IV001';
    END IF;
    IF p_patch = '{}'::jsonb THEN
        RETURN jsonb_build_object('id', p_item_id);
    END IF;
    meta := current_item.metadata || delta;
    IF delta ? 'fieldValues' THEN
        IF jsonb_typeof(current_item.metadata->'fieldValues') NOT IN ('object','null') THEN
            RAISE EXCEPTION '기존 사용자 입력값 형식을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        meta := jsonb_set(meta, '{fieldValues}',
            coalesce(nullif(current_item.metadata->'fieldValues', 'null'::jsonb), '{}'::jsonb) || (delta->'fieldValues'));
    END IF;
    IF p_patch ? 'name' AND coalesce(btrim(p_patch->>'name'), '') = '' THEN
        RAISE EXCEPTION '자재명을 입력해 주세요.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.inventory_items SET
        name = coalesce(btrim(p_patch->>'name'), name),
        spec = coalesce(p_patch->>'spec', spec),
        note = coalesce(p_patch->>'note', note),
        category_id = CASE WHEN p_patch ? 'category_id' THEN (p_patch->>'category_id')::uuid ELSE category_id END,
        min_quantity = coalesce((p_patch->>'min_quantity')::numeric, min_quantity),
        metadata = meta
    WHERE id = p_item_id AND revision = p_revision;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;

    FOR photo IN SELECT value FROM jsonb_array_elements(p_patch->'remove_photos') LOOP
        DELETE FROM public.inventory_item_photos
        WHERE item_id = p_item_id AND id = (photo #>> '{}')::uuid RETURNING storage_path INTO path;
        IF NOT FOUND THEN
            IF EXISTS (SELECT 1 FROM public.inventory_item_photos
                       WHERE item_id = p_item_id AND id = (photo #>> '{}')::uuid) THEN
                RAISE insufficient_privilege;
            END IF;
            RAISE EXCEPTION '삭제할 사진이 변경되었습니다.' USING ERRCODE = 'IV001';
        END IF;
        removed := array_append(removed, path);
    END LOOP;
    FOR photo IN SELECT value FROM jsonb_array_elements(p_patch->'add_photos') LOOP
        path := photo->>'storage_path';
        IF path IS NULL OR NOT starts_with(path, auth.uid()::text || '/' || p_item_id::text || '/') THEN
            RAISE insufficient_privilege;
        END IF;
        INSERT INTO public.inventory_item_photos(item_id, storage_path, file_name, content_type, sort_order)
        VALUES (p_item_id, path, photo->>'file_name', photo->>'content_type', (photo->>'sort_order')::integer);
    END LOOP;
    RETURN jsonb_build_object('id', p_item_id, 'removed', removed);
END;
$$;

-- Transitional explicit edits only. Never reconcile a client's complete stock list.
-- Stock lock order: item first, then touched rows. Stop using this entry point at 2-2 cutover.
CREATE FUNCTION public.inventory_edit_stocks(p_item_id uuid, p_changes jsonb,
    p_revision bigint DEFAULT NULL, p_patch jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    result jsonb := jsonb_build_object('id', p_item_id);
    cmd jsonb;
    source public.inventory_stocks%ROWTYPE;
    target uuid;
    loc uuid;
    slot text;
    qty numeric;
    item_site text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
        RAISE EXCEPTION '재고 변경 내역이 없습니다.' USING ERRCODE = '22023';
    END IF;
    SELECT site INTO item_site FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN RAISE insufficient_privilege; END IF;
        RAISE EXCEPTION '삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF p_patch IS NOT NULL THEN
        result := public.inventory_update_item_info(p_item_id, p_revision, p_patch);
    END IF;
    FOR cmd IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
        IF coalesce(cmd->>'op','') NOT IN ('add','set','remove','move') THEN
            RAISE EXCEPTION '잘못된 재고 명령입니다.' USING ERRCODE = '22023';
        END IF;
        IF cmd->>'op' <> 'add' THEN
            SELECT * INTO source FROM public.inventory_stocks
            WHERE item_id = p_item_id AND id = (cmd->>'id')::uuid FOR UPDATE;
            IF NOT FOUND THEN
                IF EXISTS (SELECT 1 FROM public.inventory_stocks
                           WHERE item_id = p_item_id AND id = (cmd->>'id')::uuid) THEN
                    RAISE insufficient_privilege;
                END IF;
                RAISE EXCEPTION '재고 행이 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
            END IF;
            IF source.revision IS DISTINCT FROM (cmd->>'revision')::bigint THEN
                RAISE EXCEPTION '재고가 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV002';
            END IF;
        END IF;
        IF cmd->>'op' = 'remove' THEN
            IF source.quantity <> 0 THEN
                RAISE EXCEPTION '수량이 남은 재고는 삭제할 수 없습니다.' USING ERRCODE = '23514';
            END IF;
            DELETE FROM public.inventory_stocks WHERE item_id = p_item_id AND id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
            CONTINUE;
        END IF;
        loc := (cmd->>'location_id')::uuid;
        slot := btrim(coalesce(cmd->>'slot_code',''));
        qty := (cmd->>'quantity')::numeric;
        IF NOT (cmd ? 'location_id') OR qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric THEN
            RAISE EXCEPTION '재고 위치 또는 수량을 확인해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NULL AND cmd->>'site' IS DISTINCT FROM item_site THEN
            RAISE EXCEPTION '다른 사이트는 실제 보관 위치를 선택해 주세요.' USING ERRCODE = '22023';
        END IF;
        IF loc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.inventory_locations
                                         WHERE id = loc AND site = cmd->>'site') THEN
            RAISE EXCEPTION '보관 위치가 변경되었습니다.' USING ERRCODE = 'IV002';
        END IF;
        -- Never guess which of multiple pre-existing bins should receive the quantity.
        target := (SELECT id FROM public.inventory_stocks WHERE item_id = p_item_id
                   AND location_id IS NOT DISTINCT FROM loc AND slot_code = slot FOR UPDATE);
        IF cmd->>'op' = 'move' THEN
            IF qty <= 0 OR qty > source.quantity OR target = source.id THEN
                RAISE EXCEPTION '이동 위치 또는 수량을 확인해 주세요.' USING ERRCODE = '22023';
            END IF;
            IF qty = source.quantity AND target IS NULL THEN
                UPDATE public.inventory_stocks SET location_id = loc, slot_code = slot WHERE id = source.id;
                IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
                CONTINUE;
            END IF;
            UPDATE public.inventory_stocks SET quantity = quantity - qty WHERE id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
            -- Full merge leaves a zero source: staff may update, but cannot delete it.
            IF target IS NOT NULL THEN
                UPDATE public.inventory_stocks SET quantity = quantity + qty WHERE id = target;
                IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
                CONTINUE;
            END IF;
        ELSIF target IS NOT NULL AND (cmd->>'op' = 'add' OR target <> source.id) THEN
            RAISE EXCEPTION '이미 같은 위치와 슬롯에 재고가 있습니다.' USING ERRCODE = 'IV002';
        END IF;
        IF cmd->>'op' = 'set' THEN
            UPDATE public.inventory_stocks SET location_id = loc, slot_code = slot, quantity = qty
            WHERE item_id = p_item_id AND id = source.id;
            IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
        ELSE
            INSERT INTO public.inventory_stocks(item_id, location_id, slot_code, quantity)
            VALUES (p_item_id, loc, slot, qty);
        END IF;
    END LOOP;
    RETURN result;
END;
$$;

-- Stage files before the request. All relational writes succeed or roll back together.
CREATE FUNCTION public.inventory_create_item(p_item_id uuid, p_site text, p_unit text,
    p_patch jsonb, p_initial jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_initial) c WHERE c->>'op' IS DISTINCT FROM 'add') THEN
        RAISE EXCEPTION '초기 재고만 등록할 수 있습니다.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.inventory_items(id, name, site, unit, created_by)
    VALUES (p_item_id, p_patch->>'name', p_site, p_unit, auth.uid());
    RETURN public.inventory_edit_stocks(p_item_id, p_initial, 0, p_patch);
END;
$$;

CREATE FUNCTION public.inventory_delete_item(p_item_id uuid, p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    paths text[];
    rev bigint;
BEGIN
    SELECT revision INTO rev FROM public.inventory_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN RAISE insufficient_privilege; END IF;
        RAISE EXCEPTION '이미 삭제된 품목입니다.' USING ERRCODE = 'P0002';
    END IF;
    IF rev IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION '품목이 변경되었습니다. 다시 열어 주세요.' USING ERRCODE = 'IV001';
    END IF;
    SELECT array_agg(storage_path) INTO paths FROM public.inventory_item_photos WHERE item_id = p_item_id;
    DELETE FROM public.inventory_items WHERE id = p_item_id;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    RETURN jsonb_build_object('id', p_item_id, 'removed', coalesce(paths, '{}'::text[]));
END;
$$;

CREATE FUNCTION public.inventory_delete_location_tree(p_location_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    ids uuid[];
    affected integer;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    WITH RECURSIVE tree(id) AS (
        SELECT id FROM public.inventory_locations WHERE id = p_location_id UNION
        SELECT l.id FROM public.inventory_locations l JOIN tree t ON l.parent_id = t.id
    ) SELECT array_agg(id) INTO ids FROM tree;
    IF ids IS NULL THEN RAISE EXCEPTION '이미 삭제된 위치입니다.' USING ERRCODE = 'P0002'; END IF;
    DELETE FROM public.inventory_locations WHERE id = ANY(ids);
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> cardinality(ids) THEN RAISE insufficient_privilege; END IF;
    RETURN p_location_id;
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_update_item_info(uuid,bigint,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb),
    public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_delete_item(uuid,bigint), public.inventory_delete_location_tree(uuid)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.inventory_update_item_info(uuid,bigint,jsonb),
    public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb),
    public.inventory_create_item(uuid,text,text,jsonb,jsonb),
    public.inventory_delete_item(uuid,bigint), public.inventory_delete_location_tree(uuid)
    TO authenticated;
COMMIT;
```

## 부록 B — `supabase/phase2-1/post_cutover_permissions.sql` (운영 미적용)

SHA-256: `e4a3b4b744fcec4de48f64da28dc700ce2bcea1ecc40a405d87bef667a927e99`

```sql
-- Review template ONLY. The 2-1 invoker functions still need these grants.
-- In 2-2 replace all affected writes (including registration/adjustment), verify
-- authenticated role tests and expire legacy clients before enabling this transaction.
BEGIN;
DO $$
BEGIN
    IF current_setting('rtb.inventory_cutover_verified', true) IS DISTINCT FROM 'yes'
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                      AND proname = 'confirm_inventory_transfer') THEN
        RAISE EXCEPTION '2-2 전환 검증 전에는 실행할 수 없습니다.';
    END IF;
END;
$$;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES
    ON public.inventory_stocks FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.inventory_items,
    public.inventory_locations, public.inventory_item_photos FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.inventory_edit_stocks(uuid,jsonb,bigint,jsonb)
    FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
    IF has_any_column_privilege('authenticated', 'public.inventory_stocks', 'INSERT,UPDATE,REFERENCES')
       OR has_table_privilege('authenticated', 'public.inventory_stocks', 'DELETE,TRIGGER,TRUNCATE') THEN
        RAISE EXCEPTION '상속 또는 컬럼별 권한을 재검토하세요.';
    END IF;
END;
$$;
COMMIT;
```
