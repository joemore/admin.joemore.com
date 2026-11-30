-- Roll back 07 on a paused, emptied installation. Run as the same schema owner.
-- Keep all services paused through deployment of the previous release.
-- Existing application data must be cleared separately via the cutover runbook.
begin;

do $check$
begin
  if obj_description(to_regprocedure('public.s2v__creation_begin(text,text,text[],jsonb,jsonb)'),'pg_proc')
       is distinct from 's2v__ short codes and dated storage, v4'
     or obj_description(to_regprocedure('public.s2v__creation_resolve(text)'),'pg_proc')
       is distinct from 's2v__ short-code resolver, v4' then
    raise exception 'Rollback requires the installed version 07 reservation and resolver';
  end if;
  if not exists (select from storage.buckets where id='s2v__creation_media' and public is false) then
    raise exception 'Expected private Storage bucket s2v__creation_media';
  end if;
  perform pg_advisory_xact_lock(hashtext('s2v__creation_begin'));
  lock table s2v__private.s2v__creations, s2v__private.s2v__creation_files,
    s2v__private.s2v__creation_codes, s2v__private.s2v__retired_attempts in access exclusive mode;
  if exists (select from s2v__private.s2v__creations)
    or exists (select from s2v__private.s2v__creation_files)
    or exists (select from s2v__private.s2v__creation_codes)
    or exists (select from storage.objects where bucket_id='s2v__creation_media') then
    raise exception 'Rollback requires an empty s2v creation inventory and empty private bucket. Run the separate reviewed cleanup first.';
  end if;
  if exists (select from s2v__private.s2v__retired_attempts where discard_after > clock_timestamp()) then
    raise exception 'Unexpired replay markers remain. Wait until max(discard_after) in s2v__private.s2v__retired_attempts before rollback.';
  end if;
end;
$check$;

drop function public.s2v__creation_receipt(text,text);
drop function public.s2v__creation_begin(text,text,text[],jsonb,jsonb);
drop function public.s2v__creation_claim_cleanup(integer);
-- These two implementations retained their original 05 and 02 definitions/grants.
alter function s2v__private.s2v__reserve_attempt(jsonb,text,jsonb) rename to s2v__creation_begin;
alter function s2v__private.s2v__creation_begin(jsonb,text,jsonb) set schema public;
alter function s2v__private.s2v__claim_expired_creations(integer) rename to s2v__creation_claim_cleanup;
alter function s2v__private.s2v__creation_claim_cleanup(integer) set schema public;
comment on column s2v__private.s2v__creations.token_hash is null;

drop trigger s2v__reserve_object_key on s2v__private.s2v__creation_files;
drop trigger s2v__reserve_storage_prefix on s2v__private.s2v__creations;
drop function s2v__private.s2v__assign_object_key();
drop function s2v__private.s2v__assign_storage_prefix();
alter table s2v__private.s2v__creations drop column storage_prefix;
alter table s2v__private.s2v__creation_files drop column object_key;
alter table s2v__private.s2v__creation_files add column object_key text
  generated always as (creation_id::text || '/' || delivery_name) stored;

-- Only already-expired replay markers can remain after the guard above.
drop table s2v__private.s2v__retired_attempts;
drop index s2v__private.s2v__one_visitor_code;
alter table s2v__private.s2v__creation_codes drop constraint s2v__valid_code_kind,
  drop column access_kind, drop column code_index, drop column zip_hash, alter column expires_at set not null;
revoke insert on s2v__private.s2v__creation_codes from service_role;
alter table s2v__private.s2v__creation_codes rename to s2v__admin_previews;

-- Restore the original function bodies from 02 and 06. CREATE OR REPLACE
-- keeps the existing grants and owners for these routines.
CREATE OR REPLACE FUNCTION public.s2v__creation_finish_cleanup(p_creation_id uuid, p_lease_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
BEGIN
  PERFORM 1 FROM s2v__private.s2v__creations c
    WHERE c.id = p_creation_id AND c.state = 'deleting' AND c.cleanup_lease_id = p_lease_id
      AND c.cleanup_lease_until > clock_timestamp()
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 's2v__creation_media' AND o.name LIKE p_creation_id::text || '/%'
  ) THEN RETURN false; END IF;
  DELETE FROM s2v__private.s2v__creations WHERE id = p_creation_id;
  RETURN true;
END;
$function$;

create or replace function private.s2v__admin_open_preview(p_creation_id uuid)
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

drop function s2v__private.s2v__random_code();
comment on function public.s2v__creation_resolve(text) is 's2v__ creation resolver with admin previews, installation v3';
notify pgrst, 'reload schema';
commit;
