-- SEC-002/003, additive preparation. Run once as postgres in Studio after Admin
-- 001–004. First run operations/admin_boundary_catalog.sql; compare that report
-- with the source and rehearse on an isolated catalog-matched restore. Auth
-- sessions/mfa_factors must match GoTrue 2.197.0. No users, factors, scene RPCs
-- or business rows are changed. Old callers remain available until 006.
-- Rollback before cutover: leave these dormant objects, remove Admin's scoped
-- credential, revoke joemore_admin_backend from authenticator. Restore the
-- grant before resuming. Never restore permissive legacy ACLs on a public API.
begin;
set local lock_timeout = '5s';

-- Fail on unfamiliar or partly installed scene schemas. Supabase Studio can
-- also run this fingerprint check after a planned Viewer contract upgrade.
create function private.admin_scene_version() returns text
language plpgsql stable security invoker set search_path = '' as $fn$
declare
  version text;
  routine record;
  expected text;
  actual text;
  installed integer;
begin
  select count(*) into installed from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname = 's2v__creation_begin';
  if installed <> 1 then raise exception 'Unknown Viewer reservation contract; stop and compare catalogs'; end if;
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into actual from pg_proc p
    where p.oid = to_regprocedure('public.s2v__creation_resolve(text)');
  version := case actual
    when '8d59e26cc66dc2f6f11003ba2895fca083ff6b5ad753b95629ebb16efbd9b28b' then 'pre-dashboard'
    when 'f38e78d96c271d1a4d58527d5298c1adf492c26484274ff1e9d90e196d52bc28' then '06'
    when '0f3dfd7f648e66ed3fe59d28878e2c826d1d0297719a4a17d60c47ee663466e2' then '07'
  end;
  if version is null then raise exception 'Unknown Viewer resolver; stop and compare catalogs'; end if;
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into actual from pg_proc p where p.oid =
    to_regprocedure(case when version = '07' then 'public.s2v__creation_begin(text,text,text[],jsonb,jsonb)'
                         else 'public.s2v__creation_begin(jsonb,text,jsonb)' end);
  if actual is null or not (case version
    when 'pre-dashboard' then actual in ('a073645362b8620bbf6565d27b32a4e5970b384a264c5ab3ecc9fd2b37bca5da',
                                          '35b1c9284707d2d8b1a7e37092a92ff8c4975b31be27c1bd92dc8d5bc35707fd')
    when '06' then actual = '35b1c9284707d2d8b1a7e37092a92ff8c4975b31be27c1bd92dc8d5bc35707fd'
    when '07' then actual = 'fedef161d32852733fe3b5dc9aed0907aba2d7bc3a10d101c5fa16b8de4513cb' end)
  then raise exception 'Unknown reservation implementation; stop and compare catalogs'; end if;
  select count(*) into installed from pg_proc p join pg_namespace n on p.pronamespace=n.oid
    where n.nspname in ('public','private') and (left(p.proname,11)='s2v__admin_' or p.proname='s2v__require_member');
  if installed <> (case when version='pre-dashboard' then 0 else 7 end) then
    raise exception 'Partial or additional dashboard RPCs; stop and compare catalogs';
  end if;
  if version <> 'pre-dashboard' then
    for routine in select * from (values
      ('private.s2v__require_member(boolean)','65d5521618fadefdf9be957a5548e890cc0ff780ed0f49157cfad4cc0dda8f9c',false),
      ('private.s2v__admin_creations(timestamptz,uuid)','19b3dd85740b34b0c61c9d84894da5dc5221a7e7be51b3b963e618ff4bfaa959',true),
      ('private.s2v__admin_edit_expiry(uuid,timestamptz,timestamptz)','470f8b20187b73b64212dd729747b9a58aae7e107b1e4147199113cb9608438f',true),
      ('private.s2v__admin_open_preview(uuid)',case when version='06'
         then 'ff339f87341a382e5e31f94f48973e99c3f2d5854ed03173faa62b64c198e65b'
         else '7b94c67ddc8d530b5941f06f671ddb4456af239c86c2a345d6df676b331273ff' end,true)
    ) as known(signature, fingerprint, definer)
    loop
      select encode(sha256(convert_to(p.prosrc,'UTF8')), 'hex') into expected from pg_proc p
        where p.oid=to_regprocedure(routine.signature) and p.prosecdef=routine.definer
          and p.proconfig @> array['search_path=""'];
      if expected is distinct from routine.fingerprint then
        raise exception 'Unrecognized dashboard function %; stop and compare catalogs', routine.signature;
      end if;
    end loop;
  end if;
  return version;
