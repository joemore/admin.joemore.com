-- SEC-002/003. Read-only preflight. Run as postgres, archive this result in the
-- restricted release evidence; no application, identity or object rows read.
-- Confirm runtime PGRST_DB_SCHEMAS separately in Portainer (environment-backed
-- PostgREST settings may be absent here). Require private schemas unexposed.
begin read only;
select jsonb_pretty(jsonb_build_object(
  'server_version',current_setting('server_version'),
  'database_pgrst_schemas',current_setting('pgrst.db_schemas',true),
  'relations',(select jsonb_agg(jsonb_build_object('relation',c.oid::regclass::text,'kind',c.relkind,
     'owner',pg_get_userbyid(c.relowner),'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,'acl',c.relacl::text)
     order by c.oid::regclass::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname in ('public','private','s2v__private','storage') and c.relkind in ('r','p','v','m')),
  'column_acls',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,a.attname,a.attacl::text))
      from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private','s2v__private','storage') and a.attacl is not null and not a.attisdropped),
  'policies',(select jsonb_agg(to_jsonb(p)) from pg_policies p where schemaname in ('public','private','s2v__private','storage')),
  'routines',(select jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,
     'owner',pg_get_userbyid(p.proowner),'security_definer',p.prosecdef,'acl',p.proacl::text,
     'search_path',(select split_part(v,'=',2) from unnest(p.proconfig)v where v like 'search_path=%'),
     'body_sha256',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')) order by p.oid::regprocedure::text)
     from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private','s2v__private')
       and not exists (select from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')),
  'default_acls',(select jsonb_agg(to_jsonb(d)) from pg_default_acl d),
  'role_memberships',(select jsonb_agg(jsonb_build_array(pg_get_userbyid(m.member),pg_get_userbyid(m.roleid),
      m.admin_option)) from pg_auth_members m where pg_get_userbyid(m.member) in
      ('anon','authenticated','service_role','authenticator','joemore_admin_backend')),
  'publication_tables',(select jsonb_agg(jsonb_build_array(pubname,schemaname,tablename)) from pg_publication_tables
      where schemaname in ('public','private','s2v__private','storage')),
  'dependent_views',(select jsonb_agg(distinct jsonb_build_array(n.nspname,c.relname,v.oid::regclass::text))
      from pg_depend d join pg_rewrite rw on rw.oid=d.objid and d.classid='pg_rewrite'::regclass
      join pg_class v on v.oid=rw.ev_class join pg_class c on c.oid=d.refobjid and d.refclassid='pg_class'::regclass
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private','s2v__private') and v.oid<>c.oid),
  'auth_columns',(select jsonb_agg(jsonb_build_array(table_name,column_name,udt_name)) from information_schema.columns
      where table_schema='auth' and ((table_name='sessions' and column_name in ('id','user_id','aal','not_after','factor_id'))
        or (table_name='mfa_factors' and column_name in ('id','user_id','factor_type','status'))))
)) as security_catalog;
commit;
