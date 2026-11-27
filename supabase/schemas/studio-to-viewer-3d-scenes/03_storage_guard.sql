-- Run after creating s2v__creation_media in the Storage panel. This file installs
-- two bucket-specific RLS policies. Re-running replaces only its own policies.
BEGIN;

DO $preflight$
DECLARE
    target storage.buckets%ROWTYPE;
    expected_types CONSTANT text[] := ARRAY['image/webp', 'video/mp4', 'video/webm'];
BEGIN
    SELECT * INTO target FROM storage.buckets WHERE id = 's2v__creation_media';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Create the private s2v__creation_media bucket in the Storage panel first.';
    END IF;
    IF target.public IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Turn off Public bucket for s2v__creation_media before running this file.';
    END IF;
    IF target.file_size_limit IS DISTINCT FROM 33554432 THEN
        RAISE EXCEPTION 'Set the s2v__creation_media per-file limit to 32 MiB (33,554,432 bytes). Current bytes: %', target.file_size_limit;
    END IF;
    IF target.allowed_mime_types IS NULL
       OR NOT (target.allowed_mime_types @> expected_types AND target.allowed_mime_types <@ expected_types) THEN
        RAISE EXCEPTION 'Set the s2v__creation_media MIME allowlist to image/webp, video/mp4 and video/webm.';
    END IF;
    -- Older self-hosted Storage versions do not have the versioning column.
    IF COALESCE(to_jsonb(target)->>'versioning_status', 'DISABLED') <> 'DISABLED' THEN
        RAISE EXCEPTION 'Use a dedicated s2v__creation_media bucket with object versioning disabled. Suspending versioning can retain older bytes.';
    END IF;
    IF EXISTS (
        SELECT FROM pg_catalog.pg_class
        WHERE oid IN ('storage.objects'::regclass, 'storage.buckets'::regclass) AND NOT relrowsecurity
    ) THEN
        RAISE EXCEPTION 'The standard Supabase RLS configuration is required on storage.buckets and storage.objects. Review the existing settings before installing this guard.';
    END IF;

    -- Protect an unrelated policy if the installation names happen to collide.
    IF EXISTS (
        SELECT FROM pg_catalog.pg_policy
        WHERE ((polrelid = 'storage.objects'::regclass AND polname = 's2v__creation_private_objects')
            OR (polrelid = 'storage.buckets'::regclass AND polname = 's2v__creation_private_bucket'))
          AND pg_catalog.obj_description(oid, 'pg_policy') IS DISTINCT FROM 's2v__ storage guard v1'
    ) THEN
        RAISE EXCEPTION 'A different Storage policy uses a JoeMore installation name. Review the policy before proceeding.';
    END IF;
END
$preflight$;

-- Restrictive policies are ANDed with any existing permissive policies.
-- The server-only service_role bypasses RLS. Browser roles cannot read, write,
-- list or sign objects in this bucket, or use bucket management to make it public.
DROP POLICY IF EXISTS s2v__creation_private_objects ON storage.objects;
CREATE POLICY s2v__creation_private_objects ON storage.objects
    AS RESTRICTIVE FOR ALL TO anon, authenticated
    USING (bucket_id IS DISTINCT FROM 's2v__creation_media')
    WITH CHECK (bucket_id IS DISTINCT FROM 's2v__creation_media');
COMMENT ON POLICY s2v__creation_private_objects ON storage.objects
    IS 's2v__ storage guard v1';

DROP POLICY IF EXISTS s2v__creation_private_bucket ON storage.buckets;
CREATE POLICY s2v__creation_private_bucket ON storage.buckets
    AS RESTRICTIVE FOR ALL TO anon, authenticated
    USING (id IS DISTINCT FROM 's2v__creation_media')
    WITH CHECK (id IS DISTINCT FROM 's2v__creation_media');
COMMENT ON POLICY s2v__creation_private_bucket ON storage.buckets
    IS 's2v__ storage guard v1';

COMMIT;
