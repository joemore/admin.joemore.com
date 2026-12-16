-- Read-only. Expect every column to be true. No media or key data is returned.
with tables as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r' and c.relname in (
    'photography_items','photography_tags','photography_item_tags',
    'photography_albums','photography_album_items')
), functions as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in (
    'photography_edit_items','photography_list','photography_order_album')
)
select
  (select count(*)=3 from information_schema.columns where table_schema='public' and table_name='photography_items'
    and ((column_name in ('trashed_at','publish_until') and data_type='timestamp with time zone')
         or (column_name='deletion_state' and data_type='jsonb' and is_nullable='NO'))) as recovery_columns,
  exists(select 1 from pg_constraint where conrelid='public.photography_items'::regclass
    and conname='photography_trash_state' and convalidated) as trash_state_enforced,
  (select count(*)=5 and bool_and(relrowsecurity and relforcerowsecurity) from tables) as forced_rls,
  not exists (select 1 from tables t cross join unnest(array['anon','authenticated']) r
    where has_table_privilege(r,t.oid,'select,insert,update,delete,truncate')
       or has_any_column_privilege(r,t.oid,'select,insert,update')) as browser_tables_denied,
  (select bool_and(has_table_privilege('service_role',t.oid,privilege))
     from tables t cross join unnest(array['select','insert','update','delete']) privilege) as service_tables_enabled,
  (select count(*)=3 and bool_and(not prosecdef and coalesce('search_path=""'=any(proconfig),false)
    and has_function_privilege('service_role',oid,'execute')
    and not has_function_privilege('anon',oid,'execute')
    and not has_function_privilege('authenticated',oid,'execute')) from functions) as service_only_rpcs,
  to_regprocedure('public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text,jsonb,boolean)') is not null
    and to_regprocedure('public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text)') is null as versioned_edits,
  (select count(*)=4 from pg_trigger where tgenabled='O' and (
    (tgrelid='public.photography_items'::regclass and tgname in ('photography_guard_trash','photography_items_touch')) or
    (tgrelid='public.photography_albums'::regclass and tgname='photography_cover_change') or
    (tgrelid='public.photography_album_items'::regclass and tgname='photography_membership_change')
  )) as item_and_album_guards;
