-- profiles 권한 칸 지키기 (2026-12-17)
--
-- 문제: 수정 정책 profiles_update_own_or_admin 이 「자기 줄이면 어떤 칸이든」 허용한다.
--       is_admin() 은 profiles.role = 'admin' 만 보므로, 직원이 자기 role 을 'admin' 으로 바꾸면 관리자가 된다.
--       팀(department) · 직급(position) 도 권한 판단에 쓰인다 (공무팀 · 대표).
--
-- 고침: 관리자가 아닌 사람이 role · department · position · username · id 를 바꾸면 저장을 거절한다.
--       값을 그대로 보내면 통과한다 (회원 관리 화면은 본인 정보 저장 때 팀 · 직급을 원래 값으로 함께 보낸다).
--       서버 키(service_role) · SQL Editor 는 auth.uid() 가 없으므로 막지 않는다.
--
-- 팀 · 직급을 본인이 바꿀 수 있게 하려면 아래 두 줄(department, position)을 지우고 실행한다.

create or replace function public.profiles_guard_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if public.is_admin() then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.role is distinct from old.role
     or new.username is distinct from old.username
     or new.department is distinct from old.department
     or new.position is distinct from old.position
  then
    raise exception '권한 칸(role · 팀 · 직급 · 아이디)은 관리자만 바꿀 수 있습니다.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.profiles_guard_privileged_columns() from public, anon, authenticated;

drop trigger if exists profiles_guard_privileged_columns on public.profiles;

create trigger profiles_guard_privileged_columns
  before update on public.profiles
  for each row
  execute function public.profiles_guard_privileged_columns();

-- 되돌리기:
--   drop trigger if exists profiles_guard_privileged_columns on public.profiles;
--   drop function if exists public.profiles_guard_privileged_columns();
