-- Read-only checks for the installed 07 contract. Each row must say PASS.
with viewer_rpc(signature) as (values
  ('public.s2v__creation_begin(text,text,text[],jsonb,jsonb)'), ('public.s2v__creation_receipt(text,text)'),
  ('public.s2v__creation_resolve(text)'), ('public.s2v__creation_publish(uuid)'),
  ('public.s2v__creation_claim_cleanup(integer)'), ('public.s2v__creation_finish_cleanup(uuid,uuid)')
), admin_rpc(signature) as (values
  ('public.s2v__admin_creations(timestamptz,uuid)'), ('public.s2v__admin_edit_expiry(uuid,timestamptz,timestamptz)'),
  ('public.s2v__admin_open_preview(uuid)')
), private_tables(name) as (values
  ('s2v__private.s2v__creations'), ('s2v__private.s2v__creation_files'),
  ('s2v__private.s2v__creation_codes'), ('s2v__private.s2v__retired_attempts')
), checks(label,ok) as (
  select '01 · Version 07 and exclusive new reservation contract', coalesce(
    obj_description(to_regprocedure('public.s2v__creation_begin(text,text,text[],jsonb,jsonb)'), 'pg_proc')
      = 's2v__ short codes and dated storage, v4'
    and to_regprocedure('public.s2v__creation_begin(jsonb,text,jsonb)') is null, false)
  union all select '02 · All Viewer RPCs are restricted to the backend', not exists (
    select from viewer_rpc where to_regprocedure(signature) is null
      or not has_function_privilege('service_role',to_regprocedure(signature),'EXECUTE')
      or has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE')
      or has_function_privilege('anon',to_regprocedure(signature),'EXECUTE'))
  union all select '03 · Admin RPCs require an authenticated session', not exists (
    select from admin_rpc where to_regprocedure(signature) is null
      or not has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE')
      or has_function_privilege('anon',to_regprocedure(signature),'EXECUTE'))
  union all select '04 · Private creation tables have RLS and no browser grants', not exists (
    select from private_tables t join pg_class c on c.oid = to_regclass(t.name)
    cross join (values ('anon'::name),('authenticated'::name)) r(role)
    where (not c.relrowsecurity
      or has_schema_privilege(r.role,'s2v__private','USAGE')
      or has_table_privilege(r.role,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
  ) and not exists (select from private_tables where to_regclass(name) is null)
  union all select '05 · Delivery inventory uses the assigned dated prefix', not exists (
    select from s2v__private.s2v__creations c left join s2v__private.s2v__creation_files f on f.creation_id = c.id
    where c.storage_prefix <> to_char(c.staged_at at time zone 'UTC','YYYYMMDD') || '/' || c.id::text || '/'
       or f.object_key <> c.storage_prefix || f.delivery_name)
  union all select '06 · Every creation has a unique visitor grant', not exists (
    select from s2v__private.s2v__creations c left join s2v__private.s2v__creation_codes g
      on g.creation_id = c.id and g.access_kind = 'visitor' group by c.id having count(g.token_hash) <> 1)
  union all select '07 · The private bucket retains its media limits', exists (
    select from storage.buckets b where b.id = 's2v__creation_media' and not b.public and b.file_size_limit = 33554432
      and b.allowed_mime_types @> array['image/webp','video/mp4','video/webm']::text[]
      and b.allowed_mime_types <@ array['image/webp','video/mp4','video/webm']::text[]
      and coalesce(to_jsonb(b)->>'versioning_status','DISABLED') = 'DISABLED')
  union all select '08 · Both private Storage guards are active', count(*) = 2 from pg_policy p
    join pg_class c on c.oid = p.polrelid where c.relrowsecurity and not p.polpermissive and p.polcmd = '*'
      and p.polroles @> array['anon'::regrole::oid, 'authenticated'::regrole::oid]
      and ((c.oid = 'storage.objects'::regclass and p.polname = 's2v__creation_private_objects')
        or (c.oid = 'storage.buckets'::regclass and p.polname = 's2v__creation_private_bucket'))
  union all select '09 · Actual Storage keys match the inventory and published files exist', not exists (
    select from storage.objects o where o.bucket_id = 's2v__creation_media' and not exists (
      select from s2v__private.s2v__creation_files f where f.object_key = o.name)
  ) and not exists (
    select from s2v__private.s2v__creation_files f join s2v__private.s2v__creations c on c.id = f.creation_id
    where c.state = 'ready' and not exists (select from storage.objects o
      where o.bucket_id = 's2v__creation_media' and o.name = f.object_key))
)
select label as setup_check, case when ok then 'PASS' else 'CHECK SETUP' end as result from checks order by label;
