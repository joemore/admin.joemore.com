-- Read-only installation check. Run after the bucket and files 01, 02 and 03.
-- Every row should say PASS. No creation or media is inserted by these checks.
with
expected_rpc(signature) as (
  values ('public.s2v__creation_begin(jsonb,text,jsonb)'),
         ('public.s2v__creation_publish(uuid)'),
         ('public.s2v__creation_resolve(text)'),
         ('public.s2v__creation_claim_cleanup(integer)'),
         ('public.s2v__creation_finish_cleanup(uuid,uuid)')
),
expected_table(name) as (
  values ('s2v__private.s2v__creations'), ('s2v__private.s2v__creation_files')
),
browser_role(name) as (values ('anon'::name), ('authenticated'::name)),
bucket as (
  select b.public, b.file_size_limit, b.allowed_mime_types,
         coalesce(to_jsonb(b) ->> 'versioning_status', 'DISABLED') as versioning
  from storage.buckets b where b.id = 's2v__creation_media' and b.name = 's2v__creation_media'
),
guard(table_name, policy_name) as (
  values ('storage.objects', 's2v__creation_private_objects'),
         ('storage.buckets', 's2v__creation_private_bucket')
),
checks(label, ok) as (
  select '01 · Creation and file tables have RLS', count(*) = 2
  from expected_table t join pg_class c on c.oid = to_regclass(t.name) and c.relrowsecurity
  union all
  select '02 · Browser roles have no access to the private schema or tables',
    not exists (
      select 1 from browser_role r cross join expected_table t
      where has_schema_privilege(r.name, 's2v__private', 'USAGE')
         or has_table_privilege(r.name, t.name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    )
  union all
  select '03 · Five server RPCs exist, run as caller, and service_role can call each', count(*) = 5
  from expected_rpc r join pg_proc p on p.oid = to_regprocedure(r.signature)
  where not p.prosecdef and has_function_privilege('service_role', p.oid, 'EXECUTE')
  union all
  select '04 · Browser roles cannot call the five RPCs', not exists (
    select 1 from browser_role b cross join expected_rpc r
    where has_function_privilege(b.name, to_regprocedure(r.signature), 'EXECUTE')
  )
  union all
  select '05 · s2v__creation_media exists and is private', exists (select 1 from bucket where public is false)
  union all
  select '06 · Per-file limit is 33,554,432 bytes', exists (
    select 1 from bucket where file_size_limit = 33554432
  )
  union all
  select '07 · Only image/webp, video/mp4 and video/webm are allowed', exists (
    select 1 from bucket
    where allowed_mime_types @> array['image/webp','video/mp4','video/webm']::text[]
      and allowed_mime_types <@ array['image/webp','video/mp4','video/webm']::text[]
  )
  union all
  select '08 · Both Storage tables have RLS and the scoped restrictive guards', count(*) = 2
  from guard g join pg_class c on c.oid = to_regclass(g.table_name)
  join pg_policy p on p.polrelid = c.oid and p.polname = g.policy_name
  where c.relrowsecurity and not p.polpermissive and p.polcmd = '*'
    and p.polroles @> array['anon'::regrole::oid, 'authenticated'::regrole::oid]
  union all
  select '09 · Bucket object versioning is off or unavailable on this Storage version',
         exists (select 1 from bucket where versioning = 'DISABLED')
)
select label as setup_check, case when ok then 'PASS' else 'CHECK SETUP' end as result
from checks order by label;
