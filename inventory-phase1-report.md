# RTB 공구·자재현황 — 이동전표 1차 설계 및 검증 보고서

2026-12-17 KST · **검토용 / 운영 미적용** · 운영 PostgreSQL 17.6 · 격리 시험 PostgreSQL 17.5

**결론:** 현재고는 `inventory_stocks`에만 둔다. 한 번의 확정은 전표 1건과 실제 출발 재고별 상세 N건이다. 전표는 변경하지 않고 반납·취소도 새 전표로 기록한다. 1차 SQL은 이 기록 구조만 만든다. **이 SQL만 적용해도 재고가 자동 이동하거나, 기존 직접 수정이 차단되거나, 이력이 소급 생성되지는 않는다.**

표기: **[확인]** 운영 SELECT 또는 저장소에서 관찰한 사실, **[작성]** 신규 SQL에 반영한 설계, **[시험]** 임시 DB에서 실행한 결과, **[제안]** 별도 승인·구현이 필요한 후속 작업, **[미검증]** 이번 결과로 보장하지 못하는 사항. 시간대는 별도 표기 없으면 한국시간이다.

## 1. 목적과 완료 범위

**[작성]** PC·모바일이 공통으로 사용할 다중 품목·다중 출발 전표 구조, 중복 요청 키, 역전표·원반출 추적, 표시 정보 보존, 이력 보호, 읽기 전용 점검 SQL을 작성했다. 장바구니는 확정 전 사용자 입력이며 이 단계에서는 DB에 임시 전표를 저장하지 않는다. 출발지가 다른 3개 품목을 한 팀에 보내면 헤더 1건, 상세 3건이다. 한 품목도 출발 재고나 반출 원천이 다르면 여러 행이다.

**[확인]** 기존 분석서부터 읽고 원격 카탈로그·집계·로컬 SQL·TS 소스를 다시 확인했다. 기존 테이블·데이터·구매 업무·API·UI·기존 마이그레이션은 수정하지 않았다. 운영 적용, 재고 이동 RPC, 구매입고/소모/폐기/분실/조정, Git 커밋·푸시는 범위 밖이다.

## 2. 산출물과 변경 경로

**[작성]** 신규 파일은 다음 세 개뿐이다. 부록 A와 B는 별도 SQL 파일의 전문이다.

- `C:\project\rtb-system-frontend\supabase\migrations\20261217113942_inventory_transfers_phase1.sql` — 앞으로 적용할 1차 DDL. CLI가 만든 빈 파일의 UTC 시각을 같은 시점의 KST로 맞춰 기존 로컬 최신 버전 `20261217110000` 뒤에 배치했다.
- `C:\project\rtb-system-frontend\inventory-phase1-precheck.sql` — `WITH RECURSIVE ... SELECT` 한 문장. 운영에서 허용된 읽기 전용 점검.
- `C:\project\rtb-system-frontend\inventory-phase1-report.md` — 이 문서.

기존 `inventory-system-analysis.md`는 근거 문서로만 사용했다. 이번 작업 이전부터 존재하던 변경 파일은 결과물에 포함하지 않는다.

## 3. 실제 확인한 기존 DB 구조와 근거

**[확인]** Supabase `RTB-System`의 `pg_class`, `pg_attribute`, `pg_constraint`, `pg_indexes`, `pg_trigger`, `pg_proc`, `pg_policies`, `information_schema`와 마이그레이션 이력을 읽었다. 핵심 5개는 모두 `public`의 일반 테이블이며 UUID `id` PK와 `created_at timestamptz`가 있다. 사진을 제외하면 `updated_at timestamptz`도 있다. 아래 `?`는 NULL 허용이다.

| 테이블 | 공통 컬럼 외 실제 컬럼 | 주요 제약·인덱스 |
|---|---|---|
| `inventory_categories` | `name text`, `sort_order integer`, `is_active boolean`, `parent_id uuid?`, `metadata jsonb` | 부모 인덱스, 부모(NULL은 영 UUID로 대체)와 소문자 이름의 유니크 인덱스 |
| `inventory_locations` | `parent_id uuid?`, `name text`, `kind text`, `sort_order integer`, `site text` | 부모·site 인덱스, kind와 site CHECK |
| `inventory_items` | `name text`, `spec text`, `category_id uuid?`, `unit text`, `min_quantity numeric`, `note text`, `created_by uuid?`, `site text`, `metadata jsonb` | category_id, name, site, updated_at DESC 인덱스, site CHECK |
| `inventory_stocks` | `item_id uuid`, `location_id uuid?`, `slot_code text`, `quantity numeric` | item_id, location_id 각각 인덱스. **site·잔량 CHECK·보관키 UNIQUE 없음** |
| `inventory_item_photos` | `item_id uuid`, `storage_path text`, `file_name text`, `content_type text`, `sort_order integer` | item_id 인덱스. 파일 자체는 경로로 연결 |

`site` 허용값은 `factory`, `workteam`, 기본값 `factory`. `kind`는 `zone`, `shelf`, `other`. 재고는 슬롯 기본 `''`, 수량 기본 `0`, 고정 소수 자릿수 없는 `numeric`이다. 5개 모두 RLS 활성, 사용자 정의 테이블 트리거 0개. `public.inventory_*` 함수 7개는 카테고리 경로·추가·시드·해시태그용이며 이동 처리가 아니다.

**기존 문서 정정:** `pg_constraint`에서 `inventory_items.created_by → auth.users(id) ON DELETE SET NULL`을 확인했다. 이전 문서의 “원격 FK 없음”은 맞지 않는다. 참조 양쪽을 `public`으로 한정한 조인은 `auth` 쪽을 누락할 수 있다. 품목과 위치 사이에도 직접 FK는 없고 반드시 재고 행을 거친다.

로컬 기준 `supabase/migrations/`의 근거:

- `20261026013818_inventory_status_phase1.sql` — 5개 테이블, FK, 인덱스, 초기 정책·사진 버킷.
- `20261026015413_inventory_masters_write_authenticated.sql` — 두 마스터의 쓰기 정책 수정.
- `20261026042121_inventory_categories_hierarchy.sql`, `20261027010728_inventory_tool_categories_phase4_schema.sql`, `20261029014500_inventory_items_form_metadata.sql` — 트리와 JSON 확장.
- `20261203090000_inventory_site_scope.sql`, `20261209020000_inventory_site_ulsan_to_workteam.sql` — 사이트 도입과 명칭 변경. 카테고리 추가·해시태그 마이그레이션에는 의존하지 않는다.

## 4. 운영 데이터 재조회

**[확인]** 부록 B 실행 시각 11:40:23 및 11:42:52. 아래 수치는 두 조회에서 동일했다. UUID나 개인 프로필 행은 보고서에 옮기지 않았다.

| 지표 | 값 |
|---|---:|
| 카테고리 / 위치 / 품목 사진 메타 행 | 886 / 19 / 7 |
| 품목 / 재고 행 / 재고가 없는 품목 / 재고 2행 이상 품목 | 109 / 109 / 0 / 0 |
| 공장 소속·위치 미지정 | 109행, 109품목, **235 EA** |
| 위치 지정 / 작업팀 미지정 / 빈 문자열 외 슬롯 | 0 / 0 / 0 |
| 음수 / 0 / 비유한 수량 | 0 / 0 / 0 |
| 원문 중복 키 / 공백 정리 후 중복 키 / 검토 대상 재고 행 | 0 / 0 / 0 |
| 품목·위치 site 차이 / 부모·자식 site 차이 / 루트에서 도달 불가 위치 | 0 / 0 / 0 |

109는 개수가 아니라 품목 수이다. 합계는 현재 단위가 모두 EA여서 가능하며 향후에는 서로 다른 단위를 합산하지 않는다. 위치 지정 건이 없어 site 차이 0건은 분산 재고가 실사용 검증됐다는 의미가 아니다. 현재 행을 임의 할당·병합·삭제하지 않았다.

## 5. 신규 테이블과 기록 단위

