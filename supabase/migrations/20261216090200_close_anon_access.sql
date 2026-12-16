-- ③ 로그인 안 한 사람(anon)이 DB 를 읽고 부르던 것 막기 (2026-12-16)
--
-- 꼭 이 순서 뒤에 돌린다:
--   1) ① 20261216090000_login_email_rpc.sql 을 돌렸다
--   2) 새 로그인 코드가 운영(rtb-kor.com)에 배포됐다
--   3) 배치 검토 프로그램(rtb-leave-schedule)을 새 로그인 코드로 다시 빌드해 나눠 줬다 — 아니면 그 프로그램 로그인이 막힌다
--
-- 왜 (2026-12-16 공개 키로 확인):
--   - profiles 22줄(이메일 · 전화 · 주소 · 생년월일 · 권한), board_posts, calendar_events 가 로그인 없이 읽혔다
--   - get_work_log_editor_names 같은 DB 함수가 로그인 없이 불렸다 (함수 실행 권한이 기본으로 모두에게 열려 있다)
--
-- 무엇을 하나:
--   1) profiles 의 로그인 전 조회 정책을 지운다 (이제 ① 함수가 대신한다)
--   2) public 스키마 정책 중 anon · public 에 열린 것을 authenticated 전용으로 (조건은 그대로 → 로그인한 사람은 그대로)
--   3) 표 · 시퀀스 권한에서 anon 을 뺀다 (RLS 가 꺼진 표가 있어도 로그인 없이 못 건드리게)
--   4) 함수 실행 권한에서 anon · public 을 뺀다. 지금 authenticated · service_role 이 쓸 수 있던 함수는
--      그대로 쓸 수 있게 하나씩 다시 준다 (원래 막혀 있던 것을 새로 열지는 않는다)
--   5) ① 함수만 anon 에게 다시 연다
--   6) 앞으로 postgres 로 만드는 표 · 함수도 anon 에게 자동으로 열리지 않게
--
-- 먼저 무엇이 바뀌는지 보려면 (읽기만):
--   select tablename, policyname, cmd, roles from pg_policies
--    where schemaname = 'public' and roles && array['public','anon']::name[] order by 1, 2;
--
-- 2026-12-16 운영에 실행함 — 새 로그인 화면 배포 전에 돌려 로그인이 막혀, 임시로 로그인용 칸만 다시 열었다
--   (20261216090300_temp_login_columns.sql). 새 화면 · 배치 검토 프로그램 새 판이 나가면 그 파일 아래쪽 쿼리로 닫는다.
-- 되돌리기: 정책 이름이 NOTICE 로 찍힌다. 필요하면 alter policy "<이름>" on public.<표> to public; 으로 되돌린다.
-- 한 묶음(트랜잭션)이다. 중간에 오류가 나면 아무것도 바뀌지 않는다.

begin;

-- 1)
drop policy if exists "profiles_select_username_for_login" on public.profiles;

-- 2)
do $$
declare
  r record;
  n int := 0;
begin
  for r in
    select tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and roles && array['public', 'anon']::name[]
  loop
    execute format('alter policy %I on public.%I to authenticated', r.policyname, r.tablename);
    raise notice '로그인 전용으로 바꿈: %.%', r.policyname, r.tablename;
    n := n + 1;
  end loop;
  raise notice '바꾼 정책: %개', n;
end
$$;

-- 3)
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- 4)
do $$
declare
  f record;
  had_auth boolean;
  had_service boolean;
  n int := 0;
begin
  for f in
    select p.oid, p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public'
       and p.prokind in ('f', 'p')
       -- 확장(extension)이 만든 함수는 건드리지 않는다
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    had_auth := has_function_privilege('authenticated', f.oid, 'EXECUTE');
    had_service := has_function_privilege('service_role', f.oid, 'EXECUTE');
    execute format('revoke execute on function %s from public, anon', f.sig);
    if had_auth then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
    if had_service then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
    n := n + 1;
  end loop;
  raise notice 'anon 실행 권한을 뺀 함수: %개', n;
end
$$;

-- 5)
grant execute on function public.get_login_email(text) to anon;

-- 6)
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon;

commit;
