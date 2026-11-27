-- Install after 01. These RPCs are callable only by the trusted Viewer backend.
-- Running this file again installs the same definitions and preserves creations.
BEGIN;

DO $preflight$
DECLARE
  conflicting_function text;
BEGIN
  IF obj_description(to_regnamespace('s2v__private'), 'pg_namespace')
     IS DISTINCT FROM 's2v__ private 48-hour scene creations, installation v1' THEN
    RAISE EXCEPTION 'Install file 01 before the scene creation lifecycle';
  END IF;
  WITH expected(name, signature) AS (
    VALUES ('s2v__creation_begin', 'public.s2v__creation_begin(jsonb,text,jsonb)'),
           ('s2v__creation_publish', 'public.s2v__creation_publish(uuid)'),
           ('s2v__creation_resolve', 'public.s2v__creation_resolve(text)'),
           ('s2v__creation_claim_cleanup', 'public.s2v__creation_claim_cleanup(integer)'),
           ('s2v__creation_finish_cleanup', 'public.s2v__creation_finish_cleanup(uuid,uuid)')
  )
  SELECT p.oid::regprocedure::text INTO conflicting_function
    FROM expected e JOIN pg_proc p ON p.proname = e.name
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.prokind <> 'f' OR p.oid IS DISTINCT FROM to_regprocedure(e.signature)
           OR obj_description(p.oid, 'pg_proc') IS DISTINCT FROM 's2v__ creation RPC, installation v1')
    LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'An existing public routine conflicts with this installation: %', conflicting_function;
  END IF;
END;
$preflight$;

-- Reserve all object names before uploading any media. The caller retains the
-- random link token and sends its lowercase SHA-256 hex digest to the database.
CREATE OR REPLACE FUNCTION public.s2v__creation_begin(
  p_manifest jsonb, p_token_hash text, p_files jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  creation_id uuid;
  existing s2v__private.s2v__creations%ROWTYPE;
  requested_files jsonb;
  existing_files jsonb;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(p_manifest -> 'uploads') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_manifest -> 'overrides') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_files) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid creation manifest, token digest or delivery inventory'
      USING ERRCODE = '22023';
  END IF;

  -- Source paths describe members of the submitted ZIP. Object keys in Storage
  -- are independently generated from the database UUID and a delivery filename.
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_manifest -> 'uploads') AS u(id, value)
    WHERE u.id !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'
       OR jsonb_typeof(u.value) <> 'string'
       OR (u.value #>> '{}') !~ '^media/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,191}$'
       OR strpos(u.value #>> '{}', '..') > 0
  ) OR EXISTS (
    SELECT 1 FROM jsonb_each_text(p_manifest -> 'uploads') AS u(id, path)
    GROUP BY u.path HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Invalid upload ID or ZIP member path' USING ERRCODE = '22023';
  END IF;

  -- A media override names an upload. A text-only creation has zero upload
  -- references, an empty uploads object and an empty delivery inventory.
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_manifest -> 'overrides') AS o(id, value)
    WHERE jsonb_typeof(o.value) = 'object' AND (
      jsonb_typeof(o.value -> 'uploadId') IS DISTINCT FROM 'string'
      OR NOT ((p_manifest -> 'uploads') ? (o.value ->> 'uploadId'))
    )
  ) OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_manifest -> 'uploads') AS u(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_manifest -> 'overrides') AS o(id, value)
      WHERE o.value ->> 'uploadId' = u.id
    )
  ) THEN
    RAISE EXCEPTION 'The overrides and upload references differ' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_files) AS f(item)
    WHERE jsonb_typeof(f.item) <> 'object'
       OR NOT (f.item ?& ARRAY['upload_id','variant','delivery_name','mime_type',
                              'byte_size','width','height'])
       OR (f.item - ARRAY['upload_id','variant','delivery_name','mime_type',
                          'byte_size','width','height','duration_seconds']) <> '{}'::jsonb
       OR jsonb_typeof(f.item -> 'upload_id') <> 'string'
       OR jsonb_typeof(f.item -> 'variant') <> 'string'
       OR jsonb_typeof(f.item -> 'delivery_name') <> 'string'
       OR jsonb_typeof(f.item -> 'mime_type') <> 'string'
       OR jsonb_typeof(f.item -> 'byte_size') <> 'number'
       OR jsonb_typeof(f.item -> 'width') <> 'number'
       OR jsonb_typeof(f.item -> 'height') <> 'number'
       OR (f.item ? 'duration_seconds' AND jsonb_typeof(f.item -> 'duration_seconds') NOT IN ('number', 'null'))
       OR NOT ((p_manifest -> 'uploads') ? (f.item ->> 'upload_id'))
  ) OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_manifest -> 'uploads') AS u(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_files) AS f(item)
      WHERE f.item ->> 'upload_id' = u.id
    )
  ) THEN
    RAISE EXCEPTION 'The delivery inventory does not match the manifest' USING ERRCODE = '22023';
  END IF;

  INSERT INTO s2v__private.s2v__creations (token_hash, manifest)
  VALUES (p_token_hash, p_manifest)
  ON CONFLICT (token_hash) DO NOTHING
  RETURNING id INTO creation_id;
  IF FOUND THEN
    INSERT INTO s2v__private.s2v__creation_files (
      creation_id, upload_id, variant, delivery_name, mime_type, byte_size, width, height, duration_seconds
    )
    SELECT creation_id, f.upload_id, f.variant, f.delivery_name, f.mime_type,
           f.byte_size, f.width, f.height, f.duration_seconds
    FROM jsonb_to_recordset(p_files) AS f(upload_id text, variant text, delivery_name text,
      mime_type text, byte_size bigint, width integer, height integer, duration_seconds numeric);
    RETURN creation_id;
  END IF;

  -- A retry with the same token and inputs uses the same reservation.
  SELECT c.* INTO existing FROM s2v__private.s2v__creations c
  WHERE c.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reservation was concurrently removed; start a new creation' USING ERRCODE = '40001';
  END IF;
  IF existing.state = 'deleting' OR existing.expires_at <= clock_timestamp()
     OR (existing.state = 'staging' AND existing.staged_at + interval '1 hour' <= clock_timestamp()) THEN
    RAISE EXCEPTION 'Reservation has expired' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(f.item) ORDER BY f.item ->> 'delivery_name'), '[]')
    INTO requested_files FROM jsonb_array_elements(p_files) AS f(item);
  SELECT coalesce(jsonb_agg(
    jsonb_strip_nulls(to_jsonb(f) - ARRAY['creation_id','object_key']) ORDER BY f.delivery_name
  ), '[]') INTO existing_files FROM s2v__private.s2v__creation_files f WHERE f.creation_id = existing.id;
  IF existing.manifest <> p_manifest OR existing_files <> requested_files THEN
    RAISE EXCEPTION 'The token already belongs to different content' USING ERRCODE = '22023';
  END IF;
  RETURN existing.id;