**[작성]** `public.inventory_transfers`는 확정 요청과 방향·대표 범위·작성자를 보존한다. `public.inventory_transfer_items`는 실제 재고 UUID와 양 끝의 위치·슬롯·수량, 당시 표시값을 보존한다. 한 전표에는 한 방향의 site 조합만 허용한다. 반대 방향이 섞이면 다른 전표다. `transfer_type`은 물리적 방향, `purpose`는 업무 의미, `status`는 기록 상태다. 전표 취소 여부는 원본 상태를 고치는 대신 연결된 역전표 존재로 판정한다.

초안 보완: 범위와 실재고를 구분하는 `*_scope`, 경로/팀 루트, `from_stock_id`, `line_no`와 `line_count`, `request_hash`, `purpose`, `reversed_line_id`, 표시값과 원자료를 분리한 `item_snapshot`을 추가했다. 현재고 복제 테이블·별도 팀 테이블은 없다. 채번은 테이블이 아닌 시퀀스다.

## 6. 신규 전체 컬럼 사전

**[작성]** `—`는 DEFAULT 없음. NULL 허용 필드는 생략 시 NULL. `timestamptz`는 절대 시각을 저장하고 조회·채번에 KST를 사용한다. 변경이 없는 확정 기록이라 `updated_at`은 최초 기록 시각으로 유지한다.

### 6.1 `public.inventory_transfers` (23열)

| 컬럼 | 타입 | 기본값 | NULL 허용 | 의미 |
|---|---|---|---|---|
| `id` | uuid | `gen_random_uuid()` | 아니오 | PK |
| `transfer_no` | text | —, INSERT 트리거 발급 | 아니오 | 사람이 읽는 유일 번호 |
| `request_id` | uuid | — | 아니오 | 재시도해도 유지할 전역 유일 요청 키 |
| `request_hash` | bytea | — | 아니오 | 서버 계산 SHA-256 32바이트, 내용 비교용 |
| `transfer_type` | text | — | 아니오 | dispatch / inbound / team_transfer / relocation |
| `purpose` | text | `'move'` | 아니오 | move / return / reversal |
| `status` | text | `'confirmed'` | 아니오 | 현재는 확정만 |
| `from_site` | text | — | 아니오 | 출발 site |
| `to_site` | text | — | 아니오 | 도착 site |
| `from_scope` | text | — | 아니오 | site / location / unlocated |
| `to_scope` | text | — | 아니오 | 같은 세 값. 역전표의 다중 도착도 지원 |
| `from_location_id` | uuid | — | 예 | 단일 출발 위치일 때만 당시 UUID |
| `to_location_id` | uuid | — | 예 | 단일 도착 위치일 때만 당시 UUID |
| `from_label` | text | — | 아니오 | 예: 공장 전체 |
| `to_label` | text | — | 아니오 | 예: 안재훈 팀 |
| `line_count` | integer | — | 아니오 | 원천별 분해 후 최종 행 수 |
| `created_by` | uuid | `auth.uid()` | 아니오 | 요청한 실제 인증 주체 UUID |
| `created_by_name` | text | — | 아니오 | 당시 표시명 |
| `memo` | text | `''` | 아니오 | 사유·비고 |
| `reversed_transfer_id` | uuid | — | 예 | 취소하는 원전표 FK |
| `created_at` | timestamptz | `statement_timestamp()` | 아니오 | 헤더 생성 |
| `updated_at` | timestamptz | `statement_timestamp()` | 아니오 | 최초 기록 |
| `confirmed_at` | timestamptz | `statement_timestamp()` | 아니오 | 트리거가 헤더 입력 문장의 시각으로 강제 |

### 6.2 `public.inventory_transfer_items` (22열)

| 컬럼 | 타입 | 기본값 | NULL 허용 | 의미 |
|---|---|---|---|---|
| `id` | uuid | `gen_random_uuid()` | 아니오 | 상세 PK |
| `transfer_id` | uuid | — | 아니오 | 헤더 FK |
| `line_no` | integer | — | 아니오 | 전표 내 1부터 시작하는 번호 |
| `item_id` | uuid | — | 아니오 | 당시 품목 UUID |
| `from_stock_id` | uuid | — | 아니오 | 차감 직전 재고 UUID |
| `from_location_id` | uuid | — | 예 | 실제 출발 위치, NULL은 미지정 |
| `to_location_id` | uuid | — | 예 | 실제 도착 위치, NULL은 미지정 |
| `from_team_id` | uuid | — | 예 | 출발 작업팀 위치 트리의 루트 UUID |
| `to_team_id` | uuid | — | 예 | 도착 작업팀 위치 트리의 루트 UUID |
| `from_path` | text | — | 아니오 | 당시 출발 site와 전체 경로 또는 미지정 표시 |
| `to_path` | text | — | 아니오 | 당시 도착 site와 전체 경로 또는 미지정 표시 |
| `from_slot_code` | text | `''` | 아니오 | 출발 칸 |
| `to_slot_code` | text | `''` | 아니오 | 도착 칸 |
| `quantity` | numeric | — | 아니오 | 유한 양수 |
| `item_name` | text | — | 아니오 | 당시 품명 |
| `item_spec` | text | — | 아니오 | 최종 표시 규격, 규격이 없으면 `''` |
| `unit` | text | — | 아니오 | 당시 단위 |
| `item_snapshot` | jsonb | — | 아니오 | 원문 규격·폼 값·해석 기준 |
| `original_line_id` | uuid | — | 예 | 최초 반출 상세 FK, 여러 차례 참조 가능 |
| `reversed_line_id` | uuid | — | 예 | 취소할 직전 상세 FK, 한 번만 참조 |
| `created_at` | timestamptz | `statement_timestamp()` | 아니오 | 상세 생성 |
| `updated_at` | timestamptz | `statement_timestamp()` | 아니오 | 최초 기록 |

## 7. 신규 제약·인덱스·트리거 전체 목록

**[작성]** NOT NULL은 6절과 같다. 자동 인덱스는 제약 이름과 동일하다. 일반 인덱스는 B-tree. FK 삭제 동작은 11절 참조.

**헤더: PK 1, UNIQUE 3, FK 1, CHECK 12, 지연 제약 트리거 1.**

- `inventory_transfers_pkey(id)`, `inventory_transfers_transfer_no_key(transfer_no)`, `inventory_transfers_request_id_key(request_id)`, `inventory_transfers_reversed_transfer_id_key(reversed_transfer_id)`. NULL 역참조는 여러 개 가능.
- `inventory_transfers_reversed_transfer_id_fkey`: `reversed_transfer_id → inventory_transfers.id`.
- 단일 열 CHECK 9개(`inventory_transfers_<컬럼명>_check`): `request_hash` 32바이트, `purpose` 3종, `status` confirmed, `from_scope`·`to_scope` 각 3종, `from_label`·`to_label`·`created_by_name` 각 `btrim` 후 비어 있지 않음, `line_count > 0`. 복합 CHECK는 아래와 같다.
- `transfer_route`: `dispatch` 공장→작업팀, `inbound` 작업팀→공장, `team_transfer` 작업팀→작업팀, `relocation` 공장→공장만 허용. 두 site의 허용값도 제한한다.
- `transfer_scopes`: 양쪽 모두 `location`일 때만 대표 ID 필수, 다른 경우 NULL. `unlocated`는 공장만 허용.
- `transfer_purpose`: return은 inbound만, reversal일 때만 원전표 필수, 자기 자신 취소 금지.
- 일반 인덱스 `transfers_confirmed_idx(confirmed_at DESC, id DESC)` 기간·키셋 페이징, `transfers_creator_idx(created_by, confirmed_at DESC)` 등록자별, `transfers_route_idx(transfer_type, confirmed_at DESC)` 방향별.

**상세: PK 1, UNIQUE 2, FK 3, CHECK 10.**

