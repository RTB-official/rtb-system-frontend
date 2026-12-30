-- 항만안전교육 포털 계정을 한 번에 조회한다.
-- 관리자는 전체, 그 외에는 본인 계정만 돌려준다.

create or replace function public.list_port_safety_accounts()
returns table (
    user_id uuid,
    portal_login_id text,
    portal_password text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        raise exception '항만안전교육 포털 계정을 볼 권한이 없습니다.';
    end if;

    return query
    select
        a.user_id,
        a.portal_login_id,
        s.decrypted_secret
    from public.profile_port_safety_accounts a
    left join vault.decrypted_secrets s on s.id = a.password_secret_id
    where public.is_admin()
       or a.user_id = auth.uid();
end;
$$;

revoke all on function public.list_port_safety_accounts() from public;
grant execute on function public.list_port_safety_accounts() to authenticated;
