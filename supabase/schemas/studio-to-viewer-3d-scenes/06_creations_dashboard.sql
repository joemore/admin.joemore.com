-- Apply once, after Admin 001/002 and Viewer capacity upgrade 05, as the owner of 02.
begin;

do $check$
declare
  reservation regprocedure := to_regprocedure('public.s2v__creation_begin(jsonb,text,jsonb)');
  source text;
begin
  if obj_description(reservation, 'pg_proc') is distinct from 's2v__ creation begin, capacity v2' then
    raise exception 'Install Viewer 05_capacity_rpc.sql before the Creations dashboard';
  end if;
  -- 05 keeps quotas inside the reservation function. Fail closed if a customized
  -- installation changed them. Review both values together on any future upgrade.
  select p.prosrc into source from pg_proc p where p.oid = reservation;
  if source !~* 'max_creations\s+constant\s+bigint\s*:=\s*100\s*;'
     or source !~* 'max_delivery_bytes\s+constant\s+bigint\s*:=\s*1073741824\s*;' then
    raise exception 'Capacity RPC limits differ from version 05; review the dashboard quotas';
  end if;
  if obj_description(to_regprocedure('public.s2v__creation_resolve(text)'), 'pg_proc')
      is distinct from 's2v__ creation RPC, installation v1' then
    raise exception 'Expected the v1 Viewer resolver';
  end if;
end;
$check$;

-- The publish RPC still assigns exactly 48 hours. Only the new edit operation
-- changes the deadline of an already-live publication.
alter table s2v__private.s2v__creations drop constraint s2v__publication_deadline,
  add constraint s2v__publication_deadline check (
    (published_at is null and expires_at is null) or
    (published_at is not null and expires_at is not null and published_at >= staged_at
      and isfinite(expires_at) and expires_at >= published_at)
  );

create index s2v__creations_admin_order on s2v__private.s2v__creations (staged_at desc, id desc);
create table s2v__private.s2v__admin_previews (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  creation_id uuid not null references s2v__private.s2v__creations(id) on delete cascade,
  issued_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > issued_at)
);
create index s2v__admin_previews_creation on s2v__private.s2v__admin_previews
  (creation_id, issued_at desc, token_hash);
alter table s2v__private.s2v__admin_previews enable row level security;
revoke all on table s2v__private.s2v__admin_previews from public, anon, authenticated, service_role;
grant select on table s2v__private.s2v__admin_previews to service_role;

-- Supabase's exposed RPCs below are invokers. Only the private implementation
-- functions cross the table privilege boundary, checking the request identity
-- themselves even when called directly. Never accept an identity from a caller.
create function private.s2v__require_member(p_edit boolean) returns void
language plpgsql stable security invoker set search_path = ''
as $fn$
begin
  if coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or not exists (
    select 1 from public.admin_users m where m.user_id = auth.uid() and m.is_active
      and (m.role in ('admin','super_admin') or (m.role = 'editor' and not p_edit))
  ) then
    raise exception 'Active Admin membership required' using errcode = '42501';
  end if;
end;
$fn$;