- `inventory_transfer_items_pkey(id)`, `inventory_transfer_items_transfer_id_line_no_key(transfer_id, line_no)`는 헤더별 정렬·FK 조회 겸용. `inventory_transfer_items_reversed_line_id_key(reversed_line_id)`는 중복 역분개 금지.
- `inventory_transfer_items_transfer_id_fkey`, `inventory_transfer_items_original_line_id_fkey`, `inventory_transfer_items_reversed_line_id_fkey`: 각각 헤더, 최초 반출 상세, 취소 대상 상세 참조.
- 단일 열 CHECK 6개(`inventory_transfer_items_<컬럼명>_check`): `line_no > 0`, `0 < quantity < Infinity`(PostgreSQL 정렬 규칙상 NaN도 제외), `from_path`·`to_path`·`item_name`·`unit` 각 `btrim` 후 비어 있지 않음.
- `line_distinct_refs`: 두 참조 각각 자기 자신 금지. `line_slots`: 두 슬롯 앞뒤 공백 금지. `line_changed`: NULL을 포함해 위치와 슬롯이 모두 같으면 거부. `line_snapshot`: JSON 객체 안에 문자열 `raw_spec`, 객체 `metadata`, 배열 `fields`·`button_groups` 필수.
- 일반 인덱스 `transfer_lines_item_idx(item_id, created_at DESC)`, `transfer_lines_source_idx(from_location_id, created_at DESC)`, `transfer_lines_target_idx(to_location_id, created_at DESC)`, `transfer_lines_origin_idx(original_line_id) WHERE original_line_id IS NOT NULL`. `reversed_*` FK 조회는 각각 UNIQUE 인덱스가 지원한다.

**트리거 5개 / 전용 함수 4개** (`inventory_transfer_internal`, 모두 `SECURITY INVOKER`, 빈 search_path):

1. `transfer_issue → issue_header()`는 실제 인증 주체 대조, 역전표의 원본·반대 방향·같은 행 수 검증, 확정 시각과 번호 발급.
2. `transfer_validate_line → check_line()`은 헤더·행 번호 상한·대표 위치·재고와 품목·현재 위치/슬롯·도착지 site·작업팀 루트·원반출·역분개 대조. 같은 팀 간 `team_transfer`는 거부. 원본 행 복사만으로 취소하지 않고 반대쪽 현재 재고 ID가 필요하다.
3. `transfer_complete → check_complete()`는 커밋 시점의 지연 제약 트리거다. 상세 수가 헤더와 다르면 전체 실패한다. `1..line_count` 범위와 유일성으로 확정 후 행을 끼워 넣을 수도 없다.
4. `transfers_immutable`, `transfer_lines_immutable → reject_change()`는 두 테이블에 대한 UPDATE·DELETE·TRUNCATE 문장을 거부한다. DB 소유자의 DDL 권한 자체를 통제하는 별도 감사 시스템은 아니다.

## 8. 기존 테이블 제약: 적용 범위 분리

**[작성] 1차 적용분: 기존 테이블 변경 0건.** 등록 폼은 음수를 막지만 `updateInventoryItem`은 서버 측 재고 규칙을 보장하지 않는다. UI가 같은 위치·슬롯을 여러 번 제출하거나, 위치 삭제에 따른 `SET NULL`로 미지정 키가 충돌할 수 있다. 현재 데이터가 깨끗해도 모든 기존 경로와 호환된다고 결론 낼 수 없다.

**[제안] 후속 별도 마이그레이션 후보 — 아래는 부록 A에 포함되지 않으며 운영 실행 지시가 아니다.** 위치 삭제 정책·일반 편집·비정상 값 처리·키 정규화를 먼저 합의하고, 2차 RPC 쓰기 개방 전 재점검 및 전환 창에서 적용한다. 대량이면 별도 트랜잭션에서 동시 인덱스 생성 가능성도 검토한다.

```sql
ALTER TABLE public.inventory_stocks ADD CONSTRAINT inventory_stocks_quantity_valid
    CHECK (quantity >= 0 AND quantity < 'Infinity'::numeric) NOT VALID;
ALTER TABLE public.inventory_stocks VALIDATE CONSTRAINT inventory_stocks_quantity_valid;
ALTER TABLE public.inventory_stocks ADD CONSTRAINT inventory_stocks_slot_clean
    CHECK (slot_code !~ '^[[:space:]]|[[:space:]]$') NOT VALID;
ALTER TABLE public.inventory_stocks VALIDATE CONSTRAINT inventory_stocks_slot_clean;
ALTER TABLE public.inventory_stocks ADD CONSTRAINT inventory_stocks_bin_uq
    UNIQUE NULLS NOT DISTINCT (item_id, location_id, slot_code);
```

`NOT VALID`도 추가 직후 **새 쓰기**에는 적용된다. UNIQUE에는 같은 방식의 지연 검증이 없다. PostgreSQL 15 이상에서 가능한 `NULLS NOT DISTINCT`를 사용한다. 위 키는 **품목마다 미지정 site가 하나**라는 14절 전제에서만 유효하다. 중복·음수 발견 시 중지하고 담당자가 확인할 목록을 남긴다. 자동 정리 SQL은 제공하지 않는다.

## 9. 적용 전후 차이

| 항목 | 현재 운영 | 1차 SQL을 나중에 적용한 직후 |
|---|---|---|
| 인벤토리 테이블 | 5개 | 기존 5 + 전표 2, 초기 전표 0건 |
| 재고 기준 | stocks 현 잔량 | 동일. 기존 행·사이트·위치·권한 무변경 |
| 전표 객체 | 없음 | 시퀀스 1, 전용 스키마 1, 함수 4, 트리거 5, 신규 테이블 인덱스 총 14(자동 7 + 일반 7) |
| 이용 가능 기능 | 기존 직접 편집·간편 이동 | 동일. 신규 전표 직접 접근 없음, RPC 없음 |
| 과거 기록 | 복원할 이동 원장이 없음 | 과거 이동을 추정 생성하지 않음 |

## 10. Mermaid ERD

실선은 물리적 FK, 점선은 당시 UUID만 저장하는 논리 연결이다. 위치의 양 끝·팀 루트는 위치 마스터를 공유한다.

```mermaid
erDiagram
    AUTH_USERS o|--o{ INVENTORY_ITEMS : created_by
    INVENTORY_CATEGORIES o|--o{ INVENTORY_CATEGORIES : parent_id
    INVENTORY_CATEGORIES o|--o{ INVENTORY_ITEMS : category_id
    INVENTORY_ITEMS ||--o{ INVENTORY_ITEM_PHOTOS : item_id
    INVENTORY_ITEMS ||--o{ INVENTORY_STOCKS : item_id
    INVENTORY_LOCATIONS o|--o{ INVENTORY_LOCATIONS : parent_id
    INVENTORY_LOCATIONS o|--o{ INVENTORY_STOCKS : location_id
    INVENTORY_TRANSFERS ||--|{ INVENTORY_TRANSFER_ITEMS : transfer_id
    INVENTORY_TRANSFERS o|--o| INVENTORY_TRANSFERS : reversed_transfer_id
    INVENTORY_TRANSFER_ITEMS o|--o{ INVENTORY_TRANSFER_ITEMS : original_line_id
    INVENTORY_TRANSFER_ITEMS o|--o| INVENTORY_TRANSFER_ITEMS : reversed_line_id
    AUTH_USERS o|..o{ INVENTORY_TRANSFERS : actor_snapshot
    INVENTORY_LOCATIONS o|..o{ INVENTORY_TRANSFERS : scope_snapshot
    INVENTORY_ITEMS o|..o{ INVENTORY_TRANSFER_ITEMS : item_snapshot
    INVENTORY_STOCKS o|..o{ INVENTORY_TRANSFER_ITEMS : source_snapshot
    INVENTORY_LOCATIONS o|..o{ INVENTORY_TRANSFER_ITEMS : endpoints_and_team_roots
    INVENTORY_TRANSFERS {
        uuid id PK
        text transfer_no UK
        uuid request_id UK
        uuid reversed_transfer_id FK
        timestamptz confirmed_at
    }
    INVENTORY_TRANSFER_ITEMS {
        uuid id PK
        uuid transfer_id FK
        int line_no
        uuid item_id
        uuid from_stock_id
        numeric quantity
        uuid original_line_id FK
        uuid reversed_line_id FK
    }
```

