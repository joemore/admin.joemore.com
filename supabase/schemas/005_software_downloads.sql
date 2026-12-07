-- Apply once in the Admin Supabase database as postgres. Keep software_private outside the Data API.
begin;

-- Own this namespace so Software Downloads can be installed independently of Media and Photography.
-- An existing schema of the same name deliberately stops this apply-once installation.
create schema software_private;
revoke all on schema software_private from public, anon, authenticated, service_role;
grant usage on schema software_private to service_role;

create table public.software_products (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 180),
  slug text not null unique check (length(slug) <= 160 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  product_type text not null check (product_type in ('website_3d','blender_project','nextjs_template','desktop_app','other')),
  summary text check (length(summary) <= 4000),
  cover_url text check (length(cover_url) <= 2048 and cover_url ~ '^https://'),
  studio_scene_id text unique check (length(studio_scene_id) <= 160 and studio_scene_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  studio_url text check (length(studio_url) <= 2048 and studio_url ~ '^https://'),
  demo_url text check (length(demo_url) <= 2048 and demo_url ~ '^https://'),
  price_minor bigint check (price_minor between 0 and 9007199254740991),
  currency text check (currency ~ '^[A-Z]{3}$'),
  internal_notes text check (length(internal_notes) <= 20000),
  archived boolean not null default false,
  current_stable_release_id uuid,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((price_minor is null) = (currency is null))
);

create table public.software_releases (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null constraint software_releases_product_id_fkey references public.software_products(id) on delete restrict,
  -- A numeric identifier has no leading zero. Build identifiers preserve their case and spelling.
  version text not null check (length(version) <= 128 and version ~
    '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(\.(0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
  channel text not null check (channel in ('prerelease','stable')),
  state text not null default 'draft' check (state in ('draft','published','withdrawn')),
  release_notes text check (length(release_notes) <= 20000),
  compatibility text check (length(compatibility) <= 4000),
  source_ref text check (length(source_ref) <= 2048),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  withdrawn_at timestamptz,
  unique(product_id, version),
  unique(product_id, id),
  check (channel = 'prerelease' or position('-' in split_part(version,'+',1)) = 0),
  check ((state = 'draft') = (published_at is null)),
  check ((state = 'withdrawn') = (withdrawn_at is not null))
);
alter table public.software_products add constraint software_products_current_stable_fkey
  foreign key (id, current_stable_release_id) references public.software_releases(product_id, id) on delete restrict;

create table public.software_release_files (
  id uuid primary key,
  release_id uuid not null references public.software_releases(id) on delete restrict,
  display_filename text not null check (length(btrim(display_filename)) between 1 and 255
    and display_filename !~ '[[:cntrl:]/]' and position(chr(92) in display_filename) = 0),
  format text not null check (format in ('zip')),
  variant text check (length(variant) <= 160),
  platform text check (length(platform) <= 160),
  architecture text check (length(architecture) <= 160),
  is_primary boolean not null,
  size_bytes bigint not null check (size_bytes between 1 and 9007199254740991),
  object_account_id text not null check (object_account_id ~ '^[a-f0-9]{32}$'),
  object_bucket text not null check (object_bucket ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
    and object_bucket not in ('joemore-com-cdn','joemore-com-photography-originals')),
  object_key text not null unique check (object_key = 'releases/' || release_id::text || '/' || id::text || '.' || format),
  upload_mode text not null check (upload_mode in ('single','multipart')),
  part_size bigint check (part_size > 0),
  upload_id text,
  upload_state text not null default 'pending' check (upload_state in
    ('pending','completing','uploaded','verifying','verification_failed','verified','cancelled','cleanup')),
  upload_expires_at timestamptz not null,
  safe_after timestamptz not null,
  lease_token uuid,
  lease_expires_at timestamptz,
  expected_sha256 text not null check (expected_sha256 ~ '^[a-f0-9]{64}$'),
  sha256 text check (sha256 ~ '^[a-f0-9]{64}$'),
  etag text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (upload_mode <> 'multipart' or part_size is not null),
  check ((lease_token is null) = (lease_expires_at is null)),
  check (upload_state not in ('uploaded','verifying','verification_failed','verified') or (etag is not null and etag <> '')),
  check (upload_state <> 'verified' or (sha256 is not null and sha256=expected_sha256)),
  check (upload_state not in ('completing','verifying') or lease_token is not null)
);
create unique index software_release_primary_idx on public.software_release_files(release_id)
  where is_primary and upload_state not in ('cancelled','cleanup');
create index software_release_files_history_idx on public.software_release_files(release_id, created_at, id);
create index software_release_files_expiry_idx on public.software_release_files(safe_after)
  where upload_state in ('pending','completing','cancelled','cleanup');
create index software_products_library_idx on public.software_products(archived, product_type, title, id);
create index software_products_creator_idx on public.software_products(created_by) where created_by is not null;
create index software_products_current_idx on public.software_products(current_stable_release_id) where current_stable_release_id is not null;
create index software_releases_history_idx on public.software_releases(product_id, created_at desc, id);
create index software_releases_creator_idx on public.software_releases(created_by);

-- These guards also protect integrity during normal SQL maintenance.
create function software_private.software_product_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'UPDATE' then
    if (new.id,new.created_at,new.created_by) is distinct from (old.id,old.created_at,old.created_by) then
      raise exception 'Product identity is immutable' using errcode='23514';
    end if;
    new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
  end if;
  if new.current_stable_release_id is not null then
    perform 1 from public.software_releases where id=new.current_stable_release_id and product_id=new.id
      and state='published' and channel='stable' for update;
    if not found then raise exception 'Choose a published stable release belonging to this product' using errcode='23514'; end if;
  end if;
  return new;
end $$;
create trigger software_product_guard before insert or update on public.software_products
  for each row execute function software_private.software_product_guard();

create function software_private.software_release_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare verified boolean; primaries integer;
begin
  if tg_op = 'DELETE' then raise exception 'Keep release history' using errcode='23514'; end if;
  if tg_op = 'INSERT' then
    if new.state <> 'draft' then raise exception 'New releases start as drafts' using errcode='23514'; end if;
    return new;
  end if;
  if (new.id,new.product_id,new.created_at,new.created_by) is distinct from (old.id,old.product_id,old.created_at,old.created_by) then
    raise exception 'Release identity is immutable' using errcode='23514';
  end if;
  if old.state <> 'draft' then
    if old.state <> 'published' or new.state <> 'withdrawn' or
       (to_jsonb(new) - array['state','withdrawn_at','updated_at']) <>
       (to_jsonb(old) - array['state','withdrawn_at','updated_at']) then
      raise exception 'Published release content and version are immutable' using errcode='23514';
    end if;
    if exists (select 1 from public.software_products where id=new.product_id and current_stable_release_id=new.id) then
      raise exception 'Clear or replace the current release before withdrawal' using errcode='23514';
    end if;
  elsif new.state = 'published' then
    select bool_and(upload_state='verified'), count(*) filter (where is_primary) into verified,primaries
      from public.software_release_files where release_id=new.id and upload_state not in ('cancelled','cleanup');
    if verified is not true or primaries <> 1 then
      raise exception 'Publishing requires verified files and exactly one primary download' using errcode='23514';
    end if;
  elsif new.state <> 'draft' then
    raise exception 'Publish before withdrawing a release' using errcode='23514';
  end if;
  new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
  return new;
end $$;
create trigger software_release_guard before insert or update or delete on public.software_releases
  for each row execute function software_private.software_release_guard();

create function software_private.software_file_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare release_state text; only_primary_changed boolean := false;
begin
  if tg_op = 'DELETE' then
    if old.upload_state <> 'cleanup' then raise exception 'Detach a draft file before removing its record' using errcode='23514'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    only_primary_changed := new.is_primary <> old.is_primary and (to_jsonb(new)-'is_primary') = (to_jsonb(old)-'is_primary');
    if not only_primary_changed and (to_jsonb(new) - array['upload_state','upload_id','lease_token','lease_expires_at','error_message','sha256','etag','safe_after','upload_expires_at','updated_at']) <>
       (to_jsonb(old) - array['upload_state','upload_id','lease_token','lease_expires_at','error_message','sha256','etag','safe_after','upload_expires_at','updated_at']) then
      raise exception 'Upload identity and file attributes are immutable' using errcode='23514';
    end if;
    new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
    -- Cancellation detaches the file immediately. Retained rows fence late signed writes until cleanup.
    if old.upload_state in ('cancelled','cleanup') then
      if only_primary_changed or (new.upload_state <> 'cleanup' and new.upload_state <> old.upload_state) then
        raise exception 'A detached upload cannot be restored' using errcode='23514';
      end if;
      return new;
    end if;
    if old.upload_state='verified' and not only_primary_changed and
      (new.upload_state not in ('cancelled','cleanup') or (new.sha256,new.etag) is distinct from (old.sha256,old.etag)) then
      raise exception 'Verified file content is immutable' using errcode='23514';
    end if;
  end if;
  select state into release_state from public.software_releases where id=new.release_id for update;
  if release_state is distinct from 'draft' then raise exception 'File membership is immutable after publication' using errcode='23514'; end if;
  return new;
end $$;
create trigger software_file_guard before insert or update or delete on public.software_release_files
  for each row execute function software_private.software_file_guard();

-- Only reviewable inventory changes invalidate a draft revision. Progress, leases and tombstone
-- maintenance can continue without invalidating a simultaneous metadata or publication request.
create function software_private.software_refresh_inventory() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'UPDATE' then
    if old.upload_state in ('cancelled','cleanup') then return null; end if;
    if new.upload_state in ('cancelled','cleanup') then
      if old.is_primary then
        -- Keep retained secondary downloads usable even when the original primary is discarded.
        update public.software_release_files set is_primary=true where id=(
          select f.id from public.software_release_files f where f.release_id=new.release_id
            and f.upload_state not in ('cancelled','cleanup') order by f.created_at,f.id limit 1
        );
        if found then return null; end if; -- The promoted row already advanced its release.
      end if;
    elsif old.is_primary = new.is_primary and (new.upload_state <> 'verified' or old.upload_state='verified') then
      return null;
    end if;
  end if;
  update public.software_releases set updated_at=clock_timestamp() where id=new.release_id and state='draft';
  return null;
end $$;
create trigger software_refresh_inventory after insert or update of upload_state,is_primary on public.software_release_files
  for each row execute function software_private.software_refresh_inventory();

alter table public.software_products enable row level security;
alter table public.software_releases enable row level security;
alter table public.software_release_files enable row level security;
alter table public.software_products force row level security;
alter table public.software_releases force row level security;
alter table public.software_release_files force row level security;
revoke all privileges on table public.software_products,public.software_releases,public.software_release_files
  from public,anon,authenticated,service_role;
grant select on table public.software_products,public.software_releases,public.software_release_files to service_role;

-- The service has read-only table grants. All writes share the product → release → file lock order.
-- This definer is owned by the trusted installing postgres role in the unexposed software_private schema.
create function software_private.software_action(p_action text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  p public.software_products;
  r public.software_releases;
  f public.software_release_files;
  candidate public.software_release_files;
  rid uuid := (p_data->>'release_id')::uuid;
  pid uuid := (p_data->>'product_id')::uuid;
  fid uuid := (p_data->>'file_id')::uuid;
  patch jsonb := p_data->'patch';
begin
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Expected an object' using errcode='22023'; end if;
  if p_action is null or p_action not in ('create_product','edit_product','create_release','edit_release','publish',
    'make_current','withdraw','file_create','file_update','file_remove') then
    raise exception 'Unknown software action' using errcode='22023';
  end if;
  if p_action='create_product' then
    insert into public.software_products(title,slug,product_type,summary,cover_url,studio_scene_id,studio_url,demo_url,price_minor,currency,internal_notes,created_by)
      values(p_data->>'title',p_data->>'slug',p_data->>'product_type',p_data->>'summary',p_data->>'cover_url',p_data->>'studio_scene_id',
        p_data->>'studio_url',p_data->>'demo_url',(p_data->>'price_minor')::bigint,p_data->>'currency',p_data->>'internal_notes',
        (p_data->>'created_by')::uuid) returning * into p;
    if p.created_by is null then raise exception 'A product author is required' using errcode='23502'; end if;
    return to_jsonb(p);
  end if;

  if p_action in ('file_update','file_remove') then
    select release_id into rid from public.software_release_files where id=fid;
    if not found then raise exception 'File not found' using errcode='P0002'; end if;
  end if;
  if p_action in ('file_create','file_update','file_remove') then
    select product_id into pid from public.software_releases where id=rid;
  end if;
  select * into p from public.software_products where id=pid for update;
  if not found then raise exception 'Product not found' using errcode='P0002'; end if;

  if p_action='edit_product' then
    if p.updated_at is distinct from (p_data->>'expected_updated_at')::timestamptz then
      raise exception 'Product changed. Reload before saving' using errcode='40001';
    end if;
    p := jsonb_populate_record(p, p_data - 'product_id' - 'expected_updated_at');
    update public.software_products set title=p.title,slug=p.slug,product_type=p.product_type,summary=p.summary,cover_url=p.cover_url,
      studio_scene_id=p.studio_scene_id,studio_url=p.studio_url,demo_url=p.demo_url,price_minor=p.price_minor,currency=p.currency,
      internal_notes=p.internal_notes,archived=p.archived where id=pid returning * into p;
    return to_jsonb(p);
  end if;
  if p_action='create_release' then
    if p.archived then raise exception 'Restore this product before adding a release' using errcode='23514'; end if;
    insert into public.software_releases(product_id,version,channel,release_notes,compatibility,source_ref,created_by)
      values(pid,p_data->>'version',p_data->>'channel',p_data->>'release_notes',p_data->>'compatibility',p_data->>'source_ref',
        (p_data->>'created_by')::uuid) returning * into r;
    return to_jsonb(r);
  end if;

  select * into r from public.software_releases where id=rid and product_id=pid for update;
  if not found then raise exception 'Release not found for this product' using errcode='P0002'; end if;
  if p_action='edit_release' then
    if r.state <> 'draft' then raise exception 'Only drafts can be edited' using errcode='23514'; end if;
    if r.updated_at is distinct from (p_data->>'expected_updated_at')::timestamptz then
      raise exception 'Release changed. Reload before saving' using errcode='40001';
    end if;
    r := jsonb_populate_record(r, p_data - 'release_id' - 'product_id' - 'expected_updated_at');
    update public.software_releases set version=r.version,channel=r.channel,release_notes=r.release_notes,
      compatibility=r.compatibility,source_ref=r.source_ref where id=rid returning * into r;
    return to_jsonb(r);
  end if;
  if p_action='publish' then
    if p.archived then raise exception 'Restore this product before publishing' using errcode='23514'; end if;
    if r.state <> 'draft' then raise exception 'Only drafts can be published' using errcode='23514'; end if;
    if r.updated_at is distinct from (p_data->>'expected_updated_at')::timestamptz then
      raise exception 'Release changed. Reload before publishing' using errcode='40001';
    end if;
    update public.software_releases set state='published',published_at=clock_timestamp() where id=rid returning * into r;
    return to_jsonb(r);
  end if;
  if p_action in ('make_current','withdraw') then
    if not (p_data ? 'expected_current_id') or p.current_stable_release_id is distinct from (p_data->>'expected_current_id')::uuid then
      raise exception 'Current stable release changed. Reload before continuing' using errcode='40001';
    end if;
    if r.state <> 'published' then raise exception 'Choose a published release' using errcode='23514'; end if;
    if p_action='make_current' then
      if p.archived then raise exception 'Restore this product before selecting a release' using errcode='23514'; end if;
      update public.software_products set current_stable_release_id=rid where id=pid;
    else
      if p.current_stable_release_id=rid then update public.software_products set current_stable_release_id=null where id=pid; end if;
      update public.software_releases set state='withdrawn',withdrawn_at=clock_timestamp() where id=rid returning * into r;
    end if;
    return to_jsonb(r);
  end if;

  if p_action='file_create' then
    if p.archived then raise exception 'Restore this product before adding files' using errcode='23514'; end if;
    insert into public.software_release_files(id,release_id,display_filename,format,variant,platform,architecture,is_primary,
      size_bytes,expected_sha256,object_account_id,object_bucket,object_key,upload_mode,part_size,upload_expires_at,safe_after)
      values((p_data->>'id')::uuid,rid,p_data->>'display_filename',p_data->>'format',p_data->>'variant',p_data->>'platform',
        p_data->>'architecture',coalesce((p_data->>'is_primary')::boolean, not exists
          (select 1 from public.software_release_files where release_id=rid and is_primary and upload_state not in ('cancelled','cleanup'))),
        (p_data->>'size_bytes')::bigint,p_data->>'expected_sha256',p_data->>'object_account_id',p_data->>'object_bucket',p_data->>'object_key',p_data->>'upload_mode',(p_data->>'part_size')::bigint,
        (p_data->>'upload_expires_at')::timestamptz,(p_data->>'safe_after')::timestamptz) returning * into f;
    return to_jsonb(f);
  end if;
  select * into f from public.software_release_files where id=fid and release_id=rid for update;
  if not found then raise exception 'File not found' using errcode='P0002'; end if;
  if f.upload_state is distinct from p_data->>'expected_state' or f.lease_token is distinct from (p_data->>'expected_token')::uuid then
    raise exception 'File changed. Reload to continue' using errcode='40001';
  end if;
  if p_action='file_remove' then
    if f.upload_state <> 'cleanup' or f.safe_after > clock_timestamp() then
      raise exception 'File is not ready for permanent cleanup' using errcode='23514';
    end if;
    delete from public.software_release_files where id=fid;
    return to_jsonb(f);
  end if;
  if jsonb_typeof(patch) is distinct from 'object' or patch - array['upload_state','upload_id','lease_token','lease_expires_at',
    'error_message','sha256','etag','safe_after','upload_expires_at'] <> '{}'::jsonb then
    raise exception 'Invalid file update' using errcode='22023';
  end if;
  candidate := jsonb_populate_record(f,patch);
  if f.lease_token is not null and f.lease_expires_at > clock_timestamp() and
    ((candidate.lease_token is not null and candidate.lease_token <> f.lease_token) or
     (candidate.upload_state = 'cancelled' and candidate.upload_state <> f.upload_state)) then
    raise exception 'The previous operation renewed its lease' using errcode='40001';
  end if;
  if (f.upload_id is not null and candidate.upload_id is distinct from f.upload_id) or
     (f.etag is not null and candidate.etag is distinct from f.etag) then
    raise exception 'The recorded upload and object identities are immutable' using errcode='23514';
  end if;
  if candidate.upload_state <> f.upload_state and candidate.upload_state not in ('cancelled','cleanup') and
    not (case f.upload_state
      when 'pending' then candidate.upload_state='completing'
      when 'completing' then candidate.upload_state in ('pending','uploaded')
      when 'uploaded' then candidate.upload_state='verifying'
      when 'verifying' then candidate.upload_state in ('verification_failed','verified')
      when 'verification_failed' then candidate.upload_state='verifying'
      else false end) then
    raise exception 'Invalid software file transition' using errcode='23514';
  end if;
  if candidate.safe_after < f.safe_after and not (f.upload_state not in ('cancelled','cleanup') and candidate.upload_state='cancelled') then
    raise exception 'A signed upload deadline cannot be shortened while the session is open' using errcode='23514';
  end if;
  update public.software_release_files set upload_state=candidate.upload_state,upload_id=candidate.upload_id,lease_token=candidate.lease_token,
    lease_expires_at=candidate.lease_expires_at,error_message=candidate.error_message,sha256=candidate.sha256,etag=candidate.etag,
    safe_after=candidate.safe_after,upload_expires_at=candidate.upload_expires_at where id=fid returning * into f;
  return to_jsonb(f);
end $$;

create function public.software_action(p_action text, p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$ select software_private.software_action(p_action,p_data) $$;
revoke all on function software_private.software_product_guard(),software_private.software_release_guard(),software_private.software_file_guard(),software_private.software_refresh_inventory(),
  software_private.software_action(text,jsonb),public.software_action(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function software_private.software_action(text,jsonb),public.software_action(text,jsonb) to service_role;
commit;
