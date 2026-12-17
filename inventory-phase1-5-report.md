# RTB 공구·자재현황 — 이동전표 1.5차 설계 보완 및 적용 전 검증

2026-12-17 KST · **운영 미적용** · 검토 대상 `20261217113942_inventory_transfers_phase1.sql`

**판정: 격리 DB에서 1.5차 전표 구조 검증 통과. 운영 반영과 실재고 쓰기 개방은 별도 승인 대상이다.** 팀 내부 이동을 추가했고, 정상 전표도 최종 커밋에서 실패하던 지연 검사 문제를 고쳤다. 반면 기존 품목 편집만으로 이동을 되돌리거나 총량을 늘릴 수 있는 문제는 재현했지만, 요청 범위에 따라 기존 앱과 정책은 고치지 않았다. 이 상태에서 신규 전표와 기존 재고 편집을 동시에 운영하면 안 된다.

표기: **[운영 확인]** 원격 읽기 전용 조회, **[코드 확인]** 현재 저장소, **[작성]** 미적용 SQL, **[격리 시험]** 실제 실행한 모의 환경 결과, **[제안]** 다음 단계에서 구현·승인할 사항, **[미확인]** 증거가 없거나 시험하지 않은 항목.

## 1. 범위·산출물·기준점

- 수정: `C:\project\rtb-system-frontend\supabase\migrations\20261217113942_inventory_transfers_phase1.sql` — 기존 **미적용** 파일 하나만 보완. 신규 버전 중복 생성 없음.
- 생성: `C:\project\rtb-system-frontend\inventory-phase1-5-report.md` — 이 문서. 부록 A는 로컬·운영 전체 이력 비교표, 부록 B는 변경 후 SQL 원문이다.
- `inventory-phase1-report.md`의 부록 A는 **변경 전 1차판**으로 남겨 두었다. 적용 후보는 이 문서 부록 B와 위 SQL 파일이다. `inventory-phase1-precheck.sql`은 수정 없이 읽기 전용으로 재실행했다.
- 기존 테이블·RLS·데이터·프론트엔드·API·적용 이력·구매/카테고리/커스터마이징은 그대로다. 2차 RPC, UI, 배포, 기존 이력 수정, Git 커밋·푸시는 하지 않았다.

**[운영 확인]** Supabase RTB-System, PostgreSQL 17.6. 12:45:49에 이력 68개, 동일 버전 또는 이름 0건, 전표 스키마·테이블·시퀀스 및 관련 인덱스 이름 충돌 없음. 12:46:18 사전검사에서 품목 109, 재고 109행, **공장 미지정 235 EA**. 슬롯 사용·다중 재고 품목·음수·0·비유한 값·중복(정규화 전후)·품목/위치 site 차이·위치 트리 도달 불가 모두 0건. 카테고리 886, 사진 메타 7, 위치 19. 작업팀 재고가 실제로 쌓인 상태는 아니므로 팀 이동 검증은 합성 데이터로 했다.

## 2. 1차 대비 변경 내역과 근거

| 변경점 | 1차 | 1.5차 및 변경 이유 |
|---|---|---|
| `transfer_route` | 4개 유형 | `team_relocation / workteam / workteam` 추가. 위치의 site만으로 서로 다른 팀인지 구분할 수 없다. |
| `check_line`의 팀 판정 | 팀 간 이동은 동일 루트 거부 | 기존 규칙 유지. 팀 내부 이동은 반대로 동일한 실제 루트만 허용한다. 기존 재귀 루트 검증과 `line_changed`를 재사용한다. |
| `original_line_id` | 일반 이동 중 팀 간 이동만 원천 허용 | 팀 내부 이동은 원천을 **필수**로 받는다. 같은 품목·단위의 취소되지 않은 최초 반출과 출발 칸까지의 유효한 도착 이력을 검사한다. |
| `issue_header` 역전표 | 반대 site와 행 수 확인 | 동일 site 간 원전표라면 유형도 동일해야 한다. 팀 간 이동의 취소를 팀 내부 이동으로 잘못 쓰지 못한다. |
| `check_complete` | `SECURITY INVOKER` | 이 비공개 함수만 `SECURITY DEFINER`. 커밋 시 일반 호출자에게 상세 SELECT 권한이 없어 실패하는 문제를 해소했다. 트리거 문맥과 실제 인증 UUID를 재검사한다. |
| 부수 변경 | 기존 설명 | 유형 설명 COMMENT 및 코드 주석 보완. 기존 테이블 DDL, 기존 정책 변경, 공개 함수, 새 역할 생성 없음. |

**[작성] 유지 사항:** 확정 전표 `inventory_transfers` 23열과 상세 `inventory_transfer_items` 22열. 각 7개 인덱스, 헤더 트리거 3개·상세 2개, 비공개 함수 4개. `inventory_stocks`만 현재고 기준이다. 필드·선택 버튼·규격·표시 경로의 스냅샷, 불변 기록, 요청 UUID 및 32바이트 해시, 한국시간 날짜 + 전역 bigint 시퀀스(일자별 초기화 없음, 결번 허용)는 유지한다. 기존 재고의 유한 비음수 CHECK와 NULL 포함 보관키 UNIQUE는 후속 적용이며 현재 강제되지 않는다.

## 3. 최종 이동 유형과 범위

**[운영 확인]** `inventory_locations`는 공장 루트 zone 3개, 작업팀 루트 zone 7개, 팀 하위 shelf 4개, other 5개다. `안재훈 팀` 아래 `공구함1`, `공구함2`, `소모자재 가방`이 있고, `온권태 팀 / 트럭 공구함 / 박스1` 같은 3단계 경로가 있다. `from_team_id`와 `to_team_id`는 사원 이름이나 조직 코드가 아니라 해당 `workteam` 트리의 **최상위 위치 UUID**다. 하위 `kind`가 달라도 같은 루트면 같은 팀이다.

| `transfer_type` | 출발 → 도착 | 일반 이동의 허용 조건 | 대표 차단 사례 |
|---|---|---|---|
| `dispatch` | factory → workteam | 공장 미지정 또는 지정 재고에서 실제 팀 위치로. 이 상세의 `id`가 최초 반출 식별자다. | 도착 팀 미지정, 일반 반출에 기존 원반출 ID 지정 |
| `inbound` | workteam → factory | 일반 반입은 `move`. 원반출에 대한 반납은 `return`과 `original_line_id` 필수 | 출발 팀 미지정, 반납 원천 누락. 품목 소속이 작업팀이면 공장 미지정 도착도 거부 |
| `team_transfer` | workteam → workteam | 양쪽의 검증된 루트가 달라야 한다. 추적 재고는 최초 반출 ID를 넘긴다. | 같은 팀의 서로 다른 칸을 팀 간 이동으로 요청 |
| `relocation` | factory → factory | 미지정→지정, 다른 위치 또는 같은 위치의 다른 슬롯 | 실제 위치와 슬롯이 모두 동일 |
| `team_relocation` | workteam → workteam | 같은 루트, 양쪽 실제 위치 필수. 다른 위치 또는 같은 위치의 다른 슬롯, 유효한 원반출 필수 | 다른 팀, 거짓 루트, 동일 칸, 원천 누락·단위 불일치·도착 이력 없는 원천 |

**공통 조건 [작성]**

- 헤더 `from_scope/to_scope='site'`는 전체 조회 범위, `'location'`은 상세가 일치해야 하는 단일 실제 위치, `'unlocated'`는 공장 미지정이다. 상세의 NULL은 전체가 아니라 실제 미지정이다. 팀 루트 자체는 팀의 유효한 실제 위치다. 하위 위치를 묶는 경우 헤더의 `location`을 하위까지 포함하는 뜻으로 쓰지 않는다.
- 상세는 `from_stock_id`의 현재 품목·위치·슬롯과 일치해야 하며, 위치가 있으면 `locations.site`, 없으면 `items.site`를 사용한다. 품목 소속을 이동할 때마다 바꾸지 않는다. `stocks.site` 추가 없음. 출발 재고가 없는 가상 행은 이동할 수 없다.
- 두 위치가 동일하면 슬롯이 달라야 한다. `IS DISTINCT FROM`으로 NULL도 비교한다. 앞뒤 공백 슬롯은 거부하며 빈 슬롯은 `''`. `quantity`는 `0 < quantity < Infinity`인 유한 numeric이다. `line_no`와 `line_count`로 한 전표의 행 수를 커밋 때 확정한다.
- 팀 내부 동일 루트 조건은 **상세별**이다. 헤더가 양쪽 `site`라면 팀별로 독립적인 내부 이동을 섞는 것을 DB가 금지하지 않는다. 한 전표 한 팀 정책이 필요하면 2차 RPC가 전체 행의 루트 집합 크기까지 검사한다. 어떤 경우든 모든 행을 개별적으로 인가해야 한다.

## 4. 원반출·보유량·역전표

**[작성]** 실제 품목·팀·도착 칸만 같다고 원반출이 같다고 가정하지 않는다. 최초 반출 상세 L을 받은 팀이 공구함으로 옮기면 새 상세의 `original_line_id=L`이다. 이후 공구함에서 박스로 옮겨도 직전 이동 행을 원천으로 바꾸지 않는다. 팀 간 이동을 거친 뒤에도 현재 팀이 최초 반출팀과 반드시 같아야 하는 것은 아니다.

