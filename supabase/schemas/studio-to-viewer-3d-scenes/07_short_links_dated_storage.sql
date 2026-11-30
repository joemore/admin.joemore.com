-- Clean cutover after 05 and 06. Pause both publishers and cleanup workers first.
-- This transaction never removes an existing creation, credential, or Storage object.
begin;

do $preflight$
begin
  if obj_description(to_regprocedure('public.s2v__creation_begin(jsonb,text,jsonb)'), 'pg_proc')
       is distinct from 's2v__ creation begin, capacity v2'
     or obj_description(to_regprocedure('public.s2v__creation_resolve(text)'), 'pg_proc')
       is distinct from 's2v__ creation resolver with admin previews, installation v3'
     or to_regprocedure('private.s2v__admin_open_preview(uuid)') is null then
    raise exception 'Install the reviewed Viewer capacity upgrade (05) and Admin dashboard (06) before 07';
  end if;
  if not exists (select 1 from storage.buckets where id = 's2v__creation_media' and public is false) then
    raise exception 'Expected private Storage bucket s2v__creation_media';
  end if;
  perform pg_advisory_xact_lock(hashtext('s2v__creation_begin'));
  lock table s2v__private.s2v__creations, s2v__private.s2v__creation_files,
    s2v__private.s2v__admin_previews in access exclusive mode;
  if exists (select from s2v__private.s2v__creations)
    or exists (select from s2v__private.s2v__creation_files)
    or exists (select from s2v__private.s2v__admin_previews)
    or exists (select from storage.objects where bucket_id = 's2v__creation_media') then
    raise exception '07 requires zero creations, delivery files, Admin previews and s2v__creation_media objects. See the separate cutover runbook. No data was cleared.';
  end if;
end;
$preflight$;

-- Keep 05's locking, validation, expiry checks, quotas and idempotent inventory
-- comparison. The key passed to it is now a 256-bit ticket-attempt digest.
alter function public.s2v__creation_begin(jsonb,text,jsonb) set schema s2v__private;
alter function s2v__private.s2v__creation_begin(jsonb,text,jsonb) rename to s2v__reserve_attempt;
comment on column s2v__private.s2v__creations.token_hash is
  'Private retry-attempt SHA-256 digest. Visitor and Admin share digests live in s2v__creation_codes.';

alter table s2v__private.s2v__creations add column storage_prefix text not null;
create function s2v__private.s2v__assign_storage_prefix()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  if tg_op = 'INSERT' then
    new.storage_prefix := to_char(new.staged_at at time zone 'UTC', 'YYYYMMDD') || '/' || new.id::text || '/';
  elsif new.storage_prefix is distinct from old.storage_prefix then
    raise exception 'A reserved creation keeps its original Storage prefix' using errcode = '22023';
  end if;
  return new;
end;
$fn$;
create trigger s2v__reserve_storage_prefix before insert or update of storage_prefix on s2v__private.s2v__creations
  for each row execute function s2v__private.s2v__assign_storage_prefix();

alter table s2v__private.s2v__creation_files alter column object_key drop expression,
  alter column object_key set not null;
create function s2v__private.s2v__assign_object_key()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  select c.storage_prefix || new.delivery_name into strict new.object_key
    from s2v__private.s2v__creations c where c.id = new.creation_id;
  return new;
end;
$fn$;
create trigger s2v__reserve_object_key before insert on s2v__private.s2v__creation_files
  for each row execute function s2v__private.s2v__assign_object_key();

-- The existing digest primary key now covers BOTH public and Admin credentials.
alter table s2v__private.s2v__admin_previews rename to s2v__creation_codes;
alter table s2v__private.s2v__creation_codes
  alter column expires_at drop not null,
  add column access_kind text not null,
  add column code_index smallint,
  add column zip_hash text,
  add constraint s2v__valid_code_kind check (
    (access_kind = 'visitor' and expires_at is null and code_index is not null and code_index between 0 and 7
      and zip_hash is not null and zip_hash ~ '^[0-9a-f]{64}$')
    or (access_kind = 'admin_preview' and expires_at is not null and code_index is null and zip_hash is null)
  );
create unique index s2v__one_visitor_code on s2v__private.s2v__creation_codes (creation_id) where access_kind = 'visitor';
grant insert on s2v__private.s2v__creation_codes to service_role;

-- A still-valid 40-minute ticket must never recreate a just-expired share
-- after its files, parent and credentials have already been collected.
create table s2v__private.s2v__retired_attempts (
  attempt_hash text primary key check (attempt_hash ~ '^[0-9a-f]{64}$'),
  discard_after timestamptz not null
);
create index s2v__retired_attempts_expiry on s2v__private.s2v__retired_attempts(discard_after);
alter table s2v__private.s2v__retired_attempts enable row level security;
revoke all on s2v__private.s2v__retired_attempts from public, anon, authenticated, service_role;
grant select, insert, delete on s2v__private.s2v__retired_attempts to service_role;