create function private.s2v__admin_creations(p_before_time timestamptz, p_before_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $fn$
declare
  snapshot_time timestamptz := statement_timestamp();
  page jsonb;
begin
  perform private.s2v__require_member(false);
  if (p_before_time is null) <> (p_before_id is null) or not isfinite(p_before_time) then
    raise exception 'Invalid creation cursor' using errcode = '22023';
  end if;
  with candidates as materialized (
    select c.id, c.scene_id, c.template_revision, c.staged_at, c.state, c.published_at, c.expires_at
    from s2v__private.s2v__creations c
    where p_before_time is null or (c.staged_at, c.id) < (p_before_time, p_before_id)
    order by c.staged_at desc, c.id desc limit 26
  ), visible as (
    select * from candidates order by staged_at desc, id desc limit 25
  )
  select jsonb_build_object(
    'server_now', snapshot_time,
    'rows', (select coalesce(jsonb_agg(to_jsonb(v) order by v.staged_at desc, v.id desc), '[]') from visible v),
    'has_more', exists(select 1 from candidates offset 25),
    'summary', (select jsonb_build_object(
      'active_creations', count(*) filter (where c.state = 'ready' and c.expires_at > snapshot_time),
      'tracked_creations', count(*), 'creation_limit', 100,
      'reserved_delivery_bytes', (select coalesce(sum(f.byte_size),0) from s2v__private.s2v__creation_files f),
      'delivery_byte_limit', 1073741824
    ) from s2v__private.s2v__creations c)
  ) into page;
  return page;
end;
$fn$;

create function private.s2v__admin_edit_expiry(
  p_creation_id uuid, p_expected_expires_at timestamptz, p_expires_at timestamptz
) returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  creation record;
begin
  perform private.s2v__require_member(true);
  -- Keep the timestamp readable by the four-digit-year API and Viewer clients.
  if p_expected_expires_at is null or not isfinite(p_expected_expires_at)
     or p_expires_at is null or not isfinite(p_expires_at)
     or p_expires_at >= timestamptz '10000-01-01 00:00:00+00' then
    raise exception 'Invalid expiry timestamp' using errcode = '22023';
  end if;
  -- Wait on the same parent row that cleanup claims. Inspect the locked current
  -- version and sample the clock AFTER waiting, even inside a longer transaction.
  select c.state, c.published_at, c.expires_at into creation
    from s2v__private.s2v__creations c where c.id = p_creation_id for update;
  if not found then raise exception 'Creation was removed' using errcode = 'P0002'; end if;
  if creation.state <> 'ready' or creation.expires_at <= clock_timestamp() then
    raise exception 'Creation is no longer editable' using errcode = '55000';
  end if;
  if creation.expires_at <> p_expected_expires_at then
    raise exception 'Another operator changed the deadline' using errcode = '40001';
  end if;
  if p_expires_at < creation.published_at then
    raise exception 'Expiry must be on or after publication' using errcode = '22023';
  end if;
  update s2v__private.s2v__creations c set expires_at = p_expires_at where c.id = p_creation_id
    returning c.id, c.scene_id, c.template_revision, c.staged_at, c.state, c.published_at, c.expires_at
    into creation;
  return to_jsonb(creation) || jsonb_build_object('server_now', clock_timestamp());
end;
$fn$;

create function private.s2v__admin_open_preview(p_creation_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  creation record;
  issued timestamptz;
  raw_token text;
  preview_deadline timestamptz;
begin
  perform private.s2v__require_member(false);
  -- Serialize issuers to enforce the bound, including concurrent opens.
  select c.state, c.expires_at, c.scene_id, c.template_revision into creation
    from s2v__private.s2v__creations c where c.id = p_creation_id for update;
  if not found then raise exception 'Creation was removed' using errcode = 'P0002'; end if;
  issued := clock_timestamp();
  if creation.state <> 'ready' or creation.expires_at <= issued then
    raise exception 'Creation is no longer available for preview' using errcode = '55000';
  end if;
  delete from s2v__private.s2v__admin_previews p where p.creation_id = p_creation_id
    and (p.expires_at <= issued or p.token_hash in (
      select previous.token_hash from s2v__private.s2v__admin_previews previous
      where previous.creation_id = p_creation_id order by previous.issued_at desc, previous.token_hash offset 7
    ));
  -- Two random v4 UUIDs supply 244 random bits in Viewer's existing 64-hex format.
  -- Generating here prevents a caller from choosing or reassigning a known token.
  raw_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  preview_deadline := issued + interval '15 minutes';
  insert into s2v__private.s2v__admin_previews(token_hash, creation_id, issued_at, expires_at)
    values (encode(sha256(convert_to(raw_token,'UTF8')), 'hex'), p_creation_id, issued, preview_deadline);
  return jsonb_build_object('token', raw_token, 'scene_id', creation.scene_id,
    'template_revision', creation.template_revision, 'expires_at', least(preview_deadline, creation.expires_at));
end;
$fn$;

create function public.s2v__admin_creations(p_before_time timestamptz default null, p_before_id uuid default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.s2v__admin_creations(p_before_time, p_before_id) $$;
create function public.s2v__admin_edit_expiry(
  p_creation_id uuid, p_expected_expires_at timestamptz, p_expires_at timestamptz
) returns jsonb language sql security invoker set search_path = ''
as $$ select private.s2v__admin_edit_expiry(p_creation_id, p_expected_expires_at, p_expires_at) $$;
create function public.s2v__admin_open_preview(p_creation_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.s2v__admin_open_preview(p_creation_id) $$;

revoke all on function private.s2v__require_member(boolean),
  private.s2v__admin_creations(timestamptz,uuid), public.s2v__admin_creations(timestamptz,uuid),
  private.s2v__admin_edit_expiry(uuid,timestamptz,timestamptz), public.s2v__admin_edit_expiry(uuid,timestamptz,timestamptz),
  private.s2v__admin_open_preview(uuid), public.s2v__admin_open_preview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  private.s2v__admin_creations(timestamptz,uuid), public.s2v__admin_creations(timestamptz,uuid),
  private.s2v__admin_edit_expiry(uuid,timestamptz,timestamptz), public.s2v__admin_edit_expiry(uuid,timestamptz,timestamptz),
  private.s2v__admin_open_preview(uuid), public.s2v__admin_open_preview(uuid)
  to authenticated;

-- The existing Viewer calls this service-role RPC before every scene AND asset
-- request. Resolve either hash to one creation; use the same manifest/inventory
-- and the earlier of the two current deadlines for the returned descriptor.
create or replace function public.s2v__creation_resolve(p_token_hash text)
returns jsonb language sql volatile security invoker set search_path = ''
as $fn$
  with credential as (
    select c.id, 'visitor' as kind, null::timestamptz as deadline
      from s2v__private.s2v__creations c where c.token_hash = p_token_hash
    union all
    select p.creation_id, 'admin_preview', p.expires_at
      from s2v__private.s2v__admin_previews p where p.token_hash = p_token_hash
  )
  select coalesce((
    select case
      when c.published_at is null then jsonb_build_object('status', 404)
      when c.state <> 'ready' or least(c.expires_at, a.deadline) <= clock_timestamp() then jsonb_build_object('status', 410)
      else jsonb_build_object(
        'status', 200, 'access_kind', a.kind, 'manifest', c.manifest, 'published_at', c.published_at,
        'expires_at', least(c.expires_at, a.deadline),
        'files', (select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(f) - 'creation_id') order by f.delivery_name), '[]')
          from s2v__private.s2v__creation_files f where f.creation_id = c.id)
      ) end
    from credential a join s2v__private.s2v__creations c on c.id = a.id
    order by (a.kind = 'visitor') desc limit 1
  ), jsonb_build_object('status', 404));
$fn$;

revoke all on function public.s2v__creation_resolve(text) from public, anon, authenticated;
grant execute on function public.s2v__creation_resolve(text) to service_role;
comment on function public.s2v__creation_resolve(text) is 's2v__ creation resolver with admin previews, installation v3';
notify pgrst, 'reload schema';
commit;