1. 팀 내부 이동은 `dispatch/move`의 상세 L이 존재하고 품목·단위가 같아야 한다. 그 반출을 취소한 역전표가 있으면 거부한다.
2. 일반 팀 내부 이동은 **현재 전표와 다른** 유효한 `dispatch`, `team_transfer`, `team_relocation` 중 L 자체 또는 L을 참조하는 상세가 출발 팀·위치·슬롯에 도착한 적이 있는지 확인한다. 취소된 도착 기록은 제외한다. 한 장 안에서 방금 도착한 행을 연쇄 재출발 근거로 쓰지 않는다.
3. 이는 **도착 근거 검사이지 잔량 검사나 개별 실물 증명은 아니다.** 같은 칸에 다른 원반출이 섞였거나 이미 모두 반납한 경우, 과거 도착 사실만으로는 현재 사용 가능량을 알 수 없다. 2차에서 원천과 재고를 잠그고 유효 수량을 검증한 뒤 원천별로 행을 분리한다. 기존 `team_transfer`는 1차 호환상 NULL 원천도 허용한다. 이 경우 후속 팀 내부 이동은 막힌다. 출처가 있는 팀 간 이동에서는 원천을 반드시 전달하도록 2차에서 강제해야 한다. 출처가 없는 기존·직접 등록 팀 재고에 임의 원반출을 붙이지 않는다.
4. 취소는 `purpose='reversal'` 신설 전표다. `reversed_transfer_id`는 원전표를, 각 `reversed_line_id`는 그 전표의 상세 한 건을 가리킨다. 원천 L은 유지하며 품목·단위·수량은 같고, 팀·위치·슬롯은 정확히 반대다. 동일 site에서는 물리적 유형도 동일하다. `dispatch ↔ inbound`는 방향이 바뀐다. 원전표와 같은 행 수, 원전표/행별 단 한 번의 역참조, 역전표 자체의 취소 금지를 유지한다. 역이동의 출발 stock ID는 현재 반대쪽 재고에서 구한다.
5. 반납은 `inbound/return`이다. 부분·반복 반납이 가능하고 취소와 구분한다. 유효 이력을 집계할 때는 역전표와 그 취소 대상 모두 제외한다. 원천 기준 미반납 = 유효 반출량 − 유효 반납량. 팀 간 이동은 팀 분포만, 팀 내부 이동은 같은 팀의 위치 분포만 바꾼다. 각 행의 출발 −q, 도착 +q이므로 동일 팀 순증감 0, 회사 순증감 0이어야 한다. **실제 stocks 합계 불변은 2차에서 보장할 계약**이다.

**[격리 시험 예시]** L 5개를 A팀에 반출 → 2개와 1개 반납 → A에서 B로 1개 이동 → A의 루트→공구함1→공구함2, B의 루트→트럭 공구함→박스1 → A 공구함2 내 슬롯 이동 및 그 이동 취소. 유효 전표를 양쪽 수불로 펼쳐 L만 집계한 결과 공장 −2, A +1, B +1이었다. 미반납 2, 회사 순변동 0이다. 이 숫자는 **전표에서 계산**했으며 모의 stock을 실제로 이동시킨 결과가 아니다.

## 5. 기존 저장의 덮어쓰기 문제

### 5.1 왜 비고만 저장해도 발생하는가

**[코드 확인]** `src/pages/Materials/MaterialStatusPage.tsx:627`에서 공통 상세 패널을 연다. `src/pages/Materials/inventory/InventoryItemSidePanel.tsx:261–299`는 `itemId/createMode/site` 변경 때 상세를 읽는다. `startEdit`가 `detailToFormValues`로 **전체** `detail.stocks`를 복사한다. `focusStockId`로 한 위치만 보고 있어도 일반 저장은 `save:434–449`에서 모든 `form.stocks`를 전송한다. 비고·규격만 바꿨는지에 따른 재고 저장 생략이나 이전 버전 검사가 없다.

`src/lib/inventoryApi.ts:2595–2668`의 `updateInventoryItem`은 (1) 품목 UPDATE, (2) 현재 stock **ID만** 조회, (3) 폼에 없는 ID 전부 DELETE, (4) 폼 ID가 있으면 위치·슬롯·수량을 ID로 UPDATE, 없으면 INSERT한다. 사진 처리도 뒤따른다. 새로 읽은 재고 ID를 동시 편집 검사에 쓰지 않고 삭제 대상으로 분류한다. 여러 네트워크 호출이며, 전 행의 예상 버전·수량이나 실제 영향 행 수를 확인하지 않는다. 성공 후 상세 재조회는 덮어쓰기를 예방하지 못한다.

### 5.2 재현 결과

**[격리 시험]** 두 명의 일반 직원 역할과 실제 초기 품목·재고 정책을 사용했다. A가 X=10을 열어 둔 상태를 가정했다. B 이동 결과를 X=7, 신규 Y=3으로 만든 다음, A의 오래된 기본정보 저장 경로에서 수행할 SQL 순서(비고 UPDATE → 누락된 Y DELETE → X를 예전 수량으로 UPDATE)를 모사했다. 두 사례는 각각 초기화한 별도 합성 행이다.

| A의 권한 | Y 삭제 행 수 | 최종 X / Y | 회사 합계 | 해석 |
|---|---:|---|---:|---|
| 품목 작성자인 직원 | 1 | 10 / 행 없음 | 10 | 총량이 같아도 B의 위치 이동이 사라진다. |
| 품목 작성자가 아닌 일반 직원 | 0 | 10 / 3 | 13 | 삭제가 RLS로 0행 처리되고 UPDATE는 가능해 3개가 늘어난다. |

이 결과는 실제 운영 사고 통계가 아니다. 서버 SQL에서 저장 순서를 재현한 것이며 브라우저 두 대나 실제 이동 RPC 시험은 아니다. **[코드상 추가 위험]** 전량 이동이 같은 ID의 위치만 바꾸면 옛 폼이 위치를 되돌릴 수 있다. 합쳐진 출발 행이 이미 사라졌으면 UPDATE가 0행으로 끝날 수 있다. 중간 요청 실패 시 이전 단계만 남을 수 있다. 저장 직전 임의 재조회·경고만으로는 경쟁 구간을 제거하지 못한다.

### 5.3 확인한 쓰기 경로와 후속 조치

**[코드 확인]** 저장소의 TS/TSX·스크립트·SQL 참조 및 운영 `public` 함수 본문과 트리거를 대조했다. `updateInventoryItem`의 실제 호출부는 아래 앞 3개뿐이다. 운영 `public` 함수 본문에서 해당 3개 테이블 이름을 직접 포함한 함수와 세 테이블의 사용자 정의 트리거는 확인되지 않았다. 외부 앱·수동 SQL·동적 테이블명 사용까지 부재로 단정하지 않는다.

| 현재 호출부 | 직접/간접 쓰기 | 2차 설계 및 통합 변경 |
|---|---|---|
| `InventoryItemSidePanel.save` 수정 434 → `updateInventoryItem` | 품목 수정과 재고 전체 동기화 | 기본정보 전용 PATCH로 교체. 재고 필드 전송 자체를 거부 |
| `InventoryItemSidePanel.handleDelete` 485–505 → `updateInventoryItem` | 다중 위치 중 선택 행 제외 후 전체 재저장 | 수량이 있는 행의 임의 제거 금지. 이동·승인 조정으로 분리 |
| `InventoryLocationMovePopover.buildSplitLocationStocks` 19–92, 280 → `InventoryItemSidePanel.handleLocationMove` 519–533 → `updateInventoryItem` | 위치 ID만으로 병합, 새 슬롯 초기화, 0 이하 행 제외. 동일 위치 다른 슬롯을 처리하지 못함 | 간편 이동도 장바구니와 같은 서버 RPC에 명령만 전달 |
| `InventoryItemSidePanel.save` 등록 389 → `createInventoryItem` 2502–2578 | 품목 생성 → stock INSERT → 사진. 실패 시 품목 보상 DELETE로 재고 CASCADE 가능 | 초기 재고 등록을 별도 인가·멱등 트랜잭션으로. 사진 실패로 이미 사용한 품목을 삭제하지 않음 |
| `InventoryItemSidePanel.handleDelete` 506 → `deleteInventoryItem` 2693 | 사진 파일 정리 후 품목 DELETE → 재고·사진 메타 CASCADE | 사용 중 품목은 삭제 금지/비활성화. 파일 정리 전 DB 삭제 가능 여부 확인 |
| `InventoryMasterManageSidePanel.handleDelete` 1263–1271 → `deleteInventoryLocation` 1936–1949 | 하위 목록 선삭제 후 자신 삭제. stock.location_id 및 자식 parent_id SET NULL | 하위 전체 잔량·미결 원천 확인 후 제한. 작업팀 재고가 공장 미지정으로 오인될 수 있음 |
| 동일 패널 `handleAddLocationL2/L3/L4`, `handleRenameLocation` → `createInventoryLocation`, `updateInventoryLocationName` | 위치 이름·트리 생성. 이름 변경 자체는 수량 변경 아님 | 위치 관리 권한 분리. 기존 화면 밖에서 site·parent 변경 시 팀 귀속 변경도 통제 |
| `assignInventoryItemCategory` 2581, `deleteInventoryCategory`, 폼·사진 API | 카테고리만 연결하는 함수는 호출처 미확인. 삭제 시 category_id SET NULL. 직접 stock 쓰기는 아님 | 재고 미변경 경로로 유지. 확정 당시 표시 데이터는 스냅샷 사용 |
| 직접 Data API·기타 권한 있는 쓰기 | 테이블 UPDATE/INSERT, 삭제 FK 효과, 품목 site·unit 변경, 위치 site·parent 변경도 재고 의미에 영향 | UI 숨김에 의존하지 말고 DB 권한·정책·경로를 함께 전환 |

파일 접두어: 위 API는 `src/lib/inventoryApi.ts`, 패널·팝오버는 `src/pages/Materials/inventory/` 아래 같은 이름의 `.tsx`다. `InventoryItemForm.tsx`의 재고 배열·`LocationCascadePicker`는 입력을 구성하며 DB 직접 호출 지점은 아니다. `MaterialStatusPage.loadItems`, `queryInventoryItemRows`의 품목 site 선필터, `InventoryItemSidePanel`의 `next.site !== site` 차단도 교체해야 타 사이트 분산 재고를 조회·선택할 수 있다.