end;
$fn$;
revoke all on function private.admin_scene_version() from public, anon, authenticated, service_role;
select private.admin_scene_version() as recognized_viewer_contract;

create role joemore_admin_backend nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
grant joemore_admin_backend to authenticator;
grant usage on schema public, private to joemore_admin_backend;
-- Keep every current or future membership UUID protected from Auth deletion,
-- including inactive and not-yet-mapped members. Explicit membership removal
-- by an operator stays possible. Changing a password updates the same Auth row.
do $membership$
begin
  if not exists(select from pg_constraint where conrelid='public.admin_users'::regclass
     and conname='admin_users_user_id_fkey' and contype='f' and confrelid='auth.users'::regclass
     and confdeltype='c' and conkey=array[(select attnum from pg_attribute
       where attrelid='public.admin_users'::regclass and attname='user_id')] and confkey=array[
       (select attnum from pg_attribute where attrelid='auth.users'::regclass and attname='id')]) then
    raise exception 'Unknown admin membership foreign key; compare with 001 before preparing the boundary';
  end if;
end;
$membership$;
alter table public.admin_users drop constraint admin_users_user_id_fkey,
  add constraint admin_users_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;

create table private.admin_access_bindings (
  user_id uuid primary key references public.admin_users(user_id) on delete cascade,
  access_subject text not null unique check (length(access_subject) between 1 and 255 and access_subject=btrim(access_subject)),
  pinned_factor_id uuid unique
);
-- A pin deliberately survives factor deletion. An unrelated replacement never
-- inherits a prior pin. Only a trusted operator can set or change either field.
alter table private.admin_access_bindings enable row level security;
revoke all on private.admin_access_bindings from public, anon, authenticated, service_role, joemore_admin_backend;

create function private.admin_session_context(p_user_id uuid, p_session_id uuid, p_access_subject text)
returns jsonb language sql stable security definer set search_path='' as $fn$
  select jsonb_build_object('user_id', m.user_id, 'role',m.role,'created_at',m.created_at,
    'created_by',m.created_by,'is_active',m.is_active,'pinned_factor_id',b.pinned_factor_id,
    'verified_session_factor',coalesce(s.aal::text='aal2' and s.factor_id=b.pinned_factor_id and f.id is not null,false))
  from public.admin_users m
  join private.admin_access_bindings b on b.user_id=m.user_id and b.access_subject=p_access_subject
  join auth.sessions s on s.id=p_session_id and s.user_id=m.user_id
  left join auth.mfa_factors f on f.id=b.pinned_factor_id and f.user_id=m.user_id
    and f.factor_type::text='totp' and f.status::text='verified'
  where m.user_id=p_user_id and m.is_active and m.role in ('editor','admin','super_admin')
    and (s.not_after is null or s.not_after > statement_timestamp())
$fn$;
create function public.admin_session_context(p_user_id uuid, p_session_id uuid, p_access_subject text)
returns jsonb language sql stable security invoker set search_path='' as $fn$
  select private.admin_session_context(p_user_id,p_session_id,p_access_subject)
$fn$;

