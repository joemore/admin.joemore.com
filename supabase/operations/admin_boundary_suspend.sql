-- SEC-002/003 emergency containment or pre-cutover recovery. As postgres,
-- first take the Admin origin out of rotation. After 006, this also leaves
-- all end-user and shared service-role content access closed. Before 006 the
-- legacy public Data API grants still exist: keep affected public Data routes
-- isolated during recovery. No UUID, role mapping, factors or content change.
begin;
revoke joemore_admin_backend from authenticator;
select case when not pg_has_role('authenticator','joemore_admin_backend','MEMBER')
            then 'SUSPENDED' else 'CHECK INHERITED MEMBERSHIP' end as admin_backend;
notify pgrst,'reload schema';
commit;