### 5.4 분리 계약 및 정책 전환

**[제안]** `updateInventoryItemInfo(itemId, expectedItemVersion, patch)`는 명시된 `name/spec/note/category_id`와 허용된 폼 metadata 등 변경 필드만 받는다. `stocks`, 위치·수량, `site`, 작성자·시각을 클라이언트 임의 변경 대상으로 허용하지 않는다. `unit` 변경은 잔량·미결 이력 검증 전 금지한다. `min_quantity`는 정책상 임계값으로 별도 인가한다. 기본정보 수정은 재고 행을 조회·변경하지 않는다. 품목 간 동시 편집은 서버 발급 버전이나 신뢰 가능한 수정 시각으로 비교하고 0행이면 충돌로 반환한다. 신규 작성·사진·조정·삭제는 별도 계약을 쓴다.

**[운영 확인]** 아래 대상은 모두 RLS 활성이다. 기존 `authenticated` 테이블 부여 목록에는 SELECT/INSERT/UPDATE/DELETE 외 REFERENCES/TRIGGER/TRUNCATE도 있다. RLS와 GRANT는 별도이고 TRUNCATE는 행 정책으로 통제되지 않는다. 아래 우측은 **이번 SQL에 없는 후속안**이다.

| 현재 정책 | 현재 조건 | 후속 처리 |
|---|---|---|
| `inventory_stocks_select` | 로그인 전체 | 업무 범위 조회 유지 여부 결정. 보고서/화면 조회 권한과 별도 검토 |
| `inventory_stocks_insert`, `inventory_stocks_update`, `inventory_stocks_delete` | 등록·수정 true, 삭제 부모 품목 작성자/관리자 | 초기 등록·이동·조정 RPC 전환 후 일반 직접 쓰기 권한 회수 및 정책 제한. 허용 정책이 OR로 남지 않게 검토 |
| `inventory_items_select`, `inventory_items_insert`, `inventory_items_update`, `inventory_items_delete` | 조회·수정 true, 등록 본인, 삭제 작성자/관리자 | 기본정보 열만 허용하거나 전용 RPC로 한정. 일반 삭제·작성자 변경·site/단위 직접 변경 차단. 테이블 UPDATE 부여가 남아 있으면 열 제한만으로 부족 |
| `inventory_locations_select`, `inventory_locations_write_authenticated` | SELECT true와 ALL true | ALL 정책을 인가된 작업별로 분리. 하위 삭제·팀 변경을 통제하고 읽기 별도 유지 |
| 신규 전표·상세·시퀀스·내부 함수 | 이번 설계는 API 직접 접근 기본 거부 | RPC 실행 권한만 승인된 역할에 부여. 내부 소유자와 실행자, 조회자를 구분 |

미사용 TRUNCATE·TRIGGER·REFERENCES 등과 상속 권한도 별도 승인 후 최소화한다. 기존 카테고리·사진 설정이나 구매 업무의 정책 변경은 이 작업의 대상이 아니다. 기존 앱을 그대로 둔 채 권한부터 회수하면 등록·수정이 깨진다. 배포 전 구버전 클라이언트 저장 차단/갱신, 쓰기 일시 정지, 재고 키 검증, RPC 및 권한 전환, 새 클라이언트 확인을 한 전환 계획으로 묶는다.

## 6. 지연 제약의 최종 COMMIT 권한 검증

**[격리 시험]** `DEFERRABLE INITIALLY DEFERRED`는 INSERT 함수가 끝났을 때가 아니라 기본적으로 거래 종료 때 실행된다. 호출자에게 SELECT가 없고 쓰기 함수만 소유자 권한으로 실행한다면, 함수 안의 INSERT 성공이 커밋 성공을 뜻하지 않는다. 아래는 실제로 호출 역할로 돌아온 뒤 **별도 COMMIT** 문장을 실행한 결과다.

| SQL | 테스트 함수가 남긴 행 | 함수 반환 | COMMIT 결과 | 직후 소유자 관점 누적 헤더/상세 |
|---|---|---|---|---|
| 1차 원본 | 헤더 1, 상세 1 | 성공 | `42501 permission denied for table inventory_transfer_items` | 0 / 0 |
| 1차 원본 | 헤더 1, 상세 0 | 성공 | 같은 `42501`이 누락 검사보다 먼저 발생 | 0 / 0 |
| 1.5차 | 헤더 1, 상세 1 | 성공 | **성공** | 1 / 1 |
| 1.5차 | 헤더 1, 상세 0 | 성공 | `23514 incomplete transfer`, 이 거래만 롤백 | 1 / 1 |

**재현 조건:** 버전별 별도 메모리 DB, 역할 `authenticated`는 NOLOGIN/NOSUPERUSER/NOINHERIT/NOBYPASSRLS. `auth.uid()`는 트랜잭션의 모의 JWT subject UUID를 반환한다. 전표·시퀀스·내부 함수 소유자를 시험 전용 `ledger_owner`(NOLOGIN/NOSUPERUSER/NOBYPASSRLS)로 설정했다. 격리 환경에서만 이 역할에 마스터·재고 SELECT 및 대응 RLS 읽기 정책을 부여했다. 소유자가 만든 테스트 전용 `SECURITY DEFINER` 함수는 헤더와 선택적 상세만 쓰고 내부 `current_user`를 반환한다. 실제 재고 RPC를 구현하지 않았다.

1. `BEGIN` → `SET LOCAL ROLE authenticated` → 모의 subject 설정 → 테스트 함수 호출. 호출 전·후 `current_user=authenticated`, 함수 내부 `ledger_owner`. 호출자의 전표 상세 SELECT와 내부 스키마 USAGE 모두 false.
2. 함수 내 `SET CONSTRAINTS ... IMMEDIATE`나 역할 복원으로 우회하지 않고 그대로 COMMIT했다. 실패 후에도 두 테이블의 실제 잔여 행을 다시 세었다. 원본의 실패 지점은 `check_complete` 내부 상세 `count(*)`였다.
3. **[작성]** `inventory_transfer_internal.check_complete()`에만 DEFINER를 적용했다. `search_path=''`, 스키마 한정 참조, 헤더 테이블/AFTER INSERT/ROW 문맥과 작성자 `auth.uid()` 재대조, 해당 전표 상세 개수 한 번의 고정 조회만 수행한다. 동적 SQL이나 임의 조회 인자가 없다. 내부 스키마와 함수의 직접 사용 권한은 회수한다. 나머지 세 함수는 INVOKER다. API 사용자에게 전표 테이블 조회·쓰기 권한을 추가하지 않았다.
4. **[운영 전제]** 마이그레이션은 역할을 생성하지 않으며 실제 소유자는 적용 실행자다. 운영 반영 전 적용자와 함수 소유자의 유효 권한·RLS 가시성·스키마 노출을 검토한다. 테스트의 `ledger_owner`가 운영에 생성되는 것이 아니다. 가능하면 비로그인 최소권한 소유자로 분리하고, 전표 소유자 권한 또는 해당 검증에 필요한 SELECT와 RLS 가시성, `auth.uid()` 접근을 보장한다. 인증 subject는 **COMMIT까지** 유지돼야 한다. 쓰기 RPC가 별도 역할이면 비공개 스키마·시퀀스·마스터·전표 접근도 해당 경로에만 맞춘다.

## 7. 마이그레이션 이력 대조

**[운영 확인/로컬 대조]** 로컬 SQL 73개(기존 72개 + 이 후보), 운영 `supabase_migrations.schema_migrations` 68행, 최신 `20261217004734`. 운영 68행 전부 `statements`가 존재했고 이력별 LF 결합 후 본문 합계 445,222바이트를 대조했다. 이름 중복 없음. 운영 이력 SQL은 **텍스트로 분석했을 뿐 실행하지 않았다**.

| 분류 | 개수 | 의미 |
|---|---:|---|
| V1 | 19 | 이름 같고 버전 다름. BOM·CRLF·양끝 공백을 정리하면 SQL 본문 동일. 실무상 번호만 다른 그룹 |
| V2 | 15 | 이름 같고 버전 다름. 정규 텍스트는 다르나 순서 있는 구문 트리 동일. 단순 버전 차이와 분리 |
| S2 | 1 | 이름·버전 모두 같고 텍스트 차이, 구문 트리 동일. `inventory_tool_categories_phase4_schema` |
| V3 | 8 | 이름 같고 버전도 다르며 SQL 구문 트리에도 차이 있음. 아래 별도 검토 |
| R | 25 | 운영에만 있는 이력 이름 |
| L | 29 | 로컬에만 있는 기존 파일 이름 |
| N | 1 | 이 신규 전표 후보, 로컬에만 존재 |

공통 이름 43개 중 버전 일치 1개, 불일치 42개. 바이트 단위로 완전히 같은 단일 원문은 0개다. 19개를 원본 바이트까지 동일하다고 해석하지 않는다. 한쪽에만 있는 건도 반대쪽의 다른 이름·동일 버전 또는 전체 구문 트리 일치 여부를 검사했고 별도 일괄 매칭은 없었다. 파일 단위 대응이 없다고 특정 기능이 운영에 없다는 뜻은 아니다.