create function private.admin_request_actor() returns uuid
language sql stable security invoker set search_path='' as $fn$
  with headers as (select nullif(current_setting('request.headers',true),'')::jsonb as h),
  actor as (select private.admin_session_context((h->>'x-admin-user-id')::uuid,
    (h->>'x-admin-session-id')::uuid,h->>'x-admin-access-subject') as ctx from headers)
  select (ctx->>'user_id')::uuid from actor where (ctx->>'verified_session_factor')::boolean
$fn$;
revoke all on function private.admin_session_context(uuid,uuid,text),
  public.admin_session_context(uuid,uuid,text), private.admin_request_actor()
  from public, anon, authenticated, service_role;
grant execute on function private.admin_session_context(uuid,uuid,text),
  public.admin_session_context(uuid,uuid,text), private.admin_request_actor() to joemore_admin_backend;

-- Every content statement checks the live actor. CRUD is limited to the
-- operations needed by the current Admin stores. Per-insert attribution uses
-- the same UUID as the verified request, including INSERT ... RETURNING.
grant select,insert,update on public.media_assets,public.photography_items,public.photography_tags to joemore_admin_backend;
grant select,insert,update,delete on public.photography_albums to joemore_admin_backend;
grant select,insert,delete on public.photography_item_tags,public.photography_album_items to joemore_admin_backend;
grant execute on function public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text),
  public.photography_order_album(uuid,uuid[]), public.photography_list(jsonb) to joemore_admin_backend;