## 11. FK 삭제 정책과 선정 이유

**[작성]** 신규 물리 FK 4개는 모두 `ON DELETE RESTRICT`, `ON UPDATE NO ACTION`이다.

| 관계 | 삭제를 제한하는 이유 |
|---|---|
| `transfers.reversed_transfer_id → transfers.id` | 취소된 원전표 보존 |
| `transfer_items.transfer_id → transfers.id` | 상세가 있는 헤더 삭제·연쇄 소실 금지 |
| `transfer_items.original_line_id → transfer_items.id` | 반납·팀 재이동의 최초 반출 근거 보존 |
| `transfer_items.reversed_line_id → transfer_items.id` | 어느 행을 정확히 반대로 처리했는지 보존 |

**[작성]** 위 표의 테이블명은 `inventory_`를 생략했다. 마스터·사용자·현재 재고 UUID는 불변 사실값으로 **영구 FK가 아니다**. CASCADE는 이력을 잃고, SET NULL은 불변성 및 미지정 의미와 충돌하며, RESTRICT는 기존 삭제 기능을 바꾼다. 입력 때만 stock/품목/위치/팀 루트와 `auth.uid()`를 대조한다. 인증 UUID 대조는 사용자 활성 여부 검증이 아니다. 신뢰할 수 있는 표시명과 마스터 잠금은 2차 책임이다. 이후 삭제된 UUID를 조회하지 못해도 전표를 그릴 수 있다.

**[확인]** 기존 7개 FK는 그대로다. 카테고리 부모 삭제는 하위 CASCADE, 품목 category와 created_by는 SET NULL, 위치 부모와 재고 location은 SET NULL, 품목 삭제 시 재고와 사진 메타는 CASCADE. 이는 기존 정책 설명이며 신규 전표로 전파되지 않는다. 이력 보존과 현재고 보존은 다르므로 재고가 남은 마스터 삭제는 후속 차단이 필요하다.

## 12. 공장·작업팀 위치 구조

**[확인]** `inventory_locations.parent_id`로 루트부터 재귀 조회했다. 공장 3곳 모두 1단계 `zone`: `A-01-01`, `A-01-02`, `A-01-03`. 하이픈을 기준으로 쪼갠 3단계 구조가 아니다. 공장 `shelf`와 `other`는 아직 0건이다.

작업팀은 1단계 `zone` 7개(안재훈 팀, 온권태 팀, 우상윤 팀, 이효익 팀, 정상민 팀, 콩스버그 팀, 일본 팀), 2단계 `shelf` 4개, 3단계 `other` 5개다. 예: `안재훈 팀 / 공구함1`, `온권태 팀 / 트럭 공구함 / 박스1`. `kind`는 행의 종류이지 DB가 깊이를 강제하는 제약이 아니다. 앱 `INVENTORY_LOCATION_MAX_DEPTH=3`과 관리 패널이 순서를 정한다. `slot_code`는 위치 트리와 별개인 문자열이며 현재 전부 `''`이다.

## 13. 작업팀과 조직관리의 관계

**[확인]** 조사한 `public`에서 별도 작업팀·부서 마스터나 위치→조직 FK를 확인하지 못했다. `profiles.department text`, `profiles.is_team_lead boolean`, `profiles_public.department text`, `schedule_rows.team_member text`는 존재한다. `src/lib/dashboardApi.ts`의 팀장 표시, `src/lib/workloadApi.ts`의 부서 분류가 재고 팀 연동의 근거는 아니다. 위치를 참조하는 기존 FK는 위치 자기 참조와 재고뿐이다.

**[작성]** `from_team_id`·`to_team_id`는 조직 PK가 아니라 실제 위치의 `workteam` 최상위 `inventory_locations.id`다. 하위 공구함도 동일한 팀으로 추적한다. 트리의 부모 체인을 재귀 검사하며 이름으로 직원을 자동 연결하지 않는다. 위치에는 활성 플래그가 없다. 팀명 변경·향후 비활성화·삭제 시에도 당시 경로로 표시한다. **[미검증]** 외부 조직 시스템과의 별도 운영 매핑은 확인하지 않았다.

## 14. 위치 미지정과 ‘전체’ 구분

**[작성]** 헤더 `site` 범위는 전체 검색 조건이다. `from_scope='site', from_site='factory', from_location_id=NULL`이면 지정·미지정을 함께 선택할 수 있다. `unlocated`는 공장 미지정만, `location`은 정확히 한 위치만 허용한다. 하위까지 묶은 조회를 저장할 때는 `site` 범위와 실제 상세 경로를 사용한다. 상세의 `location_id=NULL`은 언제나 **실제 미지정 한 곳**이다. 조회 범위를 가상의 위치로 생성하지 않는다.

현 구조에서 지정 재고는 `locations.site`, 미지정은 `items.site`만 복원 가능하다. 기존 공장 미지정→작업팀, 공장 미지정→공장 선반, 작업팀→공장 선반을 표현할 수 있다. 공장 선반은 실제 위치 UUID가 먼저 있어야 한다. 미지정 도착은 `items.site='factory'`인 품목의 공장 복귀 등으로 제한한다. 팀 미지정은 어느 팀인지 알 수 없으므로 출발·도착 모두 거부한다. 작업팀 품목을 공장으로 옮길 때는 공장 위치를 지정한다.

## 15. 다중 출발·다중 슬롯

**[작성]** 장바구니 선택 키는 품명이나 `item_id` 단독이 아니라 `from_stock_id`다. 출발 시점의 품목·위치·슬롯까지 대조한다. 같은 품목이라도 A 위치 1번 칸 2개, A 위치 2번 칸 1개, B 위치 1개를 한 팀으로 보낼 경우 상세 3행, 목적지 같은 키에 대한 입고 합은 4개다. 상세 행을 재고 병합 결과로 대체하지 않는다.

공장 안에서 위치가 같더라도 슬롯 `1 → 2`는 허용하고 `1 → 1`은 거부한다. 미지정 양쪽도 NULL-safe 비교를 한다. 슬롯은 앞뒤 공백 없이 대소문자를 구별한다. 작업팀 간 이동은 서로 다른 루트만 허용한다. **[제안]** 같은 팀 내부 칸 재배치까지 필요하면 현재 4방향과 구별해 승인 후 확장한다. RPC는 출발 합계를 잠긴 재고와 대조하고, 도착 키별로 합쳐 한 번씩 반영해야 한다.

## 16. 품목 소속과 실제 재고 site

**[작성]** `items.site`는 기존 등록 소속으로 유지한다. 이동 대상 site로 바꾸지 않는다. `stocks.site` 추가도 이번에는 하지 않는다.

| 대안 | 장점 | 비용·한계 |
|---|---|---|
| 현재 위치 JOIN + 미지정만 품목 소속 사용 (선택) | 기존 행·API·인덱스 보존. 한 품목이 공장과 여러 팀에 공존 | 미지정은 품목당 한 site만 가능. 위치 삭제의 SET NULL에 주의 |
| stocks.site 별도 저장 | site별 미지정 독립 관리와 직접 색인 가능 | 기존 값 검증·채우기·전 쓰기 경로 수정·위치와의 일치 제약 필요. workteam만으로 개별 팀 식별 불가 |

**[제안]** 분산 조회의 기준 예시(조회 설계이며 기존 화면에는 아직 반영하지 않았다):

```sql
SELECT s.item_id, i.unit,
       CASE WHEN s.location_id IS NULL THEN i.site ELSE l.site END AS actual_site,
       s.location_id, s.slot_code, sum(s.quantity) AS qty
FROM public.inventory_stocks s
JOIN public.inventory_items i ON i.id = s.item_id
LEFT JOIN public.inventory_locations l ON l.id = s.location_id
GROUP BY 1, 2, 3, 4, 5;
```