create function public.s2v__creation_begin(
  p_attempt_hash text, p_zip_hash text, p_code_hashes text[], p_manifest jsonb, p_files jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $fn$
declare
  reserved uuid;
  credential s2v__private.s2v__creation_codes%rowtype;
  position integer;
begin
  if p_zip_hash is null or p_zip_hash !~ '^[0-9a-f]{64}$'
    or p_code_hashes is null or array_ndims(p_code_hashes) is distinct from 1
    or array_lower(p_code_hashes, 1) is distinct from 1 or cardinality(p_code_hashes) <> 8
    or exists (select from unnest(p_code_hashes) h where h is null or h !~ '^[0-9a-f]{64}$') then
    raise exception 'Invalid archive or candidate digests' using errcode = '22023';
  end if;
  reserved := s2v__private.s2v__reserve_attempt(p_manifest, p_attempt_hash, p_files);
  -- Check after reservation has taken the advisory lock and waited for any
  -- concurrent cleanup. A rejected transaction rolls back a speculative insert.
  if exists (select from s2v__private.s2v__retired_attempts where attempt_hash = p_attempt_hash) then
    raise exception 'This creation attempt was retired' using errcode = '55000';
  end if;
  select * into credential from s2v__private.s2v__creation_codes
    where creation_id = reserved and access_kind = 'visitor';
  if found then
    if credential.zip_hash <> p_zip_hash or credential.token_hash <> p_code_hashes[credential.code_index + 1] then
      raise exception 'This attempt belongs to a different ticket' using errcode = '22023';
    end if;
  else
    for position in 1..8 loop
      insert into s2v__private.s2v__creation_codes(token_hash,creation_id,access_kind,issued_at,zip_hash,code_index)
        values (p_code_hashes[position], reserved, 'visitor', clock_timestamp(), p_zip_hash, position - 1)
        on conflict (token_hash) do nothing returning * into credential;
      exit when found;
    end loop;
    if credential.token_hash is null then
      raise exception 'No unused candidate code in this ticket' using errcode = 'PT409';
    end if;
  end if;
  return (select jsonb_build_object('creation_id', c.id, 'code_index', credential.code_index,
    'expires_at', c.expires_at, 'files', (select coalesce(jsonb_agg(jsonb_build_object(
      'delivery_name', f.delivery_name, 'object_key', f.object_key) order by f.delivery_name), '[]')
      from s2v__private.s2v__creation_files f where f.creation_id = c.id))
    from s2v__private.s2v__creations c where c.id = reserved);
end;
$fn$;

create function public.s2v__creation_receipt(p_attempt_hash text, p_zip_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $fn$
declare
  creation record;
begin
  if p_attempt_hash is null or p_attempt_hash !~ '^[0-9a-f]{64}$'
    or p_zip_hash is null or p_zip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid receipt request' using errcode = '22023';
  end if;
  select c.state,c.staged_at,c.scene_id,c.template_revision,c.expires_at,g.zip_hash,g.code_index into creation
    from s2v__private.s2v__creations c join s2v__private.s2v__creation_codes g
      on g.creation_id = c.id and g.access_kind = 'visitor' where c.token_hash = p_attempt_hash;
  if not found then
    if exists (select from s2v__private.s2v__retired_attempts where attempt_hash = p_attempt_hash) then
      return jsonb_build_object('status',410);
    end if;
    return jsonb_build_object('status',404);
  end if;
  if creation.zip_hash <> p_zip_hash then raise exception 'Receipt archive differs' using errcode = '22023'; end if;
  if creation.state = 'deleting' or creation.expires_at <= clock_timestamp()
    or (creation.state = 'staging' and creation.staged_at + interval '1 hour' <= clock_timestamp()) then
    return jsonb_build_object('status',410);
  end if;
  if creation.state = 'staging' then return jsonb_build_object('status',404); end if;
  return jsonb_build_object('status',200,'code_index',creation.code_index,'scene_id',creation.scene_id,
    'template_revision',creation.template_revision,'expires_at',creation.expires_at);
end;
$fn$;

-- UUIDv4 uses a cryptographic generator. Exclude its two version/variant
-- bytes. Of the remaining random octets, 0..251 contains exactly seven
-- copies of every residue modulo 36. This needs no pgcrypto installation.
create function s2v__private.s2v__random_code() returns text language plpgsql volatile
security invoker set search_path = '' as $fn$
declare
  code text := '';
  entropy bytea;
  i integer;
  sample integer;
begin
  loop
    entropy := uuid_send(gen_random_uuid());
    for i in 0..15 loop
      if i in (6,8) then continue; end if;
      sample := get_byte(entropy,i);
      if sample < 252 then
        code := code || substr('abcdefghijklmnopqrstuvwxyz0123456789',1 + sample % 36,1);
        if length(code) = 16 then return code; end if;
      end if;
    end loop;
  end loop;
end;
$fn$;

create or replace function private.s2v__admin_open_preview(p_creation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  creation record;
  issued timestamptz;
  raw_code text;
  preview_deadline timestamptz;
  i integer;
begin
  perform private.s2v__require_member(false);
  select c.state,c.expires_at,c.scene_id,c.template_revision into creation
    from s2v__private.s2v__creations c where c.id = p_creation_id for update;
  if not found then raise exception 'Creation was removed' using errcode = 'P0002'; end if;
  issued := clock_timestamp();
  if creation.state <> 'ready' or creation.expires_at <= issued then
    raise exception 'Creation is no longer available for preview' using errcode = '55000';
  end if;
  delete from s2v__private.s2v__creation_codes g where g.creation_id = p_creation_id and g.access_kind = 'admin_preview'
    and (g.expires_at <= issued or g.token_hash in (
      select p.token_hash from s2v__private.s2v__creation_codes p
      where p.creation_id = p_creation_id and p.access_kind = 'admin_preview'
      order by p.issued_at desc, p.token_hash offset 7));
  preview_deadline := issued + interval '15 minutes';
  for i in 1..8 loop
    raw_code := s2v__private.s2v__random_code();
    insert into s2v__private.s2v__creation_codes(token_hash,creation_id,access_kind,issued_at,expires_at)
      values (encode(sha256(convert_to(raw_code,'UTF8')),'hex'),p_creation_id,'admin_preview',issued,preview_deadline)
      on conflict (token_hash) do nothing;
    if found then
      return jsonb_build_object('token',raw_code,'scene_id',creation.scene_id,
        'template_revision',creation.template_revision,'expires_at',least(preview_deadline,creation.expires_at));
    end if;
  end loop;
  raise exception 'Could not issue a unique preview credential. Retry.' using errcode = '40001';
end;
$fn$;

create or replace function public.s2v__creation_resolve(p_token_hash text)
returns jsonb language sql volatile security invoker set search_path = '' as $fn$
  select coalesce((select case
    when c.published_at is null then jsonb_build_object('status',404)
    when c.state <> 'ready' or least(c.expires_at,g.expires_at) <= clock_timestamp() then jsonb_build_object('status',410)
    else jsonb_build_object('status',200,'access_kind',g.access_kind,'manifest',c.manifest,
      'published_at',c.published_at,'expires_at',least(c.expires_at,g.expires_at),'files',(
        select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(f) - 'creation_id') order by f.delivery_name),'[]')
        from s2v__private.s2v__creation_files f where f.creation_id = c.id)) end
    from s2v__private.s2v__creation_codes g join s2v__private.s2v__creations c on c.id = g.creation_id
    where g.token_hash = p_token_hash), jsonb_build_object('status',404));
