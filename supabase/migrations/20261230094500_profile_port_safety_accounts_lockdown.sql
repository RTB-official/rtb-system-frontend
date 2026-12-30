-- 항만안전교육 포털 계정 권한 보강
-- 내부 헬퍼·트리거 함수는 API로 호출하지 못하게 하고, 테이블에도 본인/관리자 정책을 둔다.

revoke all on function public.can_access_port_safety_account(uuid) from public, anon, authenticated;
revoke all on function public.delete_port_safety_vault_secret() from public, anon, authenticated;

drop policy if exists port_safety_select_own_or_admin on public.profile_port_safety_accounts;
create policy port_safety_select_own_or_admin
on public.profile_port_safety_accounts
for select
to authenticated
using (auth.uid() = user_id or public.is_admin());

drop policy if exists port_safety_insert_own_or_admin on public.profile_port_safety_accounts;
create policy port_safety_insert_own_or_admin
on public.profile_port_safety_accounts
for insert
to authenticated
with check (auth.uid() = user_id or public.is_admin());

drop policy if exists port_safety_update_own_or_admin on public.profile_port_safety_accounts;
create policy port_safety_update_own_or_admin
on public.profile_port_safety_accounts
for update
to authenticated
using (auth.uid() = user_id or public.is_admin())
with check (auth.uid() = user_id or public.is_admin());

drop policy if exists port_safety_delete_admin_only on public.profile_port_safety_accounts;
create policy port_safety_delete_admin_only
on public.profile_port_safety_accounts
for delete
to authenticated
using (public.is_admin());