실제 site 필터는 **품목 조회 전이 아니라 재고 행 기준**으로 적용한다. 회사 합계는 site 필터 전 품목·단위별 합, 해당 화면 합계는 필터 후 합이다. 렌치 10개를 3개 반출하면 공장 7, 팀 3, 회사 10이다. 조회에서 보이지 않는 위치를 미지정으로 바꾸면 안 된다. 여러 site에 미지정이 동시에 필요해지면 별도 site와 키 정책을 먼저 이관하고 `check_line()`의 미지정 규칙도 함께 바꾼다.

## 17. 전표번호 발급

**[작성]** 발급 트리거가 입력 번호를 신뢰하지 않고 `statement_timestamp()` 한 시각을 확정일과 `Asia/Seoul` 일자에 함께 쓴다. `public.inventory_transfer_no_seq`의 원자적인 `nextval`을 사용한다. `TR-20261217-001`, `...-002`, `...-1000`처럼 최소 3자리이며 네 자리 이상을 자르지 않는다. 전역 bigint, NO CYCLE, UNIQUE 이중 보호다. COUNT/MAX, 일자별 행 잠금, 자정 시퀀스 초기화는 없다.

**검토 결정:** 일자가 바뀌어도 일련번호는 계속된다. 롤백/재시도로 결번이 가능하고 번호순이 커밋 순서를 보장하지 않는다. 매일 001부터 또는 무결번이 필요하다면 별도 일자별 카운터와 직렬화 정책이 필요한 다른 요구다.

## 18. 중복 요청과 중복 재고

**[작성]** `request_id`는 전역 UNIQUE, 기본 발급하지 않는다. `request_hash`의 길이만 DB에서 검증한다. 동일 요청의 재응답까지 UNIQUE 자체가 처리하지는 않는다.

**[제안]** 최초 확정 시 클라이언트가 UUID를 만들고 네트워크 재시도 때 재사용한다. 서버는 방향·범위·실재고 ID·예상 출발 키·목적지·슬롯·수량·원천·메모를 정규화한 뒤 SHA-256을 구한다. 같은 UUID는 요청 단위 트랜잭션 잠금 또는 UNIQUE 경쟁 후 재조회로 직렬화한다. 권한 확인 후 동일 사용자·동일 해시일 때만 기존 결과를 반환하고 다르면 충돌 처리한다. 재시도 조회는 재고 재검증보다 앞에 둔다.

재고 중복은 별개다. 현재는 제약이 없고 부록 A도 이를 바꾸지 않는다. 8절 후보와 쓰기 전환이 끝나기 전에 단순 UPSERT에 의존하면 안 된다. 없는 목적지 행은 `FOR UPDATE`로 잠글 수 없으므로 품목 단위 잠금과 유일 키를 함께 사용한다. 한 전표에서 같은 목적지 키가 여러 번 나오면 합산 후 반영한다.

## 19. 부분·전량 반납, 팀 재이동과 취소

**[작성]** 물리적 반입은 `inbound`다. 원반출과 무관한 일반 반입은 `purpose='move'`, 반납은 `purpose='return'`이며 각 행에 같은 품목의 최초 `dispatch/move` 상세 `original_line_id`가 필수다. 역전표는 `purpose='reversal'`이고 `reversed_transfer_id`와 각 `reversed_line_id`가 필수다. 원전표와 같은 수의 상세, 동일 품목·단위·수량·원천, 위치·팀·슬롯의 정확한 반대 방향을 요구한다. 재취소·역전표 자체 취소는 거부한다.

**[제안]** 유효 전표는 `purpose <> 'reversal'`이고 자신을 취소한 역전표가 없는 건이다. 역전표 쌍을 모두 제외하거나 부호를 적용하는 방식 중 하나만 쓴다.

- 12/17 원반출 L 5개 → 12/18 L에 2개 반납 → 12/19 L에 1개 반납: 유효 반출 5 − 유효 반납 3 = **미반납 2**. 2개 추가 시 전량 반납이다. 반납을 취소하면 그 반납만 합계에서 빠진다.
- A팀이 L 중 2개를 B팀에 넘기면 `team_transfer.original_line_id=L`. 회사 미반납은 변하지 않고 A −2, B +2다. `L × 팀 루트 × 위치 × 슬롯`별 유효 유입−유출로 원천 보유량을 계산한다. 원반출 자체는 자신의 `id`가 원천이다. 다른 반출분이 같은 stock에 섞였으면 원천별 행을 분리한다. 이 집계는 출처 추적용이며 현재고를 대체하지 않는다.
- 2차에서 원반출/현재 보유 키를 잠그고 잔여·보유량을 모두 검증한다. 원천이 있는 물량을 일반 반입으로 빼지 못하게 한다. 선행 반납·팀 이동이 남은 반출의 전량 취소는 후속 건부터 되돌리기 전까지 거부한다. 기존 팀 재고의 원천 불명분은 별도 규칙이 필요하다. 현재 SQL은 팀 재이동에 원천 NULL을 허용하며, 누적 초과 반납·잔량 검증은 **아직 구현하지 않았다**.

## 20. 표시값과 과거 이력 보존

**[확인]** `buildInventoryItemSpecLabel`은 상속된 필드 중 수량·날짜를 제외하고 값과 단위를 조합한 뒤 정규화한 선택 버튼 라벨을 붙인다. 조합할 값이 없으면 원문 `spec`을 쓴다. ID만 저장하면 설정을 바꾼 후 동일한 표시를 보장하지 못한다.

**[작성]** 전표 읽기는 저장된 `item_name`, 최종 `item_spec`, `unit`, `from_path`, `to_path`, 슬롯, 팀 루트, 헤더 라벨·등록자명을 우선한다. `item_snapshot`은 `raw_spec`, 당시 `metadata`(`fieldValues`, `activeButtonIds`, `modelName`, `manufacturer` 등), 상속 해석 후 순서·단위·날짜 설정을 포함할 `fields`, 선택지 이름까지 보존할 `button_groups`를 담는다. 카테고리 경로·표시 규칙 버전도 추가 가능하다.

**[제안]** 실제 값은 서버가 신뢰하는 마스터에서 생성한다. SQL은 JSON 형태만 검사하므로 내용·순서·명칭의 정확성은 RPC와 프론트 간 동일 입력 회귀 시험이 필요하다. 사진 원본·서명 URL·인증정보를 통째로 복사하지 않는다. 과거 사진 자체의 불변 보관은 범위 밖이다.

## 21. 운영 RLS와 신규 권한

**[확인]** 기존 정책 16개는 `authenticated` 대상이다. 카테고리·위치는 각각 SELECT true와 ALL true, 품목은 SELECT·UPDATE true, INSERT는 본인 `created_by`, DELETE는 작성자 또는 관리자. 재고·사진 메타는 각각 SELECT·INSERT·UPDATE true, DELETE는 부모 품목 작성자 또는 관리자다. 현재 `authenticated` 테이블 권한 목록은 5개 모두 SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE로 조회됐다. SQL 권한, RLS 행 필터, Data API에서 실제 지원하는 요청은 서로 다른 층이다. 기존 정책·권한은 변경하지 않았다.

**[작성]** 신규 2개에 RLS를 활성화하고 읽기·쓰기 정책을 만들지 않았다. PUBLIC·anon·authenticated·service_role에 대한 신규 테이블·시퀀스·전용 스키마·그 안 함수 권한을 명시적으로 회수한다. 클라이언트에 직접 SELECT도 열지 않는다. 소유자/관리 역할의 특권은 별도다. 앞으로 실행 역할은 지연 트리거 실행 시점까지 필요한 읽기 권한을 보유해야 한다.

