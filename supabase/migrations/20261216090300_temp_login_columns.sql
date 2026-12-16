-- ④ 임시: 예전 로그인 화면이 쓰는 칸만 로그인 없이 다시 열기 (2026-12-16 운영에 실행함)
--
-- 왜: ③ 20261216090200_close_anon_access.sql 을 새 로그인 화면 배포보다 먼저 돌려서,
--     운영(rtb-kor.com)의 예전 로그인 화면과 배치 검토 프로그램 exe 가 로그인 전 profiles 조회에 막혔다.
--     예전 코드가 읽는 칸(id · email · name · username · role · position · department)만 연다.
--     전화 · 주소 · 생년월일 같은 다른 칸은 계속 막힌다.

grant select (id, email, name, username, role, position, department) on public.profiles to anon;
create policy "profiles_select_username_for_login_tmp" on public.profiles for select to anon using (true);

-- 닫기 — 새 로그인 화면이 운영에 나가고, 배치 검토 프로그램 새 판을 나눠 준 뒤에 실행한다:
--   drop policy if exists "profiles_select_username_for_login_tmp" on public.profiles;
--   revoke select on public.profiles from anon;
