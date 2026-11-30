-- SEC-002/003, production permission cutover. Requires explicit approval,
-- migration 005, an isolated rehearsal, the new Admin tested on a protected
-- canary, operator-pinned verified TOTP and a working super-admin/admin AAL2
-- session on that canary. Review operations/admin_boundary_catalog.sql before
-- execution. No rows, Auth factors, Viewer lifecycle or storage grants change.
-- Re-run after any separately approved installation/rollback of scene 06/07,
-- before restoring public gateway traffic. Already-installed graphs supported.
-- Recovery: rollback the transaction on failure. After commit keep direct user
-- grants closed, run operations/admin_boundary_verify.sql and restore the
-- rehearsed guarded Admin image/configuration. See task-02 report 05.
begin;
set local lock_timeout='5s';
select private.admin_scene_version() as recognized_viewer_contract;

do $gate$
begin
  if not exists(select from private.admin_access_bindings b join auth.sessions s on s.user_id=b.user_id
    cross join lateral (select private.admin_session_context(b.user_id,s.id,b.access_subject) as ctx) c
    where (ctx->>'verified_session_factor')::boolean and ctx->>'role' in ('super_admin','admin')) then
    raise exception 'Complete the protected Admin canary and pin a verified administrator factor first';
  end if;
end;
$gate$;

-- REVOKE on the table alone cannot reliably remove all column grants. Remove
-- explicit per-column grants as well. The Viewer uses its own scene RPCs,
-- schema and Storage policy; none relies on these six content tables.
do $cutover$
declare rel regclass; cols text; routine regprocedure;
begin
  foreach rel in array array['public.media_assets'::regclass,'public.photography_items'::regclass,
    'public.photography_tags'::regclass,'public.photography_item_tags'::regclass,
    'public.photography_albums'::regclass,'public.photography_album_items'::regclass]
  loop
    execute format('revoke all privileges on table %s from public,anon,authenticated,service_role',rel);
    select string_agg(quote_ident(attname),', ' order by attnum) into cols
      from pg_attribute where attrelid=rel and attnum>0 and not attisdropped;
    execute format('revoke all privileges (%s) on %s from public,anon,authenticated,service_role',cols,rel);
  end loop;
  for routine in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('private','public') and (left(p.proname,11)='s2v__admin_' or p.proname='s2v__require_member')
  loop
    execute format('revoke all privileges on function %s from public,anon,authenticated,service_role',routine);
  end loop;
end;
$cutover$;
revoke all on function public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text),
  public.photography_order_album(uuid,uuid[]),public.photography_list(jsonb) from public,anon,authenticated,service_role;
-- Membership provisioning belongs to the operator. No app needs the old
-- service principal's public-schema default grants on this membership table.
revoke all privileges on table public.admin_users from service_role, anon, public;
revoke all privileges (user_id,role,is_active,created_at,created_by) on public.admin_users from service_role,anon,public;
-- Assert effective privileges, including those inherited from other roles.
do $check$
declare subject text; rel regclass; routine regprocedure;
begin
  foreach subject in array array['anon','authenticated','service_role'] loop
    foreach rel in array array['public.media_assets'::regclass,'public.photography_items'::regclass,
      'public.photography_tags'::regclass,'public.photography_item_tags'::regclass,
      'public.photography_albums'::regclass,'public.photography_album_items'::regclass]
    loop
      if has_any_column_privilege(subject,rel,'SELECT,INSERT,UPDATE,REFERENCES') or
         has_table_privilege(subject,rel,'DELETE,TRIGGER,TRUNCATE') then
        raise exception 'Unexpected inherited privilege on % via %; inspect role memberships',rel,subject;
      end if;
    end loop;
    for routine in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') and (left(p.proname,11)='s2v__admin_' or p.proname='s2v__require_member'
      or left(p.proname,6)='admin_' or p.proname in ('photography_list','photography_edit_items','photography_order_album'))
    loop
      if has_function_privilege(subject,routine,'EXECUTE') then
        raise exception 'Unexpected routine privilege on % via %; review ACLs',routine,subject;
      end if;
    end loop;
    if pg_has_role(subject,'joemore_admin_backend','MEMBER') or
       has_any_column_privilege(subject,'public.admin_users','INSERT,UPDATE,REFERENCES') or
       has_table_privilege(subject,'public.admin_users','DELETE,TRIGGER,TRUNCATE') then
      raise exception 'Unexpected role or membership management rights via %', subject;
    end if;
  end loop;
  if not has_table_privilege('authenticated','public.admin_users','SELECT') then
    raise exception 'Own membership lookup unavailable';
  end if;
end;
$check$;
notify pgrst,'reload schema';
commit;
