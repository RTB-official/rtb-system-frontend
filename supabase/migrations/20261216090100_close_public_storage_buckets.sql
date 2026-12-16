-- ② Supabase 저장소: 로그인 없이 목록 · 내려받기가 되던 것 막기 (2026-12-16)
--
-- 왜: personal-expense-receipts · board-attachments · board-option-images 가 공개 버킷이고
--     storage.objects 에 "누구나(public) 읽기" 정책이 있어, 공개 키만으로
--     개인 지출 영수증 255장의 목록을 받고 내려받을 수 있었다.
--
-- 영향: 운영 화면(rtb-kor.com)은 이미 13개 버킷을 R2 로 읽고 쓰고, R2 에 없는 파일만
--       로그인한 사람의 서명 주소로 Supabase 사본을 읽는다 → 화면은 그대로.
--       email-assets 는 메일 그림이라 공개 버킷으로 남긴다(공개 주소는 아래 정책과 상관없이 열린다).
--       스위치가 꺼진 배포(예: Vercel 에 VITE_FILE_STORAGE_BUCKETS 가 없다면)는 위 세 버킷 그림이 안 보이게 된다.
--
-- 먼저 무엇이 바뀌는지 보려면 (읽기만):
--   select id, public from storage.buckets order by id;
--   select policyname, cmd, roles from pg_policies
--    where schemaname = 'storage' and tablename = 'objects' and roles && array['public','anon']::name[];
--
-- 한 묶음(트랜잭션)이다. 중간에 오류가 나면 아무것도 바뀌지 않는다.

begin;

update storage.buckets
   set public = false
 where id in ('personal-expense-receipts', 'board-attachments', 'board-option-images');

-- 로그인 안 한 사람(anon)까지 포함하던 정책을 로그인한 사람(authenticated) 전용으로.
-- 조건(USING / WITH CHECK)은 그대로라 로그인한 사람의 동작은 바뀌지 않는다.
do $$
declare
  r record;
  n int := 0;
begin
  for r in
    select policyname
      from pg_policies
     where schemaname = 'storage'
       and tablename = 'objects'
       and roles && array['public', 'anon']::name[]
  loop
    execute format('alter policy %I on storage.objects to authenticated', r.policyname);
    raise notice '로그인 전용으로 바꿈: %', r.policyname;
    n := n + 1;
  end loop;
  raise notice '바꾼 저장소 정책: %개', n;
end
$$;

commit;
