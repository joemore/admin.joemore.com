-- JoeMore scene creations, format v1. Run once in the Supabase Studio SQL Editor.
-- This transaction reserves a new schema. An existing schema with the same name
-- stops installation before any existing data or grants are touched.
begin;

do $preflight$
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception 'Supabase Storage must be installed in this database.';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role' and rolbypassrls) then
    raise exception 'Expected the standard server-only Supabase service_role with BYPASSRLS.';
  end if;
  if not has_schema_privilege('service_role', 'storage', 'USAGE')
     or not has_table_privilege('service_role', 'storage.objects', 'SELECT')
     or not has_table_privilege('service_role', 'storage.buckets', 'SELECT') then
    raise exception 'Expected service_role to be able to read the Storage object inventory.';
  end if;
end;
$preflight$;

create schema s2v__private;
comment on schema s2v__private is 's2v__ private 48-hour scene creations, installation v1';
revoke all on schema s2v__private from public, anon, authenticated, service_role;
grant usage on schema s2v__private to service_role;

create table s2v__private.s2v__creations (
  id uuid primary key default gen_random_uuid(),
  -- Lowercase SHA-256 hex of the random link token. Only Viewer sees the raw token.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  manifest jsonb not null,
  scene_id text generated always as (manifest ->> 'sceneId') stored,
  template_revision text generated always as (manifest ->> 'templateRevision') stored,
  state text not null default 'staging' check (state in ('staging', 'ready', 'deleting')),
  staged_at timestamptz not null default clock_timestamp(),
  published_at timestamptz,
  expires_at timestamptz,
  cleanup_lease_id uuid,
  cleanup_lease_until timestamptz,

  constraint s2v__creation_manifest_v1 check (
    jsonb_typeof(manifest) = 'object'
    and manifest ?& array['kind','formatVersion','sceneId','templateRevision','overrides','uploads']
    and manifest -> 'kind' = '"joemore.creation"'::jsonb
    and manifest -> 'formatVersion' = '1'::jsonb
    and jsonb_typeof(manifest -> 'sceneId') = 'string'
    and scene_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'
    and jsonb_typeof(manifest -> 'templateRevision') = 'string'
    and template_revision ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
    and jsonb_typeof(manifest -> 'overrides') = 'object'
    and manifest -> 'overrides' <> '{}'::jsonb
    and jsonb_typeof(manifest -> 'uploads') = 'object'
  ),
  constraint s2v__publication_deadline check (
    (published_at is null and expires_at is null)
    or (published_at is not null and expires_at is not null
        and published_at >= staged_at and expires_at = published_at + interval '48 hours')
  ),
  constraint s2v__state_matches_publication check (
    (state <> 'staging' or published_at is null)
    and (state <> 'ready' or published_at is not null)
  ),
  constraint s2v__state_matches_lease check (
    (state = 'deleting' and cleanup_lease_id is not null and cleanup_lease_until is not null)
    or (state <> 'deleting' and cleanup_lease_id is null and cleanup_lease_until is null)
  )
);

-- One upload can produce several delivery variants. A text-only creation has zero rows.
-- The generated key belongs to this creation and is never taken from a browser path.
create table s2v__private.s2v__creation_files (
  creation_id uuid not null references s2v__private.s2v__creations(id) on delete cascade,
  upload_id text not null check (upload_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'),
  variant text not null check (variant ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'),
  delivery_name text not null check (delivery_name ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}\.(webp|mp4|webm)$'),
  object_key text generated always as (creation_id::text || '/' || delivery_name) stored,
  mime_type text not null,
  byte_size bigint not null check (byte_size between 1 and 33554432),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  duration_seconds numeric,
  primary key (creation_id, upload_id, variant),
  unique (creation_id, delivery_name),
  constraint s2v__delivery_format check (
    (mime_type = 'image/webp' and right(delivery_name, 5) = '.webp' and duration_seconds is null)
    or (mime_type in ('video/mp4', 'video/webm')
        and ((mime_type = 'video/mp4' and right(delivery_name, 4) = '.mp4')
          or (mime_type = 'video/webm' and right(delivery_name, 5) = '.webm'))
        and duration_seconds is not null and duration_seconds > 0
        and duration_seconds < 'Infinity'::numeric)
  )
);

create index s2v__creations_ready_expiry on s2v__private.s2v__creations (expires_at, id) where state = 'ready';
create index s2v__creations_staging_age on s2v__private.s2v__creations (staged_at, id) where state = 'staging';
create index s2v__creations_cleanup_lease on s2v__private.s2v__creations (cleanup_lease_until, id) where state = 'deleting';

alter table s2v__private.s2v__creations enable row level security;
alter table s2v__private.s2v__creation_files enable row level security;
revoke all on s2v__private.s2v__creations, s2v__private.s2v__creation_files from public, anon, authenticated, service_role;
grant select, insert, update, delete on s2v__private.s2v__creations to service_role;
grant select, insert on s2v__private.s2v__creation_files to service_role;
-- Deleting a creation cascades its inventory only after the cleanup RPC's Storage check.
commit;
