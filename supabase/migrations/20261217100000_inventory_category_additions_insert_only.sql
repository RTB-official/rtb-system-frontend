-- 공구·자재현황 카테고리 추가 전용 (기존 행 UPDATE 금지)
-- source: RTB-inventory-additions.json (insert_missing_only)
-- 규칙:
--   - parentId + parentPath 일치하는 기존 부모만 사용 (불일치 시 중단)
--   - 같은 부모+이름 존재 시 재사용 (sort_order/metadata/사진/품목 변경 없음)
--   - 신규는 형제 max(sort_order)+10 으로만 INSERT

CREATE OR REPLACE FUNCTION public.inventory_append_category_if_missing(
    p_parent_id uuid,
    p_name text
)
RETURNS uuid
LANGUAGE plpgsql
AS $$
DECLARE
    v_id uuid;
    v_parent_key uuid := COALESCE(p_parent_id, '00000000-0000-0000-0000-000000000000'::uuid);
    v_next_sort int;
BEGIN
    SELECT c.id INTO v_id
    FROM public.inventory_categories c
    WHERE lower(c.name) = lower(p_name)
      AND COALESCE(c.parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_parent_key
    LIMIT 1;

    IF v_id IS NOT NULL THEN
        RETURN v_id;
    END IF;

    SELECT COALESCE(MAX(c.sort_order), 0) + 10 INTO v_next_sort
    FROM public.inventory_categories c
    WHERE COALESCE(c.parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_parent_key;

    INSERT INTO public.inventory_categories (parent_id, name, sort_order, is_active, metadata)
    VALUES (p_parent_id, p_name, v_next_sort, true, '{}'::jsonb)
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventory_category_path(p_id uuid)
RETURNS text
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE chain AS (
        SELECT c.id, c.parent_id, c.name, 1 AS depth
        FROM public.inventory_categories c
        WHERE c.id = p_id
        UNION ALL
        SELECT p.id, p.parent_id, p.name, chain.depth + 1
        FROM public.inventory_categories p
        JOIN chain ON p.id = chain.parent_id
        WHERE chain.depth < 20
    )
    SELECT string_agg(name, '/' ORDER BY depth DESC)
    FROM chain;
$$;

-- returns [inserted, reused] as int[2]
CREATE OR REPLACE FUNCTION public.inventory_walk_category_nodes(
    p_nodes jsonb,
    p_parent uuid
)
RETURNS int[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_node jsonb;
    v_name text;
    v_children jsonb;
    v_existed boolean;
    v_id uuid;
    v_inserted int := 0;
    v_reused int := 0;
    v_child int[];
BEGIN
    IF p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array' THEN
        RETURN ARRAY[0, 0];
    END IF;

    FOR v_node IN SELECT value FROM jsonb_array_elements(p_nodes)
    LOOP
        v_name := NULLIF(btrim(v_node->>'name'), '');
        IF v_name IS NULL THEN
            RAISE EXCEPTION '카테고리 name이 비어 있습니다: %', v_node;
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.inventory_categories c
            WHERE lower(c.name) = lower(v_name)
              AND COALESCE(c.parent_id, '00000000-0000-0000-0000-000000000000'::uuid)
                  = COALESCE(p_parent, '00000000-0000-0000-0000-000000000000'::uuid)
        ) INTO v_existed;

        v_id := public.inventory_append_category_if_missing(p_parent, v_name);

        IF v_existed THEN
            v_reused := v_reused + 1;
        ELSE
            v_inserted := v_inserted + 1;
        END IF;

        v_children := v_node->'children';
        IF v_children IS NOT NULL
           AND jsonb_typeof(v_children) = 'array'
           AND jsonb_array_length(v_children) > 0 THEN
            v_child := public.inventory_walk_category_nodes(v_children, v_id);
            v_inserted := v_inserted + v_child[1];
            v_reused := v_reused + v_child[2];
        END IF;
    END LOOP;

    RETURN ARRAY[v_inserted, v_reused];
END;
$$;

CREATE OR REPLACE FUNCTION public.inventory_apply_category_additions(p_additions jsonb)
RETURNS TABLE(inserted_count int, reused_count int)
LANGUAGE plpgsql
AS $$
DECLARE
    v_block jsonb;
    v_parent_id uuid;
    v_parent_path text;
    v_actual_path text;
    v_counts int[] := ARRAY[0, 0];
    v_part int[];
BEGIN
    IF p_additions IS NULL OR jsonb_typeof(p_additions) <> 'array' THEN
        RAISE EXCEPTION 'additions 배열이 필요합니다';
    END IF;

    FOR v_block IN SELECT value FROM jsonb_array_elements(p_additions)
    LOOP
        IF (v_block->>'parentId') IS NULL AND (v_block->>'parentPath') IS NULL THEN
            v_parent_id := NULL;
        ELSE
            IF (v_block->>'parentId') IS NULL OR (v_block->>'parentPath') IS NULL THEN
                RAISE EXCEPTION 'parentId/parentPath 불완전: %', v_block;
            END IF;

            v_parent_id := (v_block->>'parentId')::uuid;
            v_parent_path := v_block->>'parentPath';

            IF NOT EXISTS (
                SELECT 1 FROM public.inventory_categories c WHERE c.id = v_parent_id
            ) THEN
                RAISE EXCEPTION '부모 ID 없음: % (%)', v_parent_id, v_parent_path;
            END IF;

            v_actual_path := public.inventory_category_path(v_parent_id);
            IF v_actual_path IS DISTINCT FROM v_parent_path THEN
                RAISE EXCEPTION 'parentPath 불일치: expected %, got % (id=%)',
                    v_parent_path, v_actual_path, v_parent_id;
            END IF;
        END IF;

        v_part := public.inventory_walk_category_nodes(v_block->'children', v_parent_id);
        v_counts[1] := v_counts[1] + v_part[1];
        v_counts[2] := v_counts[2] + v_part[2];
    END LOOP;

    inserted_count := v_counts[1];
    reused_count := v_counts[2];
    RETURN NEXT;
END;
$$;

DO $$
DECLARE
    v_result record;
    v_payload jsonb := '[{"parentPath":"공구/수공구/체결공구/렌치류","parentId":"f3378594-7e4c-4e3b-9b33-fcdb09109df3","children":[{"name":"별렌치"},{"name":"체인렌치"},{"name":"스트랩렌치"}]},{"parentPath":"공구/수공구/체결공구/라쳇·소켓류","parentId":"6c21fd4a-b191-44c1-b1da-861d885fcd76","children":[{"name":"변환어댑터"},{"name":"T핸들"},{"name":"브레이커바"}]},{"parentPath":"공구/수공구/체결공구/드라이버류","parentId":"ce57006f-4160-44d7-a8e9-2a36c202b6ba","children":[{"name":"타격드라이버"},{"name":"별드라이버"}]},{"parentPath":"공구/수공구/파지·절단공구/파지공구","parentId":"22e659c9-19e8-4f75-9404-5eb51edb1005","children":[{"name":"스냅링플라이어"},{"name":"워터펌프플라이어"}]},{"parentPath":"공구/수공구/파지·절단공구/절단공구","parentId":"0c4eb6ff-922b-4a30-83c6-d444d2f0746f","children":[{"name":"철판가위"},{"name":"커터칼"}]},{"parentPath":"공구/수공구/타격공구/해머류","parentId":"23e2d95d-8020-435e-b888-1517a206aa06","children":[{"name":"대형해머"},{"name":"무반동망치"},{"name":"납망치"}]},{"parentPath":"공구/수공구/절삭·가공공구/나사가공공구","parentId":"0b8dbd7a-0a6f-4122-ae00-e2bf89b02448","children":[{"name":"나사산복구공구"},{"name":"헬리코일삽입공구"}]},{"parentPath":"공구/수공구/배관공구/파이프가공공구","parentId":"b76446d6-3449-41e3-a031-147d06a969c8","children":[{"name":"플레어링툴"},{"name":"확관기"},{"name":"디버링툴"}]},{"parentPath":"공구/수공구","parentId":"8c8d514f-af7f-4a2b-9d26-d46556ea2609","children":[{"name":"고정공구","children":[{"name":"클램프류","children":[{"name":"C형클램프"},{"name":"F형클램프"},{"name":"파이프클램프"}]},{"name":"바이스류","children":[{"name":"탁상바이스"},{"name":"파이프바이스"}]}]},{"name":"분해·조립공구","children":[{"name":"지렛대류","children":[{"name":"빠루"},{"name":"프라이바"}]},{"name":"정렬공구","children":[{"name":"정렬핀"}]}]},{"name":"마킹공구","children":[{"name":"표시공구","children":[{"name":"금긋기바늘"},{"name":"각인펀치"},{"name":"컴퍼스"}]}]}]},{"parentPath":"공구/동력공구/무선공구/절단공구","parentId":"1bf93661-6d6d-4eea-935c-4e0cbcb198fb","children":[{"name":"충전밴드쏘"},{"name":"충전원형톱"}]},{"parentPath":"공구/동력공구/무선공구/체결공구","parentId":"ca67586a-1fe1-4164-bbc3-d4af08c9b279","children":[{"name":"충전토크렌치"}]},{"parentPath":"공구/동력공구/무선공구","parentId":"840d2433-a828-4e78-8017-e760dca35745","children":[{"name":"가열공구","children":[{"name":"충전열풍기"}]}]},{"parentPath":"공구/동력공구/유선공구/연마공구","parentId":"0f4c2af5-4222-45db-ba69-692daae4bbbc","children":[{"name":"전기다이그라인더"},{"name":"탁상그라인더"}]},{"parentPath":"공구/동력공구/유선공구/천공공구","parentId":"fc15ae6e-83bd-49bb-ad04-11f36ec0d922","children":[{"name":"코너드릴"},{"name":"탁상드릴"}]},{"parentPath":"공구/동력공구/유선공구/절단공구","parentId":"ad76f253-0439-4bb9-964e-413a7f641117","children":[{"name":"고속절단기"},{"name":"밴드쏘"}]},{"parentPath":"공구/동력공구/에어공구/연마공구","parentId":"52195062-0bda-43d0-9d75-6513356f9ba0","children":[{"name":"폴리싱 에어그라인더"},{"name":"에어폴리셔"}]},{"parentPath":"공구/동력공구/에어공구","parentId":"18422884-3298-43ad-a5b3-31ef4f93acc6","children":[{"name":"청소공구","children":[{"name":"에어건"},{"name":"에어블로워"}]}]},{"parentPath":"공구/동력공구","parentId":"5fb2901d-7675-43f6-9b11-d7fcbf4cc24b","children":[{"name":"동력공구 부속품","children":[{"name":"전원부속품","children":[{"name":"충전배터리"},{"name":"충전기"}]},{"name":"연결부속품","children":[{"name":"드릴척"},{"name":"콜릿척"},{"name":"연장샤프트"}]}]}]},{"parentPath":"공구/인양공구/인양장비/수동인양장비","parentId":"182c6e36-71e9-4427-88ce-1f1a7f8cb176","children":[{"name":"수동윈치"},{"name":"티포"}]},{"parentPath":"공구/인양공구/인양장비","parentId":"c5cb2661-deac-44e6-9736-fd0e7eba7371","children":[{"name":"공압인양장비","children":[{"name":"에어호이스트"}]},{"name":"이동장비","children":[{"name":"기어트롤리"},{"name":"플레인트롤리"}]}]},{"parentPath":"공구/인양공구/체결부속품","parentId":"59259e2b-c6a9-42aa-a317-1a3e748ce88f","children":[{"name":"연결부속품","children":[{"name":"턴버클"},{"name":"와이어클립"},{"name":"스위블링"}]}]},{"parentPath":"공구/인양공구/인양보조장비","parentId":"15603513-326a-4efe-81ac-36ad027545d2","children":[{"name":"도르래류","children":[{"name":"스내치블록"},{"name":"도르래"}]},{"name":"보호용품","children":[{"name":"슬링보호대"},{"name":"모서리보호대"}]}]},{"parentPath":"공구/인양공구/유압인양장비/유압잭류","parentId":"66e30009-fcd7-468c-b178-05b7673acba3","children":[{"name":"발톱자키"},{"name":"병자키"},{"name":"저상형자키"}]},{"parentPath":"공구/인양공구","parentId":"84dbddc1-827f-449d-b031-f35f3282188c","children":[{"name":"화물고정공구","children":[{"name":"고정벨트류","children":[{"name":"화물고정벨트"}]}]}]},{"parentPath":"공구/특수공구/엔진전용공구/피스톤 작업","parentId":"8aa5051f-22b8-466b-a442-e4a0d7d54b51","children":[{"name":"피스톤링확장기"},{"name":"피스톤링압축기"}]},{"parentPath":"공구/특수공구/엔진전용공구/실린더 작업","parentId":"a2b91a78-90aa-4c9f-8375-aff7b7eb590a","children":[{"name":"라이너호닝공구"},{"name":"라이너드레싱공구"}]},{"parentPath":"공구/특수공구/엔진전용공구/밸브 작업","parentId":"00dfc0c9-4330-493f-b3e0-c834a7b61a43","children":[{"name":"밸브시트가공기"},{"name":"밸브래핑공구"}]},{"parentPath":"공구/특수공구/엔진전용공구","parentId":"fdf87c9a-c28c-4cbf-aaff-6d261ec69afd","children":[{"name":"연료계통 작업","children":[{"name":"인젝터인출공구"},{"name":"아토마이저분해공구"}]},{"name":"크랭크축 작업","children":[{"name":"크랭크축회전공구"}]}]},{"parentPath":"공구/특수공구/엔진전용공구/베어링 작업","parentId":"d43e1954-de26-42a7-bf05-f5d11a6b9c6c","children":[{"name":"베어링히터"},{"name":"베어링회전공구"}]},{"parentPath":"공구/특수공구/유압특수공구/유압구동","parentId":"83f92ddf-ae45-4e12-90a4-d818ced63b6d","children":[{"name":"전동 유압펌프"},{"name":"에어 유압펌프"}]},{"parentPath":"공구/특수공구/유압특수공구","parentId":"f8a87387-73c1-42a1-943c-c45d7927995f","children":[{"name":"유압부속품","children":[{"name":"고압호스"},{"name":"퀵커플러"},{"name":"매니폴드"}]}]},{"parentPath":"공구/특수공구","parentId":"b045b74d-64f7-4db3-9983-4f06dd7a1fa7","children":[{"name":"시험·검사공구","children":[{"name":"압력시험","children":[{"name":"수압테스트펌프"},{"name":"누설시험기"}]},{"name":"연료계통시험","children":[{"name":"인젝터테스터"}]}]}]},{"parentPath":"공구/계측공구/길이·치수측정/기본측정","parentId":"e9136b06-10c7-4157-ae25-747fba211249","children":[{"name":"철자"},{"name":"직선자"},{"name":"원주자"}]},{"parentPath":"공구/계측공구/길이·치수측정/정밀측정","parentId":"4390d03f-814e-473b-99a0-69bff20f233b","children":[{"name":"하이트게이지"},{"name":"홀테스트"},{"name":"텔레스코픽게이지"}]},{"parentPath":"공구/계측공구/간극·변위측정/간극측정","parentId":"b80dc0c4-e060-457e-8fd4-bc01ef2c16af","children":[{"name":"와이어게이지"}]},{"parentPath":"공구/계측공구","parentId":"72420c58-573e-40d7-8c02-2bd26b8cde55","children":[{"name":"각도·수평측정","children":[{"name":"수평계","children":[{"name":"기포수평계"},{"name":"디지털수평계"},{"name":"정밀수평계"}]},{"name":"각도계","children":[{"name":"각도기"},{"name":"디지털각도계"}]}]},{"name":"두께측정","children":[{"name":"두께측정기","children":[{"name":"초음파두께측정기"},{"name":"도막두께측정기"}]}]},{"name":"회전·진동측정","children":[{"name":"회전측정","children":[{"name":"회전계"},{"name":"스트로보스코프"}]},{"name":"진동측정","children":[{"name":"진동계"}]}]},{"name":"토크·하중측정","children":[{"name":"하중측정","children":[{"name":"로드셀"},{"name":"크레인스케일"}]},{"name":"토크측정","children":[{"name":"토크테스터"}]}]},{"name":"정렬측정","children":[{"name":"정렬측정기","children":[{"name":"레이저얼라인먼트"}]}]},{"name":"표면측정","children":[{"name":"표면측정기","children":[{"name":"표면조도계"},{"name":"경도계"}]}]},{"name":"육안검사","children":[{"name":"검사장비","children":[{"name":"산업용내시경"},{"name":"검사거울"}]}]}]},{"parentPath":"공구/계측공구/가스측정공구","parentId":"291bf268-d070-44b0-a389-374b00f2153b","children":[{"name":"단일가스측정기","children":[{"name":"산소측정기"},{"name":"일산화탄소측정기"}]}]},{"parentPath":"공구/계측공구/계측보조공구","parentId":"b0e365c1-8568-45d2-837d-6c7d2112b5b4","children":[{"name":"교정·기준공구","children":[{"name":"블록게이지"},{"name":"기준링"},{"name":"기준봉"}]}]},{"parentPath":"공구/계측공구/계측보조공구/게이지고정공구","parentId":"af245e7c-c88c-44ab-a051-468d18f92ffb","children":[{"name":"측정스탠드"},{"name":"인디케이터홀더"}]},{"parentPath":"공구/용접공구/용접장비","parentId":"392cab48-9a7f-4139-985b-5ec5742299b1","children":[{"name":"플럭스코어드 아크용접","children":[{"name":"FCAW 용접기"}]},{"name":"와이어공급장비","children":[{"name":"와이어피더"}]}]},{"parentPath":"공구/용접공구/절단장비","parentId":"3812797a-c2c3-4d7b-ad1d-de69db212f95","children":[{"name":"가우징장비","children":[{"name":"가우징토치"},{"name":"가우징기"}]}]},{"parentPath":"공구/용접공구/용접부속품","parentId":"b363e6e7-eb04-4556-97e6-580617b9a92c","children":[{"name":"고정공구","children":[{"name":"용접자석"},{"name":"용접클램프"}]}]},{"parentPath":"공구/용접공구/용접부속품/케이블·클램프","parentId":"a3d52e0b-1ba1-4781-bf8e-ce860b8293e4","children":[{"name":"용접케이블 커넥터"}]},{"parentPath":"공구/용접공구","parentId":"9ce80f6e-5379-45a6-9f69-64491232b6d1","children":[{"name":"용접보조장비","children":[{"name":"건조장비","children":[{"name":"용접봉건조기"},{"name":"용접봉보온통"}]},{"name":"가열장비","children":[{"name":"예열기"},{"name":"가열토치"}]}]},{"name":"용접검사공구","children":[{"name":"용접게이지","children":[{"name":"필렛게이지"},{"name":"용접측정게이지"}]}]}]},{"parentPath":null,"parentId":null,"children":[{"name":"장비","children":[{"name":"전기장비","children":[{"name":"전원공급장비","children":[{"name":"발전기"},{"name":"변압기"},{"name":"분전반"}]},{"name":"전원연결장비","children":[{"name":"전선릴"},{"name":"연장선"},{"name":"멀티탭"},{"name":"변환플러그"}]}]},{"name":"조명장비","children":[{"name":"작업조명","children":[{"name":"LED 작업등"},{"name":"투광등"},{"name":"방폭등"}]}]},{"name":"공압장비","children":[{"name":"공기공급장비","children":[{"name":"에어콤프레셔"},{"name":"에어탱크"}]},{"name":"공기연결장비","children":[{"name":"에어호스"},{"name":"에어릴"},{"name":"에어매니폴드"}]}]},{"name":"환기장비","children":[{"name":"송풍·배기장비","children":[{"name":"송풍기"},{"name":"배풍기"},{"name":"플렉시블덕트"}]}]},{"name":"세척장비","children":[{"name":"세척기","children":[{"name":"고압세척기"},{"name":"초음파세척기"},{"name":"부품세척기"}]}]},{"name":"청소장비","children":[{"name":"집진·흡입장비","children":[{"name":"산업용청소기"},{"name":"집진기"}]}]},{"name":"펌프장비","children":[{"name":"이송펌프","children":[{"name":"수중펌프"},{"name":"오일펌프"},{"name":"드럼펌프"}]}]},{"name":"운반장비","children":[{"name":"수동운반장비","children":[{"name":"대차"},{"name":"핸드파레트"}]},{"name":"동력운반장비","children":[{"name":"지게차"},{"name":"전동파레트"}]}]},{"name":"작업설비","children":[{"name":"작업대","children":[{"name":"작업테이블"},{"name":"이동식작업대"},{"name":"정반"}]},{"name":"고소작업설비","children":[{"name":"사다리"},{"name":"우마"},{"name":"이동식비계"}]}]},{"name":"보관장비","children":[{"name":"공구보관","children":[{"name":"공구함"},{"name":"공구가방"},{"name":"이동식공구대"}]},{"name":"자재보관","children":[{"name":"파레트"},{"name":"부품박스"},{"name":"적재함"}]}]},{"name":"공작기계","children":[{"name":"가공장비","children":[{"name":"선반"},{"name":"밀링머신"},{"name":"프레스"},{"name":"보링머신"}]}]},{"name":"통신장비","children":[{"name":"현장통신","children":[{"name":"무전기"},{"name":"무전기충전기"}]}]},{"name":"냉난방장비","children":[{"name":"냉난방기","children":[{"name":"산업용선풍기"},{"name":"이동식에어컨"},{"name":"난방용열풍기"}]}]}]}]},{"parentPath":"자재","parentId":"4ee64e58-181e-4ca5-8e65-617ae024e619","children":[{"name":"체결자재","children":[{"name":"와셔류","children":[{"name":"평와셔"},{"name":"스프링와셔"},{"name":"동와셔"},{"name":"특수와셔"}]},{"name":"나사류","children":[{"name":"피스"},{"name":"세트스크류"},{"name":"탭핑스크류"}]},{"name":"핀류","children":[{"name":"분할핀"},{"name":"평행핀"},{"name":"스프링핀"},{"name":"테이퍼핀"}]},{"name":"고정링류","children":[{"name":"스냅링"},{"name":"E링"},{"name":"C링"}]},{"name":"나사산보수재","children":[{"name":"헬리코일"},{"name":"나사산인서트"}]}]},{"name":"철강·비철자재","children":[{"name":"판재류","children":[{"name":"철판"},{"name":"스테인리스판"},{"name":"동판"},{"name":"알루미늄판"},{"name":"함석판"}]},{"name":"봉재류","children":[{"name":"환봉"},{"name":"사각봉"},{"name":"육각봉"}]},{"name":"형강류","children":[{"name":"앵글"},{"name":"채널"},{"name":"평철"},{"name":"H빔"}]},{"name":"관재류","children":[{"name":"원형파이프"},{"name":"각파이프"},{"name":"스테인리스파이프"}]},{"name":"조정재류","children":[{"name":"심플레이트"},{"name":"심테이프"},{"name":"라이너판"}]},{"name":"망재류","children":[{"name":"철망"},{"name":"타공판"}]}]},{"name":"배관·유공압자재","children":[{"name":"배관피팅","children":[{"name":"엘보"},{"name":"티"},{"name":"니플"},{"name":"배관소켓"},{"name":"유니온"},{"name":"레듀서"}]},{"name":"밸브류","children":[{"name":"볼밸브"},{"name":"체크밸브"},{"name":"니들밸브"}]},{"name":"호스류","children":[{"name":"고무호스"},{"name":"투명호스"},{"name":"우레탄호스"}]},{"name":"연결부속","children":[{"name":"원터치피팅"},{"name":"커플링"},{"name":"호스니플"}]},{"name":"고정부속","children":[{"name":"호스밴드"},{"name":"배관고정클램프"}]},{"name":"마감부속","children":[{"name":"플러그"},{"name":"캡"},{"name":"블라인드플랜지"}]}]},{"name":"씰·가스켓자재","children":[{"name":"오링류","children":[{"name":"오링"}]},{"name":"씰류","children":[{"name":"오일씰"},{"name":"더스트씰"},{"name":"유압씰"},{"name":"백업링"}]},{"name":"가스켓류","children":[{"name":"고무가스켓"},{"name":"금속가스켓"},{"name":"시트가스켓"}]},{"name":"패킹류","children":[{"name":"글랜드패킹"},{"name":"테프론패킹"}]},{"name":"시트류","children":[{"name":"고무시트"},{"name":"테프론시트"},{"name":"가스켓시트"}]}]},{"name":"절삭·연마소모품","children":[{"name":"절단석","children":[{"name":"그라인더절단석"},{"name":"고속절단석"}]},{"name":"연마석","children":[{"name":"연삭석"},{"name":"옵셋연마석"},{"name":"추지석"}]},{"name":"연마디스크","children":[{"name":"플랩디스크"},{"name":"파이버디스크"},{"name":"폴리싱디스크"}]},{"name":"연마지","children":[{"name":"사포"},{"name":"벨트사포"}]},{"name":"연마부속","children":[{"name":"부직포"},{"name":"스카치브라이트"},{"name":"양모패드"}]},{"name":"브러시류","children":[{"name":"컵브러시"},{"name":"휠브러시"},{"name":"엔드브러시"}]},{"name":"천공소모품","children":[{"name":"드릴비트"},{"name":"홀쏘"},{"name":"마그드릴커터"},{"name":"센터핀"}]},{"name":"절삭날","children":[{"name":"톱날"},{"name":"컷쏘날"},{"name":"밴드쏘날"},{"name":"커터날"}]},{"name":"연마제","children":[{"name":"래핑컴파운드"},{"name":"광택제"}]}]},{"name":"화학·유지자재","children":[{"name":"윤활유","children":[{"name":"엔진오일"},{"name":"기어오일"},{"name":"유압유"},{"name":"절삭유"}]},{"name":"그리스","children":[{"name":"일반그리스"},{"name":"고온그리스"},{"name":"몰리브덴그리스"}]},{"name":"윤활·방청제","children":[{"name":"다목적윤활제"},{"name":"침투윤활제"},{"name":"방청제"}]},{"name":"소착방지제","children":[{"name":"안티시즈"},{"name":"동구리스"}]},{"name":"세척제","children":[{"name":"파츠클리너"},{"name":"탈지제"},{"name":"세정제"}]},{"name":"접착제","children":[{"name":"순간접착제"},{"name":"에폭시"},{"name":"금속보수제"}]},{"name":"나사고정제","children":[{"name":"나사고정액"}]},{"name":"실링제","children":[{"name":"액상가스켓"},{"name":"실리콘"},{"name":"배관실링제"}]},{"name":"도장재","children":[{"name":"페인트"},{"name":"프라이머"},{"name":"신너"},{"name":"스프레이"}]},{"name":"비파괴검사제","children":[{"name":"PT 침투액"},{"name":"PT 현상액"},{"name":"PT 세척액"}]}]},{"name":"일반소모자재","children":[{"name":"청소용품","children":[{"name":"백색면걸레"},{"name":"보루"},{"name":"산업용와이퍼"},{"name":"흡착포"}]},{"name":"테이프류","children":[{"name":"청테이프"},{"name":"절연테이프"},{"name":"마스킹테이프"},{"name":"테프론테이프"}]},{"name":"결속용품","children":[{"name":"케이블타이"},{"name":"철사"},{"name":"결속밴드"}]},{"name":"마킹용품","children":[{"name":"페인트마카"},{"name":"유성매직"},{"name":"석필"},{"name":"블루잉페이스트"}]},{"name":"포장용품","children":[{"name":"랩"},{"name":"에어캡"},{"name":"지퍼백"},{"name":"포장박스"}]},{"name":"보양자재","children":[{"name":"비닐"},{"name":"천막"},{"name":"합판"},{"name":"고무매트"},{"name":"보양시트"}]},{"name":"보온자재","children":[{"name":"보온재"},{"name":"유리섬유포"},{"name":"알루미늄테이프"}]},{"name":"목재류","children":[{"name":"각목"},{"name":"목재받침"},{"name":"목재쐐기"}]}]},{"name":"전기자재","children":[{"name":"전선류","children":[{"name":"전선"},{"name":"전원케이블"},{"name":"접지선"}]},{"name":"연결자재","children":[{"name":"전원플러그"},{"name":"콘센트"},{"name":"커넥터"},{"name":"압착단자"}]},{"name":"보호자재","children":[{"name":"수축튜브"},{"name":"케이블보호관"}]},{"name":"전기부품","children":[{"name":"차단기"},{"name":"퓨즈"},{"name":"스위치"}]},{"name":"전지류","children":[{"name":"건전지"},{"name":"코인배터리"}]}]}]},{"parentPath":"공구/용접공구/용접소모품/토치소모품","parentId":"119338d9-1cbf-4919-9df3-8d318f832110","children":[{"name":"콘택트팁"},{"name":"가스노즐"}]},{"parentPath":"공구/용접공구/용접소모품","parentId":"109bb7f8-4c37-4eb7-9222-9452a553cd58","children":[{"name":"가우징소모품","children":[{"name":"가우징봉"}]},{"name":"절단소모품","children":[{"name":"절단화구"},{"name":"플라즈마팁"},{"name":"전극"}]},{"name":"산업용가스","children":[{"name":"산소"},{"name":"LPG"},{"name":"아르곤"},{"name":"CO₂"},{"name":"혼합가스"}]},{"name":"용접보조재","children":[{"name":"스패터방지제"},{"name":"노즐클리너"}]}]},{"parentPath":"안전용품","parentId":"73e3cde5-bc8b-415d-85ac-01c57f15cf5f","children":[{"name":"머리보호구","children":[{"name":"안전모부속품","children":[{"name":"턱끈"},{"name":"내피"}]}]},{"name":"눈·안면보호구","children":[{"name":"보호면","children":[{"name":"용접면"},{"name":"자동차광용접면"},{"name":"안면보호구"}]}]},{"name":"청력보호구","children":[{"name":"귀보호구","children":[{"name":"귀마개"},{"name":"귀덮개"}]}]},{"name":"손보호구","children":[{"name":"장갑","children":[{"name":"면장갑"},{"name":"코팅장갑"},{"name":"니트릴장갑"},{"name":"용접장갑"},{"name":"절단방지장갑"}]}]},{"name":"발보호구","children":[{"name":"안전화","children":[{"name":"일반안전화"},{"name":"안전장화"},{"name":"절연화"}]}]},{"name":"추락방지용품","children":[{"name":"안전대부속품","children":[{"name":"죔줄"},{"name":"추락방지대"}]},{"name":"추락방지설비","children":[{"name":"안전블록"},{"name":"생명줄"}]}]},{"name":"화재예방용품","children":[{"name":"소방용품","children":[{"name":"소화기"},{"name":"소화포"}]},{"name":"화기작업용품","children":[{"name":"용접불티방지포"},{"name":"방염포"},{"name":"용접차광막"}]}]},{"name":"현장통제용품","children":[{"name":"통제용품","children":[{"name":"라바콘"},{"name":"안전띠"},{"name":"안전표지판"}]}]},{"name":"에너지차단용품","children":[{"name":"LOTO","children":[{"name":"잠금장치"},{"name":"잠금태그"},{"name":"차단기 잠금장치"}]}]},{"name":"비상대응용품","children":[{"name":"응급용품","children":[{"name":"구급함"},{"name":"세안장치"}]},{"name":"구조용품","children":[{"name":"구조삼각대"},{"name":"구조용윈치"},{"name":"구명조끼"}]}]},{"name":"환경보호용품","children":[{"name":"유출대응용품","children":[{"name":"오일흡착포"},{"name":"유출방지턱"},{"name":"Spill Kit"}]}]}]},{"parentPath":"특수","parentId":"951bc6b5-25e8-47e2-8406-01112c6c6952","children":[{"name":"용접·가공지그","children":[{"name":"용접고정지그"},{"name":"드릴가이드"},{"name":"센터링지그"}]},{"name":"전용브라켓","children":[{"name":"고정브라켓"},{"name":"서포트브라켓"}]},{"name":"전용어댑터","children":[{"name":"유압어댑터"},{"name":"체결어댑터"}]},{"name":"전용받침대","children":[{"name":"실린더커버받침대"},{"name":"피스톤받침대"}]},{"name":"전용운반구","children":[{"name":"부품운반대"},{"name":"전용파레트"}]},{"name":"시험용치구","children":[{"name":"압력시험치구"},{"name":"누설시험치구"}]},{"name":"기타제작품","children":[{"name":"자체설계품"},{"name":"외주제작품"}]}]}]'::jsonb;
BEGIN
    SELECT * INTO v_result FROM public.inventory_apply_category_additions(v_payload);
    RAISE NOTICE 'inventory category additions: inserted=%, reused=%',
        v_result.inserted_count, v_result.reused_count;
END $$;