**[제안]** 2차에서 공개 진입점 실행 권한만 최소 부여하고, 쓰기 처리는 비노출 스키마의 최소권한 역할로 설계한다. `auth.uid()`·재직/역할·출발/도착 소관을 서버에서 검증한다. 직접 테이블 쓰기를 열어 RPC 권한 문제를 풀지 않는다. 조회 범위(본인/팀/관리자)는 이력 화면 전에 결정한다. 참고: [Supabase API 권한](https://supabase.com/docs/guides/api/securing-your-api), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

## 22. 기존 등록·수정·삭제 영향

**[확인/작성]** 1차는 기존 테이블에 트리거·FK·제약을 추가하지 않는다. 기존 등록은 품목→재고→선택 사진으로 나뉘며 실패 때 품목 삭제를 시도한다. 수정은 품목 갱신 후 전체 재고 배열 동기화다. 삭제는 특정 재고 행 제거 또는 사진 정리 후 품목 삭제다. 1차 적용만으로 이 경로가 전표를 만들지 않는다.

**[제안]** 후속에는 신규 품목 초기 잔량 등록과 일반 품목 편집, 이동, 재고조정을 분리한다. 일반 편집은 재고 열을 보내지 않게 한다. 품목 삭제의 재고 CASCADE, 위치·하위 위치 삭제의 SET NULL이 수량 소실·소속 오인·미지정 중복을 만들지 않게 잔량 및 미결 원천 검사 후 삭제 제한 또는 비활성화한다. 과거 전표는 삭제된 위치로 자동 복귀시키지 않는다.

## 23. 기존 이동 코드의 충돌 지점

**[확인]** `InventoryLocationMovePopover.tsx:19–92`의 `buildSplitLocationStocks`는 locationId만으로 첫 도착 행을 찾아 합산한다. 같은 위치의 다른 슬롯을 거부하며 새 목적지 슬롯을 `''`로 만들고 결과에서 0 이하 행을 제외한다. `InventoryItemSidePanel.tsx:519`의 `handleLocationMove`는 `updateInventoryItem`을 호출한다.

`inventoryApi.ts:2596–2668`은 품목 UPDATE 후 기존 재고 ID를 다시 읽고 입력 목록에서 빠진 ID를 DELETE한 다음 행별 UPDATE/INSERT한다. 거래 단위의 잠금·원자성·요청 키·전표가 없다. **[위험]** 오래 열린 폼을 저장하면 그 사이 생성된 팀 재고가 삭제 대상이 되거나, 이동 후 잔량이 예전 값으로 덮일 수 있다. 삭제 권한과 수정 권한도 다르다. 새 장바구니만 RPC로 전환해서는 이 문제를 막을 수 없다.

## 24. 적용 전 필수 작업

1. **[확인] 배포 이력 불일치:** 운영의 최신 기록은 `20261217004734`(해시태그), 같은 이름의 로컬 파일은 `20261217110000`. 초기 스키마도 운영 `20261026013923`, 로컬 `20261026013818`이다. 운영에는 `20261209010738_seed_uncategorized_inventory_category`도 있다. 파일명 불일치만으로 미적용이라 판단하지 않는다. 배포 담당자가 실제 DDL·이력·대상 버전을 대조하고 기존 전체 폴더 일괄 실행을 피한다. 이번에 이력 수정은 하지 않았다.
2. 독립 스테이징에서 대상 DB 버전·`auth.uid()`·역할·기본 권한·스키마 노출 설정을 확인한다. `inventory_transfer_internal` 및 신규 객체 이름 충돌, 실행 역할의 스키마 생성 권한을 확인한다. 기존 객체가 있으면 중지한다.
3. 전체 행 가시성이 있는 읽기 전용 검토자가 부록 B를 실행한다. 0건이 아닌 이상값·루트 누락·사이트 차이를 분류한다. 차이는 정상 분산일 수도 있다. 원본 백업·복원 가능성, 변경 승인, 페이지 쓰기 전환 계획을 확인한다.
4. 번호 일련 정책, 팀 미지정 금지, 원천 배분, 계정 표시명 보존 기간, 삭제 제한에 합의한다. 기존 재고 제약은 별도 승인 대상이다.

## 25. 권장 적용 순서 (이번에는 미실행)

**[제안]** ① 이력 대조·사전검사 → ② 스테이징 백업 및 부록 A 한 파일을 단일 트랜잭션으로 적용 → ③ 신규 테이블 2개·RLS·객체 수·권한·기존 집계 대조 및 합성 데이터 회귀 → ④ 승인 후 운영에 동일 버전만 한 번 적용 → ⑤ 읽기 전용 재검증 및 배포 이력 확인. 실행기가 이미 트랜잭션을 관리하면 중첩 BEGIN/COMMIT 처리 방식을 사전 검증한다. 새 SQL은 충돌을 감추는 재실행형이 아니다.

이후 2차 권한·재고 키 및 RPC, 3·4차 장바구니, 5차 기존 쓰기 전환을 완료하고 동시성 핵심 검증을 통과하기 전에는 실재고 쓰기를 개방하지 않는다. 6차 조회, 7차 반납·취소·동시성 종합 검증을 별도로 진행한다.

## 26. 롤백과 손실 가능성

**[제안]** 적용 중 실패는 해당 트랜잭션 롤백으로 처리한다. 적용 완료 후에는 쓰기를 먼저 중단하고 소유자 관점에서 두 테이블이 모두 비어 있으며 후속 의존성이 없음을 확인한다. 아래는 **비어 있는 격리 환경에서만 시험한 제거 순서**다. 운영에서 자동 실행하지 않는다.

```sql
BEGIN;
DROP TABLE public.inventory_transfer_items;
DROP TABLE public.inventory_transfers;
DROP SEQUENCE public.inventory_transfer_no_seq;
DROP FUNCTION inventory_transfer_internal.check_line(),
              inventory_transfer_internal.check_complete(),
              inventory_transfer_internal.issue_header(),
              inventory_transfer_internal.reject_change();
DROP SCHEMA inventory_transfer_internal;
COMMIT;
```

직접 DROP은 불변 트리거로 보호되지 않는다. 실전표가 있으면 위 방법은 **이력·요청 키·채번 상태를 잃고 현재고는 되돌리지 않는다**. 사용 후에는 진입점 차단, 백업/시점복구 검토, 전표 대조, 신규 보정 마이그레이션 또는 검증된 역전표를 우선한다. 운영 롤백도 별도의 승인·버전 기록이 필요하다.

## 27. 실제 수행한 검증

**[확인]** 운영은 카탈로그와 집계 SELECT만 실행했다. 동일 사전검사 파일 2회 결과는 4절과 같다.

**[시험]** Docker·로컬 psql 명령이 확인되지 않아 프로젝트 의존성을 수정하지 않고 `@electric-sql/pglite@0.3.14`를 임시 실행했다. Node 프로세스 내부 PostgreSQL 17.5 메모리 DB로 외부 접속 없이 시험했다. Supabase 역할·`auth.uid()`·필수 사용자/프로필 구조는 모의 정의, 기존 초기 SQL은 Storage/시드 전까지 사용하고 관련 계층·메타·site·마스터 정책 SQL을 적용한 시험과 최소 스키마 동작 시험을 분리했다.

- 기존 재고 3행의 합성 이상 데이터: 음수 1, 원문 중복 그룹 1, 공백 정규화 중복 그룹 1, 검토 행 1을 적용 전후 동일하게 검출했다. 신규 마이그레이션 실행 성공. 헤더/상세 인덱스 각각 7개, 트리거 3/2개, RLS 모두 true, 모의 API 역할 세 종류 중 직접 조회·DML·TRUNCATE 보유 역할 0개.
- 동작 시험: 확정 헤더 **9건**, 상세 **11행**. 미지정과 두 지정 위치에서 같은 품목을 한 전표로 기록, 하위 팀 위치, 팀 간 재이동, 미지정→공장 위치, 공장 동일 위치의 칸 `1→2`, 정확한 역전표 성공. 반출 5에 연결한 2·1 반납의 합 3 확인. `TR-20261217-001` 및 KST 날짜 일치, 시험 시퀀스 999 다음 `1000` 유지. 합성 위치·품목 삭제 후 원전표 품명 유지 확인.
- 오류 예상 **25건 모두 거부**: 잘못된 역수량·이중 취소·중복 요청·상세 누락·작성자 불일치·방향 오류·원반출 없는 반납·팀 루트 오류·동일 칸·잘못된 출발 재고(10), 수량 0/음수/NaN/Infinity(4), 불완전 JSON·확정 뒤 추가·행 번호 중복(3), 양쪽 UPDATE/DELETE/TRUNCATE(6), authenticated 직접 조회·등록(2). 확인한 SQLSTATE는 `23514`, `23505`, `42501`, `55000`.
- 별도 메모리 DB에서 26절 빈 구조 제거 후 기존 stocks 유지 확인. 8절 **후속 후보만 별도 시험**: NULL 위치 동일 슬롯 중복, 음수, NaN, 선행 공백 슬롯 거부 및 다른 슬롯 허용. 이 검증이 기존 운영 화면의 완전한 호환성을 뜻하지 않는다.

## 28. 미수행 검증과 이유

**[미검증]** 메모리 시험은 실제 Supabase 17.6, 인증 토큰, 플랫폼 기본 권한, PostgREST, 스키마 캐시, 모든 이전 마이그레이션 재생을 재현하지 않았다. 단일 연결이므로 실제 동시 요청·교착·자정 경쟁·장애 복구·대량 이력 실행계획도 검증하지 않았다. 재고 쓰기 RPC를 만들지 않았으므로 시험 전표는 실제 잔량을 차감하거나 증가시키지 않았다. 총량 보존, 초과 반납 거부, 실사용자 권한, 전표와 재고의 일괄 롤백, 실제 화면 회귀는 후속 통합 시험 대상이다. 운영에 시험 DDL/DML을 실행하지 않았다.

## 29. 남은 위험과 검토 결정

**[제안]** 우선순위는 ① 기존 재고 직접쓰기 통제·삭제 정책과 유일 키 도입 시점 ② 분산 조회와 미지정 소속 ③ 원천별 잔여 할당(FIFO 또는 명시 선택)과 재이동·취소 순서 ④ 팀별 이동·이력 조회 권한 ⑤ 일련번호 일자별 초기화 여부다. 추가로 EA 정수 제한/소수 단위, 단위 변경·환산 금지, 슬롯 대소문자·공백 표준, 과거 표시명 보존 기간, 같은 팀 내부 이동을 결정한다.

현 트리거는 당시 참조 상태를 읽지만 경쟁 변경에 대한 재고 잠금은 아니다. 마스터 삭제 후 원위치가 없거나 단위가 변경된 전표는 자동 취소하지 말고 관리자 검토 대상으로 분리한다. 후보 제약 전 직접 수정 문제, 조회 필터 누락, 동시성 시험 실패가 남으면 실재고 전환을 보류한다.

## 30. 2차 RPC의 트랜잭션 계약

**[제안]** 클라이언트 다중 요청을 묶지 말고 서버의 한 트랜잭션으로 다음을 처리한다.

1. 실제 사용자·권한·요청 형식·최대 행 수·단위를 검사하고 요청 키를 직렬화한다. 재요청은 18절 규칙으로 먼저 반환한다.
2. 반납·취소 원본과 품목·위치 트리·현재 재고를 항상 정해진 순서로 잠근다. 여러 품목은 UUID 정렬, 재고는 같은 순서의 `FOR UPDATE`를 사용한다. 도착 행이 없는 경우도 같은 품목 잠금 규칙을 적용한다.
3. 잠금 후 출발 ID·예상 품목/위치/슬롯·site·수량·원천별 잔여·반납/취소 가능 여부를 재확인한다. 동일 출발 행의 요청 합 ≤ 잠긴 잔량. 다른 요청으로 이동한 재고 ID를 그대로 사용하지 않는다.
4. 서버에서 표시값·경로·스냅샷을 만들고 헤더와 상세 전부를 **출발 재고 변경 전에** INSERT한다. 최초 확정부터 커밋까지 지연 제약을 유지한다.
5. 실제 키별 차감·증가를 합산한다. 차감 조건·영향 행 수를 검사하고 도착 키의 UNIQUE를 이용해 합산한다. 원천을 추적하더라도 회사 보유량은 `stocks`만 합산한다. 품목·단위별 이동 전후 합계 동일, 음수 없음, 상세 수 일치를 확인한다.
6. 하나라도 실패하면 예외를 전파해 모두 롤백한다. 결번은 허용한다. 요청 경합·동시 차감·신규 도착 동시 생성·중복 반납·중복 역전표·단계별 실패 주입을 2개 이상의 연결에서 시험한다.

## 31. 후속 수정 대상 파일과 함수

**[확인/제안]** 다음 경로는 조사한 기존 코드이며 이번에 수정하지 않았다. 2차에는 DB 진입점과 호출 계약·권한 테스트를 준비하고 실제 화면 전환은 3~5차에 맞춘다.

| 저장소 경로 | 관찰한 지점과 후속 작업 |
|---|---|
| `supabase/migrations/` | 새 2차 파일로 RPC·역할·재고 키·마스터 삭제 정책을 관리. 기존 이력 수정 금지 |
| `src/lib/inventoryApi.ts` | `queryInventoryItemRows`의 품목 site 선필터와 fallback, `mapRawItem`, `fetchInventoryItems`, `filterInventoryItems`, `expandInventoryItemsByStock`, `fetchInventoryItemDetail`의 재고별 범위·합계 재검토 |
| `src/lib/inventoryApi.ts` | `createInventoryItem`, `updateInventoryItem`, `deleteInventoryItem`, `deleteInventoryLocation`의 초기 수량·직접 덮어쓰기·삭제 분리. `buildInventoryItemSpecLabel`, `resolveInventoryCategoryFormFields`, `resolveInventoryCategoryFormButtonGroups`와 서버 표시값 대조 |
| `src/pages/Materials/MaterialStatusPage.tsx` | `loadItems`가 `{ site: statusSite }`로 품목을 먼저 한정한다. `loadMasters`, 사이트 필터, 행별 합계, 확정 후 양쪽 재조회 정리 |
| `src/pages/Materials/inventory/InventoryItemSidePanel.tsx` | `save`, `handleLocationMove`, `handleDelete`를 분리하고 이전 폼의 stocks 재전송 차단 |
| `src/pages/Materials/inventory/InventoryLocationMovePopover.tsx` | `buildSplitLocationStocks`의 클라이언트 분할·병합 저장을 공통 RPC 요청으로 전환 |
| `src/pages/Materials/inventory/InventoryItemForm.tsx` | `LocationCascadePicker` 및 site 변경 시 초기화하는 슬롯·위치 입력 재검토 |
| `src/pages/Materials/inventory/InventoryMasterManageSidePanel.tsx` | 위치 하위 삭제 전 재고 및 미결 원천 점검 |
| `src/pages/Materials/inventory/InventoryCategoryView.tsx`, `src/pages/Materials/inventory/InventoryLocationView.tsx`, `src/pages/Materials/inventory/InventoryListView.tsx` | 집계·표시용 행과 실제 선택 가능한 stock ID 분리. 가상의 빈 행은 이동 금지 |

## 32. 권장 RPC 인터페이스 (미구현)

**[제안]** `confirm_inventory_transfer(p_request_id uuid, p_transfer_type text, p_from_scope text, p_from_location_id uuid, p_to_scope text, p_to_location_id uuid, p_lines jsonb, p_memo text default '')`. 4개 방향에서 양쪽 site를 서버가 결정한다. 일반 이동만 받으며 `purpose`·작성자·전표번호·표시 스냅샷·해시를 클라이언트가 지정하지 않는다. `p_lines`는 다음 형태의 배열이다(꺾쇠는 예시 자리표시).

```json
[{
  "from_stock_id": "<출발 재고 UUID>",
  "item_id": "<예상 품목 UUID>",
  "from_location_id": null,
  "from_slot_code": "",
  "to_location_id": "<실제 팀 위치 UUID>",
  "to_slot_code": "",
  "quantity": "1",
  "original_line_id": null
}]
```

수량은 정밀도 손실 없이 서버에서 numeric으로 해석하고 정규화한다. 단일 도착이면 헤더와 행 키를 대조한다. 여러 원천을 섞을 때는 상세별 원천을 명시하거나 서버에서 배분한다. 반납은 향후 `return_inventory_transfer(p_request_id, p_lines, p_memo)`, 전량 취소는 `reverse_inventory_transfer(p_request_id, p_transfer_id, p_reason)`로 분리하고 같은 내부 검증을 사용한다.

반환 예: `{transfer_id, transfer_no, confirmed_at, status, line_count, replayed, affected_item_ids}`. 재시도도 같은 전표 식별자를 반환한다. 실패 시 예외를 삼키지 말고 일관된 도메인 코드와 필요한 행 번호만 제공한다.

- `42501` 권한/인증 오류, `22023` 형식·방향·수량 오류, `23514` 불변조건 위반. `STOCK_CHANGED`, `INSUFFICIENT_STOCK`, `RETURN_EXCEEDED`, `REVERSAL_BLOCKED`는 새로 조회 후 사용자 판단.
- `23505`는 제약 이름에 따라 요청 재검토·이미 취소됨·재고키 충돌을 구별한다. 같은 키의 다른 요청은 `REQUEST_CONFLICT`다. 타인의 전표 내용은 반환하지 않는다.
- `40001`/`40P01` 및 커밋 응답 유실은 **동일 request_id**로 제한적 재시도한다. 새 UUID로 무조건 재전송하지 않는다.

## 33. 운영 무변경 확인

**[확인]** 이번 작업의 운영 SQL은 SELECT 및 읽기 전용 CTE뿐이다. 운영 DDL/DML, 적용 도구, `supabase db push`, 권한 변경을 실행하지 않았다. 로컬 CLI는 빈 파일 생성에만 사용했고 실험은 메모리 DB에서만 진행했다.

11:42:52 재조회에서 `public.inventory_transfers`, `public.inventory_transfer_items`, `public.inventory_transfer_no_seq`, `inventory_transfer_internal` 모두 부재, 신규 적용 이력 0건, 기존 RLS 테이블 5개·정책 16개, 4절의 주요 집계 동일을 확인했다. **이 작업이 운영에 변경을 쓰지 않았다는 근거**이며, 다른 사용자 활동까지 배제하는 전체 DB 바이트 비교는 아니다.

## 부록 A. `supabase/migrations/20261217113942_inventory_transfers_phase1.sql` 전문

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
-- 직접 조회도 권한 범위가 확정될 때까지 기본 거부. 모든 함수는 트리거 전용 invoker.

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
    IF (h.purpose = 'return' AND NEW.original_line_id IS NULL)
       OR (h.purpose = 'move' AND h.transfer_type <> 'team_transfer'
           AND NEW.original_line_id IS NOT NULL)
       OR (NEW.original_line_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.inventory_transfer_items d
            JOIN public.inventory_transfers t ON t.id = d.transfer_id
            WHERE d.id = NEW.original_line_id AND d.item_id = NEW.item_id
              AND t.transfer_type = 'dispatch' AND t.purpose = 'move'
       )) THEN
        RAISE EXCEPTION 'invalid dispatch origin' USING ERRCODE = '23514';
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
CREATE FUNCTION inventory_transfer_internal.check_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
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

