-- 계측공구: 초록 마크(디지털/다이얼/깊이) 항목 추가 및 정렬 정리
DO $$
DECLARE
  v_basic uuid;
  v_precision uuid;
  v_displacement uuid;
  v_pressure uuid;
BEGIN
  SELECT c.id INTO v_basic
  FROM public.inventory_categories c
  JOIN public.inventory_categories p ON p.id = c.parent_id
  JOIN public.inventory_categories g ON g.id = p.parent_id
  WHERE g.name = '계측공구' AND p.name = '길이·치수측정' AND c.name = '기본측정'
  LIMIT 1;

  SELECT c.id INTO v_precision
  FROM public.inventory_categories c
  JOIN public.inventory_categories p ON p.id = c.parent_id
  JOIN public.inventory_categories g ON g.id = p.parent_id
  WHERE g.name = '계측공구' AND p.name = '길이·치수측정' AND c.name = '정밀측정'
  LIMIT 1;

  SELECT c.id INTO v_displacement
  FROM public.inventory_categories c
  JOIN public.inventory_categories p ON p.id = c.parent_id
  JOIN public.inventory_categories g ON g.id = p.parent_id
  WHERE g.name = '계측공구' AND p.name = '간극·변위측정' AND c.name = '변위측정'
  LIMIT 1;

  SELECT c.id INTO v_pressure
  FROM public.inventory_categories c
  JOIN public.inventory_categories p ON p.id = c.parent_id
  JOIN public.inventory_categories g ON g.id = p.parent_id
  WHERE g.name = '계측공구' AND p.name = '압력측정' AND c.name = '압력계'
  LIMIT 1;

  IF v_basic IS NULL OR v_precision IS NULL OR v_displacement IS NULL OR v_pressure IS NULL THEN
    RAISE EXCEPTION '계측공구 상위 카테고리를 찾지 못했습니다';
  END IF;

  -- 기본측정: 이름 정리
  UPDATE public.inventory_categories
  SET name = '버니어캘리퍼스', sort_order = 30, is_active = true, updated_at = now()
  WHERE parent_id = v_basic AND lower(name) IN ('버니어 캘리퍼스', '버니어캘리퍼스');

  UPDATE public.inventory_categories
  SET name = '버니어깊이게이지', sort_order = 60, is_active = true, updated_at = now()
  WHERE parent_id = v_basic AND lower(name) IN ('깊이게이지', '버니어깊이게이지');

  -- 기본측정 정렬 + 신규
  PERFORM public.inventory_ensure_category(v_basic, '줄자', 10);
  PERFORM public.inventory_ensure_category(v_basic, '직각자', 20);
  PERFORM public.inventory_ensure_category(v_basic, '버니어캘리퍼스', 30);
  PERFORM public.inventory_ensure_category(v_basic, '디지털캘리퍼스', 40);
  PERFORM public.inventory_ensure_category(v_basic, '다이얼캘리퍼스', 50);
  PERFORM public.inventory_ensure_category(v_basic, '버니어깊이게이지', 60);
  PERFORM public.inventory_ensure_category(v_basic, '디지털깊이게이지', 70);

  -- 정밀측정
  PERFORM public.inventory_ensure_category(v_precision, '외측마이크로미터', 10);
  PERFORM public.inventory_ensure_category(v_precision, '디지털외측마이크로미터', 20);
  PERFORM public.inventory_ensure_category(v_precision, '내측마이크로미터', 30);
  PERFORM public.inventory_ensure_category(v_precision, '디지털내측마이크로미터', 40);
  PERFORM public.inventory_ensure_category(v_precision, '깊이마이크로미터', 50);
  PERFORM public.inventory_ensure_category(v_precision, '디지털깊이마이크로미터', 60);
  PERFORM public.inventory_ensure_category(v_precision, '실린더게이지', 70);
  PERFORM public.inventory_ensure_category(v_precision, '디지털실린더게이지', 80);

  -- 변위측정
  PERFORM public.inventory_ensure_category(v_displacement, '다이얼게이지', 10);
  PERFORM public.inventory_ensure_category(v_displacement, '디지털인디케이터', 20);
  PERFORM public.inventory_ensure_category(v_displacement, '다이얼테스트인디케이터', 30);

  -- 압력계
  PERFORM public.inventory_ensure_category(v_pressure, '압력게이지', 10);
  PERFORM public.inventory_ensure_category(v_pressure, '디지털압력게이지', 20);
  PERFORM public.inventory_ensure_category(v_pressure, '진공게이지', 30);
  PERFORM public.inventory_ensure_category(v_pressure, '차압계', 40);
END $$;