**분석 방법과 한계:** 이름은 로컬 파일의 14자리 접두어와 확장자를 제거해 대응했다. 운영 `statements[]`는 기록 순서대로 비교했다. PostgreSQL 17 계열 파서 `libpg-query@17.6.0`으로 141개 모두 파싱하고 문장 순서는 유지한 채 `location/stmt_location/stmt_len` 위치 정보만 제외한 구조를 비교했다. 함수 본문과 DO 블록은 문자열이므로 내부 공백·주석 차이도 차이로 잡힐 수 있다. 반대로 구문이 같아도 당시 데이터·실행 역할·이전 상태에 따른 실행 결과까지 같음을 증명하지 않는다. 다른 도구의 수동 적용, 이력 밖 SQL, 여러 파일 분할·통합 여부는 **미확인**이다.

### 7.1 V3 여덟 쌍의 차이

| 이름 | 로컬/운영 문장 수 | 직접 대조한 차이와 판단 |
|---|---:|---|
| `restore_work_log_rls_policies` | 55 / 53 | 로컬 함수 설명 COMMENT 2개와 DO 본문 차이. DO 동작의 완전한 동일성 미확인 |
| `restore_personal_expense_rls_policies` | 17 / 16 | 로컬 함수 설명 COMMENT 및 정책 정리 DO 2개 본문 차이. 정책 결과 동일성 미확인 |
| `restore_core_authenticated_select_policies` | 46 / 48 | 운영에 TBM·참가자 SELECT 정책을 먼저 지우는 `DROP POLICY IF EXISTS` 두 문장 추가 |
| `schedule_save_delete_repack_rpcs` | 8 / 8 | `schedule_next_version_label`의 EXISTS 대 ANY 검사, `delete_schedule_version_and_repack` 본문 차이. 후속 별도 수정 이력도 있음 |
| `work_log_editors` | 21 / 21 | 테이블 설명 `보고서 수정…` 대 `보고서별 수정…` 차이. 그 외 문장 일치 |
| `inventory_status_phase1` | 71 / 66 | 로컬 테이블 설명 5개 및 초기 카테고리 `VALUES ... ON CONFLICT DO NOTHING`, 운영 `SELECT ... WHERE NOT EXISTS(lower(name)...)`. 나머지 65개 문장 일치. 시드 재실행 금지 |
| `inventory_tool_categories_phase4_seed` | 2 / 2 | 로컬 DO 끝의 하위가 없는 공구 루트 비활성화 분기가 운영 이력 본문에 없음. 재실행 시 기존 설정 영향 가능 |
| `schedule_entry_application_material_prep` | 19 / 15 | 로컬 설명 4개, `schedule_row_content_hash`와 `save_schedule_version` 함수 본문 차이. 전체 의미 차이 미판정 |

### 7.2 전표 SQL과의 충돌 평가

- **[운영 확인] 직접 충돌 미발견:** 동일 버전·이름, `inventory_transfer_internal`, 전표 테이블·시퀀스·인덱스 이름이 기존 카탈로그에 없다. 기존 이력 본문에서도 신규 전표 관련 이름을 발견하지 못했다. `auth.uid()`, anon/authenticated/service_role, 선행 3개 테이블의 필요 열과 site 제약은 확인했다.
- **[위험] 간접 충돌:** `inventory_status_phase1`, `inventory_site_scope`, `inventory_site_ulsan_to_workteam`, `inventory_masters_write_authenticated`는 원격 버전이 로컬과 다르지만 선행 구조는 이미 존재한다. 다시 적용하면 마스터·정책·사이트에 영향을 줄 수 있다. `inventory_category_form_fields`는 로컬 단독이나 metadata 추가 구문은 다른 원격 이력에도 있고, `seed_uncategorized_inventory_category`는 운영 단독이다.
- `close_anon_access`, `profiles_guard_privileged_columns` 등 로컬 단독 파일이 있다는 이유만으로 운영의 현재 권한 상태를 판정하지 않는다. 현재 정책과 실제 배포 역할을 별도로 확인한다. 비교표는 이력 증거이며 배포 대기열이 아니다.

## 8. 신규 한 건만 적용하는 권장 절차 — 제안, 미실행

