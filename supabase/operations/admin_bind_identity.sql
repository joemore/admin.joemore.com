-- SEC-003, per-operator provisioning (after 005). Replace the two values with
-- the existing Supabase UUID and verified Access JWT sub from the intended
-- human identity at the configured issuer. Never paste an assertion/token.
-- A collision or previously provisioned mapping aborts for separate review.
begin;
do $bind$
declare target uuid:='<EXISTING_AUTH_USER_UUID>'; subject text:='<VERIFIED_ACCESS_SUB>';
begin
  if left(subject,1)='<' or not exists(select from public.admin_users where user_id=target and is_active)
    then raise exception 'Provide a verified Access subject and active existing member'; end if;
  insert into private.admin_access_bindings(user_id,access_subject) values(target,subject);
end;
$bind$;
commit;
