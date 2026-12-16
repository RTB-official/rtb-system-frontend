-- ① 로그인 전 아이디 → 이메일 찾기 함수 (2026-12-16)
--
-- 왜: 로그인 화면이 로그인 전에 profiles 표를 직접 읽어 이메일을 찾았다.
--     그 때문에 profiles 에 "로그인 안 한 사람도 전부 읽기" 정책이 있었고,
--     공개 키(화면 JS 에 들어 있음)만으로 직원 전원의 이메일 · 전화 · 주소 · 생년월일이 읽혔다.
--     이 함수는 아이디 하나를 받아 이메일 하나만 돌려준다. 다른 칸은 내주지 않는다.
--
-- 이 파일은 추가만 한다. 지금 돌려도 기존 화면 · 배치 검토 프로그램에 영향이 없다.
-- (공개 읽기를 실제로 막는 것은 ③ 20261216090200_close_anon_access.sql)

create or replace function public.get_login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  -- 저장된 아이디가 "brian.ko_01b7a9" 처럼 꼬리가 붙어 있어도 "brian.ko" 로 찾는다.
  -- 정확히 같은 아이디를 먼저 고른다. 입력의 % _ \ 는 글자 그대로 비교한다.
  with q as (
    select btrim(p_username) as u
  )
  select p.email
  from public.profiles p, q
  where length(q.u) between 1 and 100
    and (
      p.username = q.u
      or p.username like replace(replace(replace(q.u, '\', '\\'), '%', '\%'), '_', '\_') || '\_%'
    )
  order by (p.username = q.u) desc, p.username
  limit 1;
$$;

revoke all on function public.get_login_email(text) from public;
grant execute on function public.get_login_email(text) to anon, authenticated;

comment on function public.get_login_email(text) is
  '로그인 전: 아이디로 로그인용 이메일 하나만 돌려준다. profiles 를 로그인 없이 열지 않기 위한 함수 (2026-12-16).';