END;
$function$;

-- Call after the Storage API confirms all uploads. A retry preserves the
-- original publication time. A missing file leaves the reservation in staging.
CREATE OR REPLACE FUNCTION public.s2v__creation_publish(p_creation_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  creation s2v__private.s2v__creations%ROWTYPE;
  publication_time timestamptz;
BEGIN
  SELECT c.* INTO creation FROM s2v__private.s2v__creations c WHERE c.id = p_creation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown reservation' USING ERRCODE = 'P0002'; END IF;
  IF creation.state = 'ready' AND creation.expires_at > clock_timestamp() THEN
    RETURN creation.expires_at;
  END IF;
  IF creation.state <> 'staging' OR creation.staged_at + interval '1 hour' <= clock_timestamp() THEN
    RAISE EXCEPTION 'Reservation is no longer publishable' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 's2v__creation_media' AND b.public IS FALSE) THEN
    RAISE EXCEPTION 'A private s2v__creation_media bucket is required' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM s2v__private.s2v__creation_files f
    LEFT JOIN storage.objects o ON o.bucket_id = 's2v__creation_media' AND o.name = f.object_key
    WHERE f.creation_id = p_creation_id AND (
      o.name IS NULL
      OR (o.metadata ->> 'size' IS NOT NULL AND o.metadata ->> 'size' <> f.byte_size::text)
      OR (o.metadata ->> 'mimetype' IS NOT NULL AND o.metadata ->> 'mimetype' <> f.mime_type)
    )
  ) THEN
    RAISE EXCEPTION 'Delivery media is missing or its storage metadata differs' USING ERRCODE = '55000';
  END IF;
  publication_time := clock_timestamp();
  UPDATE s2v__private.s2v__creations
    SET state = 'ready', published_at = publication_time, expires_at = publication_time + interval '48 hours'
    WHERE id = p_creation_id RETURNING expires_at INTO creation.expires_at;
  RETURN creation.expires_at;
