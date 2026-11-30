-- SEC-002/003 post-deployment catalog checks. Read-only, no user rows or secrets.
-- All result rows must report PASS. Run after each Admin/Viewer schema change.
begin read only;
with callers(role) as (values('anon'),('authenticated'),('service_role')),
content(rel) as (values('public.media_assets'),('public.photography_items'),('public.photography_tags'),
  ('public.photography_item_tags'),('public.photography_albums'),('public.photography_album_items')),
checks(name,ok) as (
 select 'Known scene implementation',private.admin_scene_version() in ('06','07','pre-dashboard')
 union all select 'Restricted table and column grants removed',not exists(select from callers cross join content where
   has_any_column_privilege(role,rel,'SELECT,INSERT,UPDATE,REFERENCES') or has_table_privilege(role,rel,'DELETE,TRIGGER,TRUNCATE'))
 union all select 'Restricted RPCs closed',not exists(select from callers cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in ('private','public') and (left(p.proname,11)='s2v__admin_' or p.proname='s2v__require_member' or
   left(p.proname,6)='admin_' or p.proname in ('photography_list','photography_edit_items','photography_order_album'))
   and has_function_privilege(role,p.oid,'EXECUTE'))
 union all select 'Minimal own-membership access retained',has_table_privilege('authenticated','public.admin_users','SELECT') and
   (select relforcerowsecurity and relrowsecurity from pg_class where oid='public.admin_users'::regclass) and
   not exists(select from callers where has_any_column_privilege(role,'public.admin_users','INSERT,UPDATE,REFERENCES') or
   has_table_privilege(role,'public.admin_users','DELETE,TRIGGER,TRUNCATE'))
 union all select 'Backend role isolation',not exists(select from callers where pg_has_role(role,'joemore_admin_backend','MEMBER'))
   and pg_has_role('authenticator','joemore_admin_backend','MEMBER') and exists(select from pg_roles where rolname='joemore_admin_backend'
   and not (rolcanlogin or rolbypassrls or rolsuper or rolcreaterole or rolcreatedb or rolreplication))
 union all select 'Private mapping operator-only',not exists(select from (select role from callers union all select 'joemore_admin_backend') c
   where has_any_column_privilege(c.role,'private.admin_access_bindings','SELECT,INSERT,UPDATE,REFERENCES') or
   has_table_privilege(c.role,'private.admin_access_bindings','DELETE,TRIGGER,TRUNCATE'))
 union all select 'Viewer lifecycle retained',not exists(select from pg_proc p where p.pronamespace='public'::regnamespace
   and left(p.proname,14)='s2v__creation_' and not has_function_privilege('service_role',p.oid,'EXECUTE'))
) select name,case when ok then 'PASS' else 'CHECK SETUP' end as result from checks;
commit;