do $policies$
declare rel regclass;
begin
  foreach rel in array array['public.media_assets'::regclass,'public.photography_items'::regclass,
    'public.photography_tags'::regclass,'public.photography_albums'::regclass,
    'public.photography_item_tags'::regclass,'public.photography_album_items'::regclass]
  loop
    if not exists(select from pg_class where oid=rel and relrowsecurity and relforcerowsecurity) then
      raise exception 'Expected forced RLS on %',rel;
    end if;
    execute format('create policy scoped_admin_content on %s for all to joemore_admin_backend
      using ((select private.admin_request_actor()) is not null) with check ((select private.admin_request_actor()) is not null)',rel);
  end loop;
end;
$policies$;
create policy scoped_upload_attribution on public.media_assets as restrictive for insert to joemore_admin_backend
  with check (uploaded_by=(select private.admin_request_actor()));
create policy scoped_upload_attribution on public.photography_items as restrictive for insert to joemore_admin_backend
  with check (uploaded_by=(select private.admin_request_actor()));

-- Reuse the installed 06 / 07 locking, capacity, alias lifetime and resolver
-- semantics. The old implementation reads auth.uid(), so supply it for this
-- function's dynamic scope only, after verifying the live session and pin.
-- The function-level settings automatically restore both JWT GUCs on return.
create function private.admin_creation_operation(p_operation text,p_user_id uuid,p_session_id uuid,p_access_subject text,
  p_before_time timestamptz,p_before_id uuid,p_creation_id uuid,p_expected_expires_at timestamptz,p_expires_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' set request.jwt.claims=''
set request.jwt.claim.sub='' as $fn$
declare ctx jsonb := private.admin_session_context(p_user_id,p_session_id,p_access_subject);
begin
  if (ctx->>'verified_session_factor')::boolean is distinct from true
    or (p_operation='edit' and ctx->>'role' not in ('admin','super_admin')) then
    raise exception 'Verified administrative session required' using errcode='42501';
  end if;
  if to_regprocedure('private.s2v__admin_creations(timestamptz,uuid)') is null then
    raise exception 'Creations dashboard is not installed' using errcode='0A000';
  end if;
  perform set_config('request.jwt.claim.sub',p_user_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user_id,'is_anonymous',false)::text,true);
  case p_operation
    when 'list' then return private.s2v__admin_creations(p_before_time,p_before_id);
    when 'preview' then return private.s2v__admin_open_preview(p_creation_id);
    when 'edit' then return private.s2v__admin_edit_expiry(p_creation_id,p_expected_expires_at,p_expires_at);
    else raise exception 'Unknown creation operation' using errcode='22023';
  end case;
end;
$fn$;
create function public.admin_creation_list(p_user_id uuid,p_session_id uuid,p_access_subject text,
  p_before_time timestamptz default null,p_before_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $fn$
  select private.admin_creation_operation('list',p_user_id,p_session_id,p_access_subject,p_before_time,p_before_id,null,null,null)
$fn$;
create function public.admin_creation_preview(p_user_id uuid,p_session_id uuid,p_access_subject text,p_creation_id uuid)
returns jsonb language sql security invoker set search_path='' as $fn$
  select private.admin_creation_operation('preview',p_user_id,p_session_id,p_access_subject,null,null,p_creation_id,null,null)
$fn$;
create function public.admin_creation_edit_expiry(p_user_id uuid,p_session_id uuid,p_access_subject text,
  p_creation_id uuid,p_expected_expires_at timestamptz,p_expires_at timestamptz)
returns jsonb language sql security invoker set search_path='' as $fn$
  select private.admin_creation_operation('edit',p_user_id,p_session_id,p_access_subject,null,null,p_creation_id,p_expected_expires_at,p_expires_at)
$fn$;
revoke all on function private.admin_creation_operation(text,uuid,uuid,text,timestamptz,uuid,uuid,timestamptz,timestamptz),
  public.admin_creation_list(uuid,uuid,text,timestamptz,uuid),public.admin_creation_preview(uuid,uuid,text,uuid),
  public.admin_creation_edit_expiry(uuid,uuid,text,uuid,timestamptz,timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function private.admin_creation_operation(text,uuid,uuid,text,timestamptz,uuid,uuid,timestamptz,timestamptz),
  public.admin_creation_list(uuid,uuid,text,timestamptz,uuid),public.admin_creation_preview(uuid,uuid,text,uuid),
  public.admin_creation_edit_expiry(uuid,uuid,text,uuid,timestamptz,timestamptz) to joemore_admin_backend;

-- Owner-specific default ACLs can also grant access to other named roles.
-- Remove any such inherited-at-creation grantees from these NEW objects;
-- preserve the deliberate per-function grants to the dedicated backend role.
do $defaults$
declare item record;
begin
  for item in select p.oid::regprocedure as routine, r.rolname as grantee
    from pg_proc p cross join lateral aclexplode(p.proacl) a join pg_roles r on r.oid=a.grantee
    where p.oid in ('private.admin_scene_version()'::regprocedure, 'private.admin_session_context(uuid,uuid,text)'::regprocedure,
      'public.admin_session_context(uuid,uuid,text)'::regprocedure, 'private.admin_request_actor()'::regprocedure,
      'private.admin_creation_operation(text,uuid,uuid,text,timestamptz,uuid,uuid,timestamptz,timestamptz)'::regprocedure,
      'public.admin_creation_list(uuid,uuid,text,timestamptz,uuid)'::regprocedure,
      'public.admin_creation_preview(uuid,uuid,text,uuid)'::regprocedure,
      'public.admin_creation_edit_expiry(uuid,uuid,text,uuid,timestamptz,timestamptz)'::regprocedure)
      and a.grantee<>p.proowner and (r.rolname<>'joemore_admin_backend' or p.proname='admin_scene_version')
  loop
    execute format('revoke all privileges on function %s from %I',item.routine,item.grantee);
  end loop;
  for item in select distinct r.rolname as grantee from pg_class c cross join lateral aclexplode(c.relacl) a
    join pg_roles r on r.oid=a.grantee where c.oid='private.admin_access_bindings'::regclass and a.grantee<>c.relowner
  loop
    execute format('revoke all privileges on table private.admin_access_bindings from %I',item.grantee);
  end loop;
end;
$defaults$;
notify pgrst,'reload schema';
commit;