## 부록 B. `inventory-phase1-precheck.sql` 전문

```sql
-- Phase 1: PostgreSQL 17, 읽기 전용 단일 문장. 전체 행을 볼 수 있는 검토자 기준.
-- 결과는 한 행이다. site 차이는 분산 보관일 수 있으므로 자동 수정하지 않는다.
WITH RECURSIVE tree AS (
    SELECT id, site, kind, 1 AS depth
    FROM public.inventory_locations WHERE parent_id IS NULL
    UNION ALL
    SELECT l.id, l.site, l.kind, t.depth + 1
    FROM public.inventory_locations l JOIN tree t ON l.parent_id = t.id
), levels AS (
    SELECT site, depth, kind, count(*) AS locations
    FROM tree GROUP BY site, depth, kind ORDER BY site, depth, kind
), stock AS (
    SELECT s.*, i.site AS item_site, i.unit, l.site AS location_site,
           CASE WHEN s.location_id IS NULL THEN i.site ELSE l.site END AS effective_site,
           regexp_replace(s.slot_code, '^[[:space:]]+|[[:space:]]+$', '', 'g') AS slot_key
    FROM public.inventory_stocks s
    LEFT JOIN public.inventory_items i ON i.id = s.item_id
    LEFT JOIN public.inventory_locations l ON l.id = s.location_id
), balances AS (
    SELECT effective_site, location_id IS NULL AS unlocated, unit,
           count(*) AS stock_rows, count(DISTINCT item_id) AS items, sum(quantity) AS quantity
    FROM stock GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
), duplicates AS (
    -- GROUP BY는 NULL 위치도 하나의 키로 취급한다. 정규화 전/후를 따로 검사한다.
    SELECT item_id, effective_site, location_id, slot_key, count(*) AS rows,
           count(DISTINCT slot_code) AS raw_slots, array_agg(id ORDER BY id) AS stock_ids
    FROM stock GROUP BY 1, 2, 3, 4 HAVING count(*) > 1
), problems AS (
    SELECT id, item_id, location_id, item_site, location_site, quantity,
           slot_key <> slot_code AS needs_trim
    FROM stock
    WHERE quantity < 0 OR quantity >= 'Infinity'::numeric OR slot_key <> slot_code
       OR item_site IS NULL OR effective_site IS NULL
       OR (location_id IS NOT NULL AND item_site IS DISTINCT FROM location_site)
)
SELECT statement_timestamp() AT TIME ZONE 'Asia/Seoul' AS checked_kst,
       current_setting('server_version') AS pg_version,
       to_regclass('public.inventory_transfers') AS existing_header,
       to_regclass('public.inventory_transfer_items') AS existing_lines,
       to_regclass('public.inventory_transfer_no_seq') AS existing_sequence,
       (SELECT count(*) FROM public.inventory_categories) AS categories,
       (SELECT count(*) FROM public.inventory_item_photos) AS photos,
       (SELECT count(*) FROM public.inventory_items) AS items,
       (SELECT count(*) FROM public.inventory_locations) AS locations,
       (SELECT jsonb_agg(levels) FROM levels) AS location_tree,
       (SELECT count(*) FROM public.inventory_locations l LEFT JOIN tree t USING (id)
          WHERE t.id IS NULL) AS unreachable_locations,
       (SELECT count(*) FROM public.inventory_locations l JOIN public.inventory_locations p
          ON p.id = l.parent_id WHERE l.site <> p.site) AS cross_site_parents,
       (SELECT count(*) FROM public.inventory_items i WHERE NOT EXISTS
          (SELECT 1 FROM stock s WHERE s.item_id = i.id)) AS items_without_stock,
       (SELECT count(*) FROM (SELECT item_id FROM stock GROUP BY item_id HAVING count(*) > 1) m)
          AS multi_stock_items,
       (SELECT jsonb_agg(balances) FROM balances) AS balances,
       count(*) AS stocks,
       count(*) FILTER (WHERE location_id IS NULL) AS unlocated,
       count(*) FILTER (WHERE location_id IS NULL AND item_site = 'workteam') AS unspecified_team,
       count(*) FILTER (WHERE slot_code <> '') AS used_slots,
       count(*) FILTER (WHERE quantity < 0) AS negative,
       count(*) FILTER (WHERE quantity = 0) AS zero_qty,
       count(*) FILTER (WHERE quantity::text IN ('NaN', 'Infinity', '-Infinity')) AS non_finite,
       count(*) FILTER (WHERE location_id IS NOT NULL AND item_site IS DISTINCT FROM location_site)
          AS site_differences,
       (SELECT count(*) FROM (SELECT item_id, location_id, slot_code FROM stock
          GROUP BY 1, 2, 3 HAVING count(*) > 1) d) AS raw_duplicate_groups,
       coalesce((SELECT jsonb_agg(duplicates) FROM duplicates), '[]'::jsonb) AS normalized_duplicates,
       coalesce((SELECT jsonb_agg(problems) FROM problems), '[]'::jsonb) AS review_rows
FROM stock;
```