1. 변경 승인 전에는 운영 쓰기를 하지 않는다. 승인 대상은 부록 B 해시와 이름 `inventory_transfers_phase1` 하나로 고정한다. **기존 로컬 폴더를 운영에 일괄 적용하지 않는다.** 기존 이력 삭제·삽입·버전 보정으로 대조 결과를 맞추지 않는다.
2. 운영과 동일한 17.6 스테이징에서 선행 컬럼, `auth.uid()`, RLS, 배포자·함수 소유자·권한을 재현한다. 백업과 복구 절차를 검증하고 부록 B의 객체 충돌·사전검사 및 본 문서 6절의 실제 API COMMIT 시험을 재수행한다. `inventory_transfer_internal`은 Data API 노출 대상에서 제외한다.
3. [Supabase 공식 단건 적용 API](https://supabase.com/docs/reference/api/v1-apply-a-migration) `POST /v1/projects/{ref}/database/migrations`를 우선 검토한다. 본문 `name`과 `query`에 위 이름과 **이번 SQL만** 넣는다. 같은 배포 시도에는 동일한 `Idempotency-Key`를 쓴다. 이력까지 관리하는 이 경로를 일반 SQL 실행과 중복 사용하지 않는다. SQL의 바깥 BEGIN/COMMIT과 실행기의 트랜잭션·이력 기록 경계를 스테이징에서 먼저 확인한다. 실행기가 외부 트랜잭션을 소유한다면 바깥 두 문장만 제외한 배포본을 별도로 검토·해시하고, 실패 시 DDL과 이력이 함께 남지 않는지 검증한다. 확인 전 운영 적용을 중단한다.
4. **버전 주의:** 공식 요청 본문에는 `query`, `name`, `rollback`이 있고 임의 `version` 지정은 문서에서 확인되지 않는다. 따라서 서버가 반드시 `20261217113942`를 기록한다고 가정하지 않는다. 스테이징에서 생성 버전·이름·본문을 조회해 방식부터 확정한다. 동일한 로컬 버전 보존이 필수라면 여기서 중지하고 버전 지정 및 이력 원자 기록을 지원하는 승인된 배포 도구를 별도 검증한다.
5. 운영 승인 시 전용 배포 창에서 다른 마이그레이션을 정지하고, 대상 프로젝트·사전검사·이력 최신값·이름/버전·객체 부재를 다시 확인한 다음 검증된 단건 요청만 1회 전송한다. 응답이 끊기면 재전송 전에 [이력 조회](https://supabase.com/docs/reference/api/v1-list-migration-history)와 카탈로그부터 확인한다. 부분 생성/중복/내용 불일치 시 재실행하지 않는다.
6. 이력이 정확히 1행 증가하고 다른 이력이 그대로인지, 신규 이름 1행과 실제 서버 버전, 저장된 `statements`의 순서·본문, 테이블 2·시퀀스 1·전용 함수 4·트리거 5·인덱스 14, RLS/기본 거부·소유자·기존 재고 집계를 재확인한다. 운영에서는 테스트 전표를 만들지 않는다. 릴리스 기록에 `로컬 버전 ↔ 서버 발급 버전 ↔ SQL 해시`를 남긴다. 버전이 달라지면 해당 전용 배포 원본을 서버 버전 기준으로 별도 관리하고 기존 저장소 파일을 다시 적용 후보로 삼지 않는다. 매핑만으로 기존 CLI 불일치가 해결되지는 않는다.
7. 적용 실패 시 트랜잭션 롤백 여부를 확인한다. 커밋 후에는 쓰기 진입점을 닫고 빈 구조에 한해 별도 승인한 역마이그레이션으로 상세→헤더→시퀀스→함수→전용 스키마 순 제거를 고려한다. 실제 전표가 있으면 DROP으로 재고는 복구되지 않고 이력만 사라진다. 보정 마이그레이션/백업 복원 계획으로 전환한다.

## 9. 격리 시험 성적과 미검증 범위

**[격리 시험]** `@electric-sql/pglite@0.3.14` 내장 PostgreSQL 17.5, 메모리 DB 5개. Storage/시드 전 초기 스키마와 마스터 쓰기·계층·metadata·site·workteam 변경 SQL을 사용했다. `auth.users`, `profiles`, `auth.uid()` 및 역할은 모의 구성이다. 원본은 이전 보고서의 SQL 부록, 변경본은 실제 파일을 사용했다. 모의 역할·함수·데이터는 격리 DB에만 만들었다. 아래는 최종 전체 재실행 결과다.

| 구분 | 실제 검증 결과 |
|---|---|
| 기존 4방향 | 공장 미지정·서로 다른 위치의 3행 반출, 2+1 부분 반납, 다른 팀 재이동, 공장 위치 지정·동일 위치 슬롯 변경 및 역전표 성공. 1차 구간 헤더 9·상세 11 |
| 원본 25개 거부 시험 | 모두 거부. 역수량 오류·재취소·중복 요청·상세 누락·작성자·방향·반납 원천·팀 루트·동일 칸·출발 오류 10, 수량 0/음수/NaN/Infinity 4, JSON·추가 행·행 번호 3, 헤더/상세 UPDATE·DELETE·TRUNCATE 6, 일반 직접 읽기·쓰기 2 |
| 팀 내부 이동 성공 | A 루트→공구함1, 공구함1→공구함2, B 루트→트럭 공구함, 트럭 공구함→박스1, 공구함2 동일 위치 빈 슬롯→`2`, 슬롯 이동의 역전표. 6행 모두 같은 원반출 L 유지. 전체 헤더 15·상세 17 |
| 신규 거부 13개 | 역전표 유형 오류, 다른 원천으로 취소, 이중 취소, 동일 칸, 다른 팀을 내부로 처리, 같은 팀을 팀 간으로 처리, 거짓/NULL 루트, 누락/비반출 원천, 해당 칸과 무관한 원반출, 이미 취소된 도착 기록, 단위 변경. 모두 예상대로 `23514` 또는 `23505` |
| 권한과 커밋 | 원본 정상/누락 두 건 모두 `42501`, 보완 후 정상 커밋·누락 `23514`. `authenticated` 직접 SELECT·INSERT 거부. 세 API 역할의 신규 두 테이블 직접 CRUD/TRUNCATE 보유 역할 수 0 |
| 이력·보존 | KST 첫 번호와 시험 시퀀스 999 다음 1000 확인. 품목·위치 삭제 후 원전표 품명 유지. 합성 이상 재고 3행에서 음수 1, 원문 중복 1그룹, 정규화 중복 1그룹, 검토 행 1을 DDL 전후 동일 검출 |
| 기존 저장 문제 | 작성자/다른 직원 사례 모두 재현. 5.2절 참조 |
| 롤백 및 후속 후보 | 기존 보고서의 빈 구조 제거 순서 성공. 별도 시험에서 후속 유일키·수량·슬롯 후보가 NULL 위치 중복/음수/NaN/앞 공백 4건 거부, 다른 슬롯 허용. 최종 SQL에는 미포함 |

**[미확인]** 단일 연결 메모리 DB이며 운영 17.6의 실제 JWT·PostgREST·배포 실행자·전체 운영 이력 재생·네이티브 동시 접속·부하·자정 경쟁·장애 복구는 미시험이다. SQL 이력의 함수 본문 의미 동일성과 운영 수동 변경, 실제 스테이징의 API 이력 기록 원자성도 미확인이다. 재고 이동 RPC가 없으므로 전표 시험이 실제 수량을 갱신하지 않았다. 팀·회사 수량 불변, 누적 반납 상한, 과다 이동·경쟁 차감·실패 시 재고 복원은 아직 보장하지 않는다.

## 10. 남은 위험과 2차 RPC 인수 조건

**[제안] 다음 조건을 충족하기 전 실제 재고 쓰기 개방을 보류한다.**

1. **명령 계약:** `confirm_inventory_transfer(p_request_id uuid, p_transfer_type text, p_from_scope text, p_from_location_id uuid, p_to_scope text, p_to_location_id uuid, p_lines jsonb, p_memo text)`로 5개 유형을 처리한다. 행별 출발 stock ID, 예상 품목·위치·슬롯·버전, 실제 도착 위치·슬롯, 정밀 수량, 원반출 ID를 받는다. site·팀 루트·사용자·품목·단위·표시 스냅샷·전표번호·요청 해시는 서버에서 확정한다. 반납·취소는 별도 명령으로 목적을 강제한다.
2. **권한:** 실제 등록자·활성 상태·역할·출발 및 도착 소관·하위 위치를 모두 검사한다. 보안 함수는 비노출·고정 search_path·실행 주체 최소화 원칙으로 한다. RPC 호출 권한과 내부 테이블 소유자를 분리 검증하고, 5.4절 직접 쓰기 정책·부여 및 기존 클라이언트를 함께 전환한다. 커밋까지 주체가 유지되는지 시험한다.
3. **멱등성:** 요청 UUID는 최초 전송부터 재시도까지 유지한다. 정규화한 배열·수량·원천·위치·메모를 SHA-256 처리한다. 요청 단위 직렬화 후 같은 사용자·같은 내용만 기존 결과를 재사용하고 그 외 충돌은 거부한다. 재전송이 차감 검증보다 먼저 판별돼야 한다.
4. **재고 키와 데이터:** 현재고는 `inventory_stocks`만 사용한다. 쓰기 전환 창에 이상 데이터 재검토 후 `quantity >= 0 AND quantity < 'Infinity'::numeric`, 슬롯 앞뒤 공백 금지, `UNIQUE NULLS NOT DISTINCT(item_id,location_id,slot_code)` 후보를 적용한다. 위치 삭제 SET NULL에 따른 충돌과 미지정은 품목 소속 한 곳이라는 전제를 먼저 해결한다. 장애 데이터는 자동 정리하지 않는다.
5. **잠금·검증:** 모든 명령이 같은 순서로 요청→원반출/취소 대상→품목·위치 조상→출발·기존 도착 재고를 정렬 잠금한다. 없는 목적지는 품목 단위 잠금과 유일 키로 경합을 제어한다. 동일 출발의 합계·현재 위치·슬롯·단위·재고 버전·사이트·트리를 잠금 뒤 재검사한다. 소수 허용·EA 정수, 최대 행 수, 슬롯 표준을 정한다.
6. **원천별 가용량:** `원반출 × 팀 × 위치 × 슬롯`별 유효 유입−유출을 계산한다. 추적 재고를 원천 없는 일반 반입으로 우회하지 않는다. 혼합 시 명시 배분 또는 합의한 FIFO로 상세 분리, 출발 합과 원천별 잔여 모두 검증한다. 팀 내부 이동은 같은 팀 순변동 0과 원천 유지, 다른 팀 이동은 소관만 갱신한다. 원천 불명분 처리 및 한 전표 한 팀 정책은 승인 전 결정한다.
7. **단일 트랜잭션:** 서버에서 `buildInventoryItemSpecLabel`과 동일한 규격, 상속 폼·버튼·날짜·metadata, 경로, 작성자 표시명을 고정한다. 출발 검사를 위해 헤더→상세 전체를 먼저 쓰고 그 뒤 출발 키별 조건부 차감·도착 키별 합산 증가를 수행한다. 영향 행 수, 품목·단위별 회사 합, 내부 이동의 팀 합, 전표 수량과 실제 증감 일치 확인 후 커밋한다. 실패하면 전부 롤백한다.
8. **반납·취소:** `return_inventory_transfer`는 부분·반복·전량 반납 후 초과를 거부한다. `reverse_inventory_transfer`는 정확한 원본의 전량 역이동이며 하위 이동·반납이 유효하면 역순 처리 전까지 거부한다. 삭제된 원위치·단위 변경은 자동 대체하지 않는다. 과거 전표 UPDATE/DELETE 금지.
9. **결과와 오류:** `transfer_id`, `transfer_no`, `confirmed_at`, `line_count`, `affected_item_ids`, `replayed` 반환. `42501` 권한, `22023` 입력, `23514` 무결성, `23505` 중복 원인을 구분하고 재고 변경/수량 부족/원천 부족/취소 불가/요청 충돌은 명시적 오류로 제공한다. `40001`, `40P01`, 응답 유실만 동일 요청 키로 제한 재시도한다. 클라이언트는 최종 거래 성공 후 양쪽 위치를 갱신한다.
10. **회귀:** 실제 2개 이상 연결에서 중복 확정, 동일 출발 동시 이동, 새 목적지 동시 생성, 반납·취소 경합, 원천 혼합, A/B 오래된 폼 저장, 트리 삭제, 권한별 읽기·쓰기, 단계별 실패 주입, 5방향과 역전표를 검증한다. `MaterialStatusPage`, `InventoryItemSidePanel`, `InventoryLocationView`, `InventoryCategoryView`, `InventoryListView`, `inventoryApi`의 실제 재고 기반 조회·합계와 기본정보 전용 저장을 함께 시험한다.

## 11. 운영 변경 여부

**[운영 확인]** 이번 작업의 원격 DB 명령은 SELECT 및 읽기 전용 CTE뿐이다. 12:50:30 재확인에서 전표 헤더·상세·시퀀스·내부 스키마 모두 없음, 대상 이력 0, 전체 이력 68, 최신 `20261217004734`, 기존 인벤토리 정책 16, 품목/재고/미지정 각 109, 총량 235로 확인했다. 운영 DDL·DML·배포·이력 변경은 없었다. 이는 본 작업의 무변경 근거이며 타 사용자 활동 전체를 감사한 것은 아니다.

## 부록 A. 로컬·운영 이력 전체 비교표

이름은 공통 접미사다. 로컬 경로는 `supabase/migrations/<로컬 버전>_<이름>.sql`. `문장 수 / 해시`는 PostgreSQL 파서의 최상위 문장 수와 정규 텍스트 SHA-256 앞 12자리다. 판정에는 축약 해시를 사용하지 않았다. V1 버전 차이·정규문 동일, V2 버전 차이·구문 동일, S2 버전 동일·구문 동일·텍스트 차이, V3 구문 차이, L 로컬 단독, N 신규 후보, R 운영 단독. 로컬 버전 순 다음 운영 단독 순이다.

| 분류 | 로컬 버전 | 운영 버전 | 이름 | 로컬 문장 수 / 해시 | 운영 문장 수 / 해시 |
|---|---|---|---|---|---|
| L | 20250310000000 | — | `board_comments` | 14 / 0c505d871deb | — |
| L | 20250310100000 | — | `board_comment_update_rpc` | 3 / 83eb5a587b51 | — |
| L | 20250310200000 | — | `board_secret_comments` | 2 / 9978e16553ff | — |
| L | 20250310300000 | — | `board_post_attachments` | 17 / a5041883729a | — |
| L | 20250310400000 | — | `board_attachments_storage_policy` | 2 / 476d0840bfa6 | — |
| L | 20250310500000 | — | `notifications_meta` | 2 / 2c9ad6106273 | — |
| V2 | 20260421120000 | 20260602060054 | `work_log_entries_split_group_id` | 2 / f8c345f4f116 | 2 / f15b738e83b7 |
| L | 20260507120000 | — | `invoice_excel_templates` | 7 / b612ac1b2f3a | — |
| L | 20260508131000 | — | `invoice_drafts` | 13 / 2404732ec7df | — |
| L | 20260509120000 | — | `invoice_drafts_grants` | 2 / 734b9a906404 | — |
| L | 20260518120000 | — | `invoice_drafts_admin_select` | 6 / a729c35ec424 | — |
| V3 | 20260602120000 | 20260602054553 | `restore_work_log_rls_policies` | 55 / c7a5bac48453 | 53 / 51136788263d |
| V3 | 20260602130000 | 20260602055139 | `restore_personal_expense_rls_policies` | 17 / 24a8ea7693a5 | 16 / 383047a2cb75 |
| V2 | 20260602152000 | 20260602061108 | `restore_email_events_rls_policies` | 3 / d3670aed9ba0 | 3 / e40a6a2c2013 |
| V3 | 20260602153500 | 20260602063529 | `restore_core_authenticated_select_policies` | 46 / cba7451aefd6 | 48 / b566fc79baa2 |
| L | 20260619120000 | — | `tbm_participants_admin_sign` | 5 / 3e1378fea6b7 | — |
| V2 | 20260706120000 | 20260706003818 | `work_log_expenses_amount_decimal` | 2 / aa59d0e4beae | 2 / 06f6f2e36d55 |
| V2 | 20260707120000 | 20260707013619 | `work_log_receipt_insert_rls_fix` | 2 / cba1055be2dc | 2 / 682c84bec4cb |
| L | 20260707140000 | — | `report_list_rpc` | 9 / 1edfb1512fd9 | — |
| L | 20260708120000 | — | `invoice_draft_list_group_rpc` | 10 / 69790e38ab60 | — |
| L | 20260708140000 | — | `tbm_list_paging_rpc` | 7 / d83f04e29b7b | — |
| L | 20260708160000 | — | `member_expense_summary_rpc` | 4 / d12afda26de1 | — |
| L | 20260709100000 | — | `report_list_paging_tab_optional` | 4 / fe76546f685d | — |
| L | 20260828130000 | — | `personal_expenses_currency` | 4 / 841ed881db5e | — |
| L | 20260828140000 | — | `member_expense_summary_currency` | 6 / 27d4b7b1d62f | — |
| V1 | 20260922020446 | 20260922020419 | `schedule_content_addressed_tables` | 42 / 8739c82b687e | 42 / 8739c82b687e |
| V3 | 20260922042243 | 20260922042120 | `schedule_save_delete_repack_rpcs` | 8 / f51b80fb37cd | 8 / 66a48fc20349 |
| V1 | 20260929064106 | 20260929064203 | `invoice_draft_group_vessel_from_ship_name` | 7 / 8db4ad040ff3 | 7 / 8db4ad040ff3 |
| V2 | 20260930011000 | 20260930012056 | `material_purchase_approval` | 18 / 4be085d2fe2f | 18 / e045d8ef7c26 |
| V2 | 20260930090500 | 20260930001021 | `material_purchases` | 50 / a487362b3e0b | 50 / 5a43e6a4c409 |
| V1 | 20261001103000 | 20261001012750 | `material_purchase_line_spec_grade` | 4 / c35d8fd5722a | 4 / c35d8fd5722a |
| V1 | 20261001130000 | 20261001040649 | `material_purchase_line_urgent` | 2 / e50d93d980b0 | 2 / e50d93d980b0 |
| V2 | 20261001140000 | 20261001045302 | `material_purchase_purchased` | 2 / 34196612c90e | 2 / 5c72bbf262f7 |
| V2 | 20261001143000 | 20261001051403 | `material_purchase_content_update` | 15 / fcf9b15f6a31 | 15 / 9cdf69bc62aa |
| V3 | 20261006130000 | 20261006045503 | `work_log_editors` | 21 / a927ffff6a03 | 21 / db0d89850517 |
| V2 | 20261006141000 | 20261006052111 | `work_log_editor_counts` | 4 / 24d2614e2066 | 4 / dba48a0315a9 |
| V2 | 20261006143000 | 20261006052429 | `work_log_editor_names` | 4 / 22435dffce7a | 4 / be97af9df4fd |
| V2 | 20261006150000 | 20261006054814 | `work_log_editor_grant_owner_only` | 7 / 3e6845425d70 | 7 / 060b7376f399 |
| V2 | 20261011232951 | 20261011233059 | `work_log_entries_move_via` | 3 / 8b9c3085ce34 | 3 / 45824d23878e |
| V1 | 20261021160000 | 20261021065503 | `schedule_personal_entries` | 12 / 26d151673f78 | 12 / 26d151673f78 |
| V2 | 20261021163000 | 20261021070603 | `schedule_personal_entries_update` | 5 / f803d2fd0c19 | 5 / 186279a3ea4c |
| V1 | 20261023051008 | 20261023051029 | `material_purchases_select_all_authenticated` | 8 / 11447c236337 | 8 / 11447c236337 |
| V1 | 20261023051316 | 20261023051401 | `material_purchases_author_toggle_purchased` | 3 / 15872296a3bf | 3 / 15872296a3bf |
| V1 | 20261023051514 | 20261023051535 | `material_purchases_insert_all_authenticated` | 8 / e5308110800c | 8 / e5308110800c |
| V1 | 20261023051928 | 20261023051951 | `material_purchases_admin_delete_all` | 4 / a7dd50300fe0 | 4 / a7dd50300fe0 |
| V3 | 20261026013818 | 20261026013923 | `inventory_status_phase1` | 71 / 250286181b36 | 66 / 85765798bc48 |
| V1 | 20261026015413 | 20261026015426 | `inventory_masters_write_authenticated` | 4 / 346de3bbc209 | 4 / 346de3bbc209 |
| V2 | 20261026042121 | 20261026042140 | `inventory_categories_hierarchy` | 5 / 9bdbf3602540 | 5 / e02bdf1e38b0 |
| S2 | 20261027010728 | 20261027010728 | `inventory_tool_categories_phase4_schema` | 4 / 686dda245842 | 4 / 62264361e61c |
| V3 | 20261027010952 | 20261027011235 | `inventory_tool_categories_phase4_seed` | 2 / f9b29399469c | 2 / e64f9dc22e4d |
| V2 | 20261027011433 | 20261027011450 | `inventory_tool_categories_under_gonggu` | 1 / 90c86826e322 | 1 / 0becf3e73b96 |
| L | 20261028235425 | — | `inventory_category_form_fields` | 2 / 795455ea37cc | — |
| V1 | 20261029014500 | 20261208013425 | `inventory_items_form_metadata` | 2 / b9ef8219a838 | 2 / b9ef8219a838 |
| V1 | 20261109071533 | 20261109071656 | `schedule_version_cell_merges` | 8 / 65d7763326a7 | 8 / 65d7763326a7 |
| V1 | 20261117012024 | 20261117012058 | `work_log_draft_readable_by_participants` | 5 / 0dae5fa5ce86 | 5 / 0dae5fa5ce86 |
| V1 | 20261117063343 | 20261117063415 | `work_log_select_policy_fix_insert_returning` | 8 / 2530997d24a6 | 8 / 2530997d24a6 |
| V3 | 20261117075548 | 20261117080100 | `schedule_entry_application_material_prep` | 19 / 8e715346bdb9 | 15 / 4a1b6a34908f |
| L | 20261118090000 | — | `work_logs_report_type_support` | 8 / 2958062590ca | — |
| L | 20261119090000 | — | `support_reports_gongmu_only` | 8 / e8dfef068839 | — |
| V1 | 20261203090000 | 20261203000203 | `inventory_site_scope` | 14 / fed1fd2d03ca | 14 / fed1fd2d03ca |
| L | 20261203120000 | — | `save_work_log_rpc` | 4 / 626c367b434b | — |
| V1 | 20261209020000 | 20261209020215 | `inventory_site_ulsan_to_workteam` | 8 / 2777ad92eb6e | 8 / 2777ad92eb6e |
| L | 20261210090000 | — | `corporate_card_expenses` | 55 / 2fe06125bebc | — |
| V1 | 20261215100000 | 20261215003917 | `inventory_measuring_tools_digital_categories` | 1 / 8513470b47be | 1 / 8513470b47be |
| L | 20261215120000 | — | `corporate_card_receipts_r2` | 6 / c3976984dfea | — |
| L | 20261216090000 | — | `login_email_rpc` | 4 / 4235335ed741 | — |
| L | 20261216090100 | — | `close_public_storage_buckets` | 4 / 2f63de57b3e8 | — |
| L | 20261216090200 | — | `close_anon_access` | 11 / cca06ba4fb93 | — |
| L | 20261216090300 | — | `temp_login_columns` | 2 / b03b8c772527 | — |
| L | 20261217090000 | — | `profiles_guard_privileged_columns` | 4 / 91d2c4ebfeff | — |
| V1 | 20261217100000 | 20261217003112 | `inventory_category_additions_insert_only` | 5 / 5483d12cf8e0 | 5 / 5483d12cf8e0 |
| V1 | 20261217110000 | 20261217004734 | `inventory_category_hashtags_merge` | 3 / 9b735fb60f3a | 3 / 9b735fb60f3a |
| N | 20261217113942 | — | `inventory_transfers_phase1` | 37 / 1dadb16906ec | — |
| R | — | 20260123 | `add_vacations_admin_update_policy` | — | 1 / 13ec14839778 |
| R | — | 20260126 | `create_vehicles_table` | — | 6 / 99e9df8a2af1 |
| R | — | 20260127 | `add_engine_oil_km` | — | 1 / 7894e07c6170 |
| R | — | 20260128 | `create_tbm_tables` | — | 12 / b29ac134a123 |
| R | — | 20260129 | `add_tbm_line_name` | — | 1 / f58f53f4e8cf |
| R | — | 20260129000100 | `notify_email_on_insert` | — | 8 / 100a306b13a6 |
| R | — | 20260206000000 | `email_recipients_and_triggers` | — | 5 / 2a4f4fab1742 |
| R | — | 20260206100000 | `skip_email_when_work_log_draft_or_child_of_draft` | — | 1 / d7e57c9f9d76 |
| R | — | 20260206110000 | `fix_draft_to_submit_always_send_email` | — | 1 / 5c2a1ac1152e |
| R | — | 20260206120000 | `notify_email_minimal_payload` | — | 1 / c33ecbe8926b |
| R | — | 20260209100000 | `notify_email_only_from_work_logs` | — | 1 / 62b7d5b7d190 |
| R | — | 20260209130000 | `enable_child_worklog_notifications` | — | 1 / 0b7ddab26169 |
| R | — | 20260209133000 | `worklog_email_throttle` | — | 2 / 3fb6b76f18e9 |
| R | — | 20260209140000 | `disable_child_worklog_notifications` | — | 1 / b2575a4183a0 |
| R | — | 20260211044239 | `fix_notify_email_trigger_is_draft_vacations` | — | 1 / b2e8a8524f61 |
| R | — | 20260213010358 | `create_board_posts_and_reads` | — | 14 / 47a700c01064 |
| R | — | 20260218232536 | `add_board_votes` | — | 6 / 897a5ea54d3b |
| R | — | 20260218234215 | `board_votes_allow_multiple` | — | 2 / 40a15e8890a4 |
| R | — | 20260219021034 | `storage_board_option_images_rls` | — | 2 / 3a7844555d4f |
| R | — | 20260223043743 | `add_signature_fields_to_profiles` | — | 1 / bed0b5124a96 |
| R | — | 20260223045506 | `add_signatures_bucket_policies` | — | 4 / d30a3bd5ff35 |
| R | — | 20260223062327 | `add_current_km_to_vehicles` | — | 1 / 37676d938f41 |
| R | — | 20260310022527 | `add_currency_to_work_log_expenses` | — | 1 / fcf4a42ae700 |
| R | — | 20260922042151 | `schedule_rpc_fix_repack_and_next_label` | — | 2 / 648724d4c01d |
| R | — | 20261209010738 | `seed_uncategorized_inventory_category` | — | 2 / 2e9cd8c0d1bf |

## 부록 B. 최종 미적용 SQL 전체

파일: `supabase/migrations/20261217113942_inventory_transfers_phase1.sql` · 원본 파일 SHA-256:

`6f3d5a0d8cdb8c4bb921d98a0ef1a99df41fec2a4661a3a8a4bf31f87fe6b7d7`

```sql
-- 확정 전표 전용. 기존 재고/마스터/정책 변경 및 이동 RPC 없음.
-- 한 트랜잭션에서 헤더 → 모든 상세 → (2차 RPC에서) 재고 변경 순으로 기록.
-- 충돌 시 기존 객체를 덮어쓰거나 건너뛰지 않고 실패한다.
BEGIN;

CREATE SCHEMA inventory_transfer_internal;
REVOKE ALL ON SCHEMA inventory_transfer_internal FROM PUBLIC, anon, authenticated, service_role;

-- 일련번호는 날짜가 바뀌어도 초기화하지 않는다. 롤백 시 결번 허용.
CREATE SEQUENCE public.inventory_transfer_no_seq AS bigint NO CYCLE;
REVOKE ALL ON SEQUENCE public.inventory_transfer_no_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.inventory_transfers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_no text NOT NULL UNIQUE,
    request_id uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    transfer_type text NOT NULL,
    purpose text NOT NULL DEFAULT 'move' CHECK (purpose IN ('move', 'return', 'reversal')),
    status text NOT NULL DEFAULT 'confirmed' CHECK (status = 'confirmed'),
    from_site text NOT NULL,
    to_site text NOT NULL,
    from_scope text NOT NULL CHECK (from_scope IN ('site', 'location', 'unlocated')),
    to_scope text NOT NULL CHECK (to_scope IN ('site', 'location', 'unlocated')),
    from_location_id uuid,
    to_location_id uuid,
    from_label text NOT NULL CHECK (btrim(from_label) <> ''),
    to_label text NOT NULL CHECK (btrim(to_label) <> ''),
    line_count integer NOT NULL CHECK (line_count > 0),
    created_by uuid NOT NULL DEFAULT auth.uid(),
    created_by_name text NOT NULL CHECK (btrim(created_by_name) <> ''),
    memo text NOT NULL DEFAULT '',
    reversed_transfer_id uuid UNIQUE REFERENCES public.inventory_transfers(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    confirmed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT transfer_route CHECK (
        (transfer_type, from_site, to_site) IN (
            ('dispatch', 'factory', 'workteam'),
            ('inbound', 'workteam', 'factory'),
            ('team_transfer', 'workteam', 'workteam'),
            ('team_relocation', 'workteam', 'workteam'),
            ('relocation', 'factory', 'factory')
        )
    ),
    CONSTRAINT transfer_scopes CHECK (
        (from_scope = 'location') = (from_location_id IS NOT NULL)
        AND (to_scope = 'location') = (to_location_id IS NOT NULL)
        AND (from_scope <> 'unlocated' OR from_site = 'factory')
        AND (to_scope <> 'unlocated' OR to_site = 'factory')
    ),
    CONSTRAINT transfer_purpose CHECK (
        (purpose <> 'return' OR transfer_type = 'inbound')
        AND (purpose = 'reversal') = (reversed_transfer_id IS NOT NULL)
        AND reversed_transfer_id IS DISTINCT FROM id
    )
);

CREATE TABLE public.inventory_transfer_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_id uuid NOT NULL REFERENCES public.inventory_transfers(id) ON DELETE RESTRICT,
    line_no integer NOT NULL CHECK (line_no > 0),
    item_id uuid NOT NULL,
    from_stock_id uuid NOT NULL,
    from_location_id uuid,
    to_location_id uuid,
    from_team_id uuid,
    to_team_id uuid,
    from_path text NOT NULL CHECK (btrim(from_path) <> ''),
    to_path text NOT NULL CHECK (btrim(to_path) <> ''),
    from_slot_code text NOT NULL DEFAULT '',
    to_slot_code text NOT NULL DEFAULT '',
    quantity numeric NOT NULL CHECK (quantity > 0 AND quantity < 'Infinity'::numeric),
    item_name text NOT NULL CHECK (btrim(item_name) <> ''),
    item_spec text NOT NULL,
    unit text NOT NULL CHECK (btrim(unit) <> ''),
    item_snapshot jsonb NOT NULL,
    original_line_id uuid REFERENCES public.inventory_transfer_items(id) ON DELETE RESTRICT,
    reversed_line_id uuid UNIQUE REFERENCES public.inventory_transfer_items(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (transfer_id, line_no),
    CONSTRAINT line_distinct_refs CHECK (
        original_line_id IS DISTINCT FROM id AND reversed_line_id IS DISTINCT FROM id
    ),
    CONSTRAINT line_slots CHECK (
        from_slot_code !~ '^[[:space:]]|[[:space:]]$'
        AND to_slot_code !~ '^[[:space:]]|[[:space:]]$'
    ),
    CONSTRAINT line_changed CHECK (
        from_location_id IS DISTINCT FROM to_location_id OR from_slot_code <> to_slot_code
    ),
    CONSTRAINT line_snapshot CHECK (
        jsonb_typeof(item_snapshot) = 'object'
        AND item_snapshot ?& ARRAY['raw_spec', 'metadata', 'fields', 'button_groups']
        AND jsonb_typeof(item_snapshot->'raw_spec') = 'string'
        AND jsonb_typeof(item_snapshot->'metadata') = 'object'
        AND jsonb_typeof(item_snapshot->'fields') = 'array'
        AND jsonb_typeof(item_snapshot->'button_groups') = 'array'
    )
);

COMMENT ON TABLE public.inventory_transfers IS '확정 전표. 취소는 별도 reversal, 반납은 별도 return.';
COMMENT ON COLUMN public.inventory_transfers.transfer_type IS 'team_transfer: 다른 작업팀으로 이동. team_relocation: 같은 작업팀 내 위치 또는 슬롯 변경.';
COMMENT ON COLUMN public.inventory_transfers.request_hash IS '서버 정규화 요청의 SHA-256. 재시도 시 등록자도 별도 대조.';
COMMENT ON COLUMN public.inventory_transfers.from_scope IS 'site=조회 범위, unlocated=실제 미지정, location=단일 위치';
COMMENT ON COLUMN public.inventory_transfers.to_scope IS '역전표는 원전표의 여러 출발지로 복귀 가능';
COMMENT ON TABLE public.inventory_transfer_items IS '품목·위치·팀 루트·재고 UUID는 당시 값. 마스터 삭제와 독립된 불변 기록.';
COMMENT ON COLUMN public.inventory_transfer_items.item_spec IS '당시 해석 완료한 표시 규격. 현재 카테고리에서 재계산하지 않음.';
COMMENT ON COLUMN public.inventory_transfer_items.original_line_id IS '최초 반출 상세. 다른 원반출분을 합쳐 보낼 때에도 원반출별 행 분리.';
COMMENT ON COLUMN public.inventory_transfer_items.reversed_line_id IS '취소 대상 직전 상세. 원반출 추적용 original_line_id와 별개.';

CREATE INDEX transfers_confirmed_idx ON public.inventory_transfers (confirmed_at DESC, id DESC);
CREATE INDEX transfers_creator_idx ON public.inventory_transfers (created_by, confirmed_at DESC);
CREATE INDEX transfers_route_idx ON public.inventory_transfers (transfer_type, confirmed_at DESC);
CREATE INDEX transfer_lines_item_idx ON public.inventory_transfer_items (item_id, created_at DESC);
CREATE INDEX transfer_lines_source_idx ON public.inventory_transfer_items (from_location_id, created_at DESC);
CREATE INDEX transfer_lines_target_idx ON public.inventory_transfer_items (to_location_id, created_at DESC);
CREATE INDEX transfer_lines_origin_idx ON public.inventory_transfer_items (original_line_id)
    WHERE original_line_id IS NOT NULL;

ALTER TABLE public.inventory_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transfer_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_transfers, public.inventory_transfer_items
    FROM PUBLIC, anon, authenticated, service_role;
-- 직접 조회도 기본 거부. COMMIT 시점의 상세 수 검사만 비공개 definer로 실행.

CREATE FUNCTION inventory_transfer_internal.issue_header() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    serial_text text;
BEGIN
    IF auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'transfer actor mismatch' USING ERRCODE = '42501';
    END IF;
    IF NEW.reversed_transfer_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.inventory_transfers t
        WHERE t.id = NEW.reversed_transfer_id AND t.purpose <> 'reversal'
          AND t.from_site = NEW.to_site AND t.to_site = NEW.from_site
          AND (t.from_site <> t.to_site OR t.transfer_type = NEW.transfer_type)
          AND t.line_count = NEW.line_count
    ) THEN
        RAISE EXCEPTION 'invalid reversal header' USING ERRCODE = '23514';
    END IF;
    NEW.confirmed_at := statement_timestamp();
    serial_text := nextval('public.inventory_transfer_no_seq'::regclass)::text;
    NEW.transfer_no := 'TR-' || to_char(NEW.confirmed_at AT TIME ZONE 'Asia/Seoul', 'YYYYMMDD')
        || '-' || lpad(serial_text, greatest(3, length(serial_text)), '0');
    RETURN NEW;
END;
$$;

-- 마스터에 영구 FK를 걸지 않고 기록 시점에 실제 키 및 사이트를 확인한다.
-- 2차 RPC가 먼저 재고를 잠그고 표시값·가용량·반납 누계를 검증해야 한다.
CREATE FUNCTION inventory_transfer_internal.check_line() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    h public.inventory_transfers%ROWTYPE;
BEGIN
    SELECT * INTO STRICT h FROM public.inventory_transfers WHERE id = NEW.transfer_id;
    IF NEW.line_no > h.line_count
       OR (h.from_scope <> 'site' AND NEW.from_location_id IS DISTINCT FROM h.from_location_id)
       OR (h.to_scope <> 'site' AND NEW.to_location_id IS DISTINCT FROM h.to_location_id)
       OR (h.from_site = 'workteam') <> (NEW.from_team_id IS NOT NULL)
       OR (h.to_site = 'workteam') <> (NEW.to_team_id IS NOT NULL)
       OR (h.transfer_type = 'team_transfer' AND NEW.from_team_id = NEW.to_team_id)
       OR (h.transfer_type = 'team_relocation' AND NEW.from_team_id IS DISTINCT FROM NEW.to_team_id)
    THEN
        RAISE EXCEPTION 'line outside header scope' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.inventory_stocks s
        JOIN public.inventory_items i ON i.id = s.item_id
        LEFT JOIN public.inventory_locations l ON l.id = s.location_id
        WHERE s.id = NEW.from_stock_id AND s.item_id = NEW.item_id
          AND s.location_id IS NOT DISTINCT FROM NEW.from_location_id
          AND s.slot_code = NEW.from_slot_code
          AND CASE WHEN s.location_id IS NULL THEN i.site ELSE l.site END = h.from_site
          AND (s.location_id IS NOT NULL OR h.from_site = 'factory')
          AND (NEW.to_location_id IS NOT NULL OR i.site = 'factory')
    ) OR (NEW.to_location_id IS NULL AND h.to_site <> 'factory')
      OR (NEW.to_location_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.inventory_locations l
          WHERE l.id = NEW.to_location_id AND l.site = h.to_site
      )) THEN
        RAISE EXCEPTION 'invalid stock or endpoint' USING ERRCODE = '23514';
    END IF;
    -- 팀은 org 이름이 아니라 workteam 위치 트리의 루트 UUID다.
    -- UNION으로 잘못된 순환 트리도 유한하게 검사한다.
    IF EXISTS (
        WITH RECURSIVE endpoints(loc, root) AS (
            VALUES (NEW.from_location_id, NEW.from_team_id), (NEW.to_location_id, NEW.to_team_id)
        ), ancestors(loc, id, parent_id) AS (
            SELECT e.loc, l.id, l.parent_id FROM endpoints e
            JOIN public.inventory_locations l ON l.id = e.loc
            WHERE e.root IS NOT NULL AND l.site = 'workteam'
            UNION
            SELECT a.loc, p.id, p.parent_id FROM ancestors a
            JOIN public.inventory_locations p ON p.id = a.parent_id WHERE p.site = 'workteam'
        )
        SELECT 1 FROM endpoints e WHERE e.root IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM ancestors a WHERE a.loc = e.loc AND a.id = e.root AND a.parent_id IS NULL
        )
    ) THEN
        RAISE EXCEPTION 'invalid team root' USING ERRCODE = '23514';
    END IF;
    IF ((h.purpose = 'return' OR h.transfer_type = 'team_relocation') AND NEW.original_line_id IS NULL)
       OR (h.purpose = 'move' AND h.transfer_type NOT IN ('team_transfer', 'team_relocation')
           AND NEW.original_line_id IS NOT NULL)
       OR (NEW.original_line_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_transfer_items d
            JOIN public.inventory_transfers t ON t.id = d.transfer_id
            WHERE d.id = NEW.original_line_id AND d.item_id = NEW.item_id
              AND t.transfer_type = 'dispatch' AND t.purpose = 'move'
              AND (h.transfer_type <> 'team_relocation' OR (
                  d.unit = NEW.unit AND NOT EXISTS (
                      SELECT 1 FROM public.inventory_transfers rev WHERE rev.reversed_transfer_id = t.id
                  )
              ))
       )) THEN
        RAISE EXCEPTION 'invalid dispatch origin' USING ERRCODE = '23514';
    END IF;
    -- 같은 품목의 다른 원반출을 잘못 연결하지 않도록 출발 칸까지 이어지는
    -- 유효한 도착 기록을 요구한다. 원천별 잔량과 경합 검사는 2차 RPC의 책임.
    -- 역전표는 아래에서 취소 대상 행과 정확히 대조한다.
    IF h.transfer_type = 'team_relocation' AND h.purpose = 'move' AND NOT EXISTS (
        SELECT 1 FROM public.inventory_transfer_items d
        JOIN public.inventory_transfers t ON t.id = d.transfer_id
        WHERE (d.id = NEW.original_line_id OR d.original_line_id = NEW.original_line_id)
          AND t.id <> h.id AND t.purpose = 'move'
          AND t.transfer_type IN ('dispatch', 'team_transfer', 'team_relocation')
          AND d.item_id = NEW.item_id AND d.unit = NEW.unit
          AND d.to_team_id = NEW.from_team_id AND d.to_location_id = NEW.from_location_id
          AND d.to_slot_code = NEW.from_slot_code
          AND NOT EXISTS (
              SELECT 1 FROM public.inventory_transfers rev WHERE rev.reversed_transfer_id = t.id
          )
    ) THEN
        RAISE EXCEPTION 'no dispatch history for source bin' USING ERRCODE = '23514';
    END IF;
    IF (h.purpose = 'reversal') <> (NEW.reversed_line_id IS NOT NULL)
       OR (NEW.reversed_line_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_transfer_items d
            WHERE d.id = NEW.reversed_line_id AND d.transfer_id = h.reversed_transfer_id
              AND d.item_id = NEW.item_id AND d.quantity = NEW.quantity AND d.unit = NEW.unit
              AND d.original_line_id IS NOT DISTINCT FROM NEW.original_line_id
              AND d.from_location_id IS NOT DISTINCT FROM NEW.to_location_id
              AND d.to_location_id IS NOT DISTINCT FROM NEW.from_location_id
              AND d.from_team_id IS NOT DISTINCT FROM NEW.to_team_id
              AND d.to_team_id IS NOT DISTINCT FROM NEW.from_team_id
              AND d.from_slot_code = NEW.to_slot_code AND d.to_slot_code = NEW.from_slot_code
       )) THEN
        RAISE EXCEPTION 'invalid reversal line' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

-- 1..line_count 유일 + 상한 + 커밋 시 개수 일치: 확정 후 상세 추가도 불가.
-- 지연 트리거는 쓰기 RPC가 반환된 뒤 호출자 권한으로 발화할 수 있다.
-- 테이블 소유자의 고정 SELECT 하나만 허용하며 API 역할에 직접 권한을 주지 않는다.
CREATE FUNCTION inventory_transfer_internal.check_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_RELID <> 'public.inventory_transfers'::regclass OR TG_OP <> 'INSERT'
       OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW'
       OR auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'invalid transfer completion context' USING ERRCODE = '42501';
    END IF;
    IF NEW.line_count <> (SELECT count(*) FROM public.inventory_transfer_items
                          WHERE transfer_id = NEW.id) THEN
        RAISE EXCEPTION 'incomplete transfer' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION inventory_transfer_internal.reject_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'confirmed transfer history is immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER transfer_issue BEFORE INSERT ON public.inventory_transfers
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.issue_header();
CREATE TRIGGER transfer_validate_line BEFORE INSERT ON public.inventory_transfer_items
    FOR EACH ROW EXECUTE FUNCTION inventory_transfer_internal.check_line();
CREATE CONSTRAINT TRIGGER transfer_complete AFTER INSERT ON public.inventory_transfers
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    EXECUTE FUNCTION inventory_transfer_internal.check_complete();
CREATE TRIGGER transfers_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.inventory_transfers
    FOR EACH STATEMENT EXECUTE FUNCTION inventory_transfer_internal.reject_change();
CREATE TRIGGER transfer_lines_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.inventory_transfer_items
    FOR EACH STATEMENT EXECUTE FUNCTION inventory_transfer_internal.reject_change();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA inventory_transfer_internal
    FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
```

