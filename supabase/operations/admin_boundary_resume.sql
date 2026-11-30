-- SEC-002/003 recovery. Replace the faulty guarded image/credential/config
-- and confirm the issuer/audience and role ownership first. This restores the
-- single dedicated role to PostgREST; it grants nothing to a user or Viewer.
-- Run admin_boundary_verify.sql and the signed-in smoke before routing traffic.
begin;
do $check$
begin
  if exists(select from pg_roles where rolname='joemore_admin_backend' and
    (rolcanlogin or rolbypassrls or rolsuper or rolcreaterole or rolcreatedb or rolreplication))
    or exists(select from (values('anon'),('authenticated'),('service_role')) r(name)
      where pg_has_role(name,'joemore_admin_backend','MEMBER')) then
    raise exception 'Unexpected backend-role attributes or memberships; keep the origin offline';
  end if;
end;
$check$;
grant joemore_admin_backend to authenticator;
notify pgrst,'reload schema';
commit;