$fn$;

create or replace function public.s2v__creation_finish_cleanup(p_creation_id uuid, p_lease_id uuid)
returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  creation s2v__private.s2v__creations%rowtype;
begin
  select * into creation from s2v__private.s2v__creations where id = p_creation_id and state = 'deleting'
    and cleanup_lease_id = p_lease_id and cleanup_lease_until > clock_timestamp() for update;
  if not found then return false; end if;
  if exists (select from storage.objects where bucket_id = 's2v__creation_media'
             and name like creation.storage_prefix || '%') then return false; end if;
  -- The ticket was issued before first reservation. An hour of retention covers
  -- its full 40-minute submission window even if an operator expires it at once.
  if creation.staged_at + interval '1 hour' > clock_timestamp() then
    insert into s2v__private.s2v__retired_attempts(attempt_hash,discard_after)
      values (creation.token_hash,creation.staged_at + interval '1 hour');
  end if;
  delete from s2v__private.s2v__creations where id = p_creation_id;
  return true;
end;
$fn$;

-- Keep 02's SKIP LOCKED per-creation expiry and exact inventory claim unchanged.
alter function public.s2v__creation_claim_cleanup(integer) set schema s2v__private;
alter function s2v__private.s2v__creation_claim_cleanup(integer) rename to s2v__claim_expired_creations;
create function public.s2v__creation_claim_cleanup(p_limit integer default 25)
returns table(creation_id uuid,lease_id uuid,object_keys text[])
language plpgsql security invoker set search_path = '' as $fn$
begin
  delete from s2v__private.s2v__retired_attempts where discard_after <= clock_timestamp();
  return query select * from s2v__private.s2v__claim_expired_creations(p_limit);
end;
$fn$;

revoke all on function s2v__private.s2v__assign_storage_prefix(), s2v__private.s2v__assign_object_key(),
  s2v__private.s2v__random_code() from public, anon, authenticated, service_role;
revoke all on function public.s2v__creation_begin(text,text,text[],jsonb,jsonb),public.s2v__creation_receipt(text,text),
  public.s2v__creation_claim_cleanup(integer) from public, anon, authenticated;
grant execute on function public.s2v__creation_begin(text,text,text[],jsonb,jsonb),public.s2v__creation_receipt(text,text),
  public.s2v__creation_claim_cleanup(integer) to service_role;
comment on function public.s2v__creation_begin(text,text,text[],jsonb,jsonb) is 's2v__ short codes and dated storage, v4';
comment on function public.s2v__creation_resolve(text) is 's2v__ short-code resolver, v4';
notify pgrst, 'reload schema';
commit;
