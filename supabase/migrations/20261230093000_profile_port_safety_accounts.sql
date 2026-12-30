-- 항만안전교육 포털 계정 (2026-12-30)
-- ID는 전용 테이블에 두고, 비밀번호는 Vault에 암호화한다.
-- 조회·저장은 본인 또는 role = admin 만 할 수 있다. 테이블은 Data API로 열지 않는다.

create table if not exists public.profile_port_safety_accounts (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    portal_login_id text,
    password_secret_id uuid,
    updated_at timestamptz not null default now()
);

comment on table public.profile_port_safety_accounts is
    '구성원별 항만안전교육 포털 ID. 비밀번호 원문은 두지 않고 vault secret id만 보관한다.';

alter table public.profile_port_safety_accounts enable row level security;

revoke all on table public.profile_port_safety_accounts from public, anon, authenticated;

create or replace function public.can_access_port_safety_account(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select
        auth.uid() is not null
        and p_user_id is not null
        and (
            auth.uid() = p_user_id
            or public.is_admin()
        );
$$;

revoke all on function public.can_access_port_safety_account(uuid) from public;
grant execute on function public.can_access_port_safety_account(uuid) to authenticated;

create or replace function public.get_port_safety_account(p_user_id uuid)
returns table (
    portal_login_id text,
    portal_password text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.can_access_port_safety_account(p_user_id) then
        raise exception '항만안전교육 포털 계정을 볼 권한이 없습니다.';
    end if;

    return query
    select
        a.portal_login_id,
        s.decrypted_secret
    from public.profile_port_safety_accounts a
    left join vault.decrypted_secrets s on s.id = a.password_secret_id
    where a.user_id = p_user_id;
end;
$$;

revoke all on function public.get_port_safety_account(uuid) from public;
grant execute on function public.get_port_safety_account(uuid) to authenticated;

create or replace function public.save_port_safety_account(
    p_user_id uuid,
    p_login_id text,
    p_password text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_login_id text := nullif(btrim(coalesce(p_login_id, '')), '');
    v_password text := nullif(p_password, '');
    v_secret_id uuid;
    v_secret_name text := 'port_safety_pw_' || p_user_id::text;
begin
    if not public.can_access_port_safety_account(p_user_id) then
        raise exception '항만안전교육 포털 계정을 수정할 권한이 없습니다.';
    end if;

    if not exists (select 1 from public.profiles p where p.id = p_user_id) then
        raise exception '구성원을 찾을 수 없습니다.';
    end if;

    select a.password_secret_id
      into v_secret_id
      from public.profile_port_safety_accounts a
     where a.user_id = p_user_id;

    if v_password is not null then
        if v_secret_id is null then
            v_secret_id := vault.create_secret(
                v_password,
                v_secret_name,
                '항만안전교육 포털 비밀번호'
            );
        else
            perform vault.update_secret(v_secret_id, v_password);
        end if;
    end if;

    insert into public.profile_port_safety_accounts (
        user_id,
        portal_login_id,
        password_secret_id,
        updated_at
    )
    values (
        p_user_id,
        v_login_id,
        v_secret_id,
        now()
    )
    on conflict (user_id) do update
    set
        portal_login_id = excluded.portal_login_id,
        password_secret_id = coalesce(excluded.password_secret_id, public.profile_port_safety_accounts.password_secret_id),
        updated_at = now();
end;
$$;

revoke all on function public.save_port_safety_account(uuid, text, text) from public;
grant execute on function public.save_port_safety_account(uuid, text, text) to authenticated;

create or replace function public.delete_port_safety_vault_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if old.password_secret_id is not null then
        delete from vault.secrets where id = old.password_secret_id;
    end if;
    return old;
end;
$$;

revoke all on function public.delete_port_safety_vault_secret() from public;

drop trigger if exists trg_delete_port_safety_vault_secret on public.profile_port_safety_accounts;
create trigger trg_delete_port_safety_vault_secret
after delete on public.profile_port_safety_accounts
for each row
execute function public.delete_port_safety_vault_secret();