END;
$function$;

-- Internal result for Viewer. The public descriptor substitutes same-origin
-- media URLs for object keys. Run this check for new descriptor and asset reads.
CREATE OR REPLACE FUNCTION public.s2v__creation_resolve(p_token_hash text)
RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
  SELECT coalesce((
    SELECT CASE
      WHEN c.published_at IS NULL THEN jsonb_build_object('status', 404)
      WHEN c.state <> 'ready' OR c.expires_at <= clock_timestamp() THEN jsonb_build_object('status', 410)
      ELSE jsonb_build_object(
        'status', 200, 'manifest', c.manifest, 'published_at', c.published_at, 'expires_at', c.expires_at,
        'files', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(f) - 'creation_id')
                              ORDER BY f.delivery_name), '[]') FROM s2v__private.s2v__creation_files f WHERE f.creation_id = c.id)
      )
    END FROM s2v__private.s2v__creations c WHERE c.token_hash = p_token_hash
  ), jsonb_build_object('status', 404));
$function$;

-- Workers may claim disjoint batches concurrently. In-flight reservations get
-- an hour to finish. Reclaim unfinished deletions after a ten-minute lease.
CREATE OR REPLACE FUNCTION public.s2v__creation_claim_cleanup(p_limit integer DEFAULT 25)
RETURNS TABLE (creation_id uuid, lease_id uuid, object_keys text[])
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  claim_time timestamptz := clock_timestamp();
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Cleanup batch size must be from 1 to 100' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    WITH candidates AS (
      SELECT c.id FROM s2v__private.s2v__creations c
      WHERE (c.state = 'staging' AND c.staged_at <= claim_time - interval '1 hour')
         OR (c.state = 'ready' AND c.expires_at <= claim_time)
         OR (c.state = 'deleting' AND c.cleanup_lease_until <= claim_time)
      ORDER BY CASE c.state WHEN 'staging' THEN c.staged_at + interval '1 hour'
                WHEN 'ready' THEN c.expires_at ELSE c.cleanup_lease_until END, c.id
      LIMIT p_limit FOR UPDATE OF c SKIP LOCKED
    ), claimed AS (
      UPDATE s2v__private.s2v__creations c
        SET state = 'deleting', cleanup_lease_id = gen_random_uuid(),
            cleanup_lease_until = claim_time + interval '10 minutes'
        FROM candidates q WHERE c.id = q.id RETURNING c.id, c.cleanup_lease_id
    )
    SELECT c.id, c.cleanup_lease_id,
      ARRAY(SELECT f.object_key FROM s2v__private.s2v__creation_files f WHERE f.creation_id = c.id ORDER BY f.delivery_name)
    FROM claimed c;
END;
$function$;

-- The worker uses Storage's remove API for the claimed keys first. SQL reads
-- the Storage catalogue to confirm completion; it never deletes storage rows.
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

REVOKE ALL ON FUNCTION public.s2v__creation_begin(jsonb, text, jsonb),
  public.s2v__creation_publish(uuid), public.s2v__creation_resolve(text),
  public.s2v__creation_claim_cleanup(integer), public.s2v__creation_finish_cleanup(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.s2v__creation_begin(jsonb, text, jsonb),
  public.s2v__creation_publish(uuid), public.s2v__creation_resolve(text),
  public.s2v__creation_claim_cleanup(integer), public.s2v__creation_finish_cleanup(uuid, uuid)
  TO service_role;

COMMENT ON FUNCTION public.s2v__creation_begin(jsonb, text, jsonb) IS 's2v__ creation RPC, installation v1';
COMMENT ON FUNCTION public.s2v__creation_publish(uuid) IS 's2v__ creation RPC, installation v1';
COMMENT ON FUNCTION public.s2v__creation_resolve(text) IS 's2v__ creation RPC, installation v1';
COMMENT ON FUNCTION public.s2v__creation_claim_cleanup(integer) IS 's2v__ creation RPC, installation v1';
COMMENT ON FUNCTION public.s2v__creation_finish_cleanup(uuid, uuid) IS 's2v__ creation RPC, installation v1';

NOTIFY pgrst, 'reload schema';
COMMIT;
