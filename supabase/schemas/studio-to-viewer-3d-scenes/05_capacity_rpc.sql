-- Upgrade an existing s2v installation. Run this whole file in Studio as the
-- same role that installed 02. No Storage owner role or table changes required.
BEGIN;
DO $check$
DECLARE
  target oid := to_regprocedure('public.s2v__creation_begin(jsonb, text, jsonb)');
BEGIN
  IF target IS NULL OR coalesce(obj_description(target, 'pg_proc'), '') NOT IN
     ('s2v__ creation RPC, installation v1', 's2v__ creation begin, capacity v2') THEN
    RAISE EXCEPTION 'Expected the installed s2v__creation_begin RPC. Check the database and installation first.';
  END IF;
  IF EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace
             AND proname = 's2v__creation_begin' AND oid <> target) THEN
    RAISE EXCEPTION 'Unexpected overload of s2v__creation_begin.';
  END IF;
END;
$check$;

CREATE OR REPLACE FUNCTION public.s2v__creation_begin(
  p_manifest jsonb, p_token_hash text, p_files jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  max_creations CONSTANT bigint := 100;
  max_delivery_bytes CONSTANT bigint := 1073741824; -- 1 GiB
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

  -- READ COMMITTED takes a fresh snapshot after a waiting caller acquires the lock.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Creation reservations require READ COMMITTED isolation' USING ERRCODE = '25001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('s2v__creation_begin'));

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
    -- Count the new reservation and its validated inventory in this transaction.
    -- All states retain their capacity until cleanup finishes. An exception
    -- rolls back both inserts; identical retries take the existing-row branch.
    IF (SELECT count(*) FROM s2v__private.s2v__creations) > max_creations
       OR (SELECT coalesce(sum(byte_size), 0) FROM s2v__private.s2v__creation_files) > max_delivery_bytes THEN
      RAISE EXCEPTION 'Creation storage is at capacity. Please try later.' USING ERRCODE = 'PT507';
    END IF;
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

REVOKE ALL ON FUNCTION public.s2v__creation_begin(jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.s2v__creation_begin(jsonb, text, jsonb) TO service_role;
COMMENT ON FUNCTION public.s2v__creation_begin(jsonb, text, jsonb) IS 's2v__ creation begin, capacity v2';
NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT obj_description('public.s2v__creation_begin(jsonb, text, jsonb)'::regprocedure, 'pg_proc') AS installed_version;
