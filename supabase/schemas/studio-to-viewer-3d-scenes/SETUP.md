# Install 48-hour scene creations in Supabase Studio

Use the self-hosted **joemore.com** project. This package installs private creation records and the database operations for the future Viewer receiver. You run the four SQL files manually. Studio and Viewer start using the new system after their integration is deployed.

## Naming convention

`s2v__` stands for Studio to Viewer. The private schema is `s2v__private`. Its tables are `s2v__creations` and `s2v__creation_files`. The five backend RPCs, their two Storage policies, the private bucket `s2v__creation_media`, and application-owned indexes and constraints all use the same prefix. This bundle is for a fresh install. Use the four SQL files from this folder together.

## Installation order

In **SQL Editor → New query**, paste one entire file at a time and select **Run**. Use the Studio database administrator account. The first three scripts each run in a single transaction.

| Order | Action | Expected result |
| --- | --- | --- |
| 1 | Run `01_schema.sql`. | Creates the private `s2v__private` schema, the creation and delivery-file tables, access restrictions, and cleanup indexes. |
| 2 | Run `02_lifecycle.sql`. | Installs five backend-only functions in `public`. Existing Data API clients can use RPC without exposing the private schema. |
| 3 | Create the private bucket using the steps below. | One empty bucket named `s2v__creation_media`. |
| 4 | Run `03_storage_guard.sql`. | Validates the bucket settings and adds two bucket-specific restrictions for browser roles. |
| 5 | Run `04_verify.sql`. | Nine rows, all **PASS**. This query reads configuration and privileges. |

File 01 is a one-time install. If it reports that `s2v__private` already exists, inspect that schema before proceeding. For a previous installation of this same package, start with the verification file and complete the missing steps. Files 02 and 03 can be rerun over their own installations. If 03 reports a bucket setting mismatch, adjust the setting in Storage and rerun 03. All three installers leave unrelated objects in place.

## Create the private bucket

1. Open **Storage → Buckets → New bucket** in Supabase Studio. Set the name to **`s2v__creation_media`**, including the double underscore.
2. Leave **Public bucket** off. If your Studio offers object versioning, leave it **disabled** on this new bucket. Versioning can retain old bytes after an ordinary delete.
3. Turn on the bucket's **file size limit**. Set it to **32 MiB per object**, or **33,554,432 bytes** in a bytes field. This accommodates the current maximum validated clip. The upload ZIP goes to Viewer, so the bucket limit applies to each finished media file.
4. Turn on **allowed MIME types** and add exactly **`image/webp`**, **`video/mp4`**, and **`video/webm`**. Viewer will convert photos and posters to WebP and store validated MP4 or WebM clips. A text-only creation uses zero bucket objects.
5. Select **Create bucket**. Some Studio versions put restrictions under **Edit bucket** after creation. Save the settings there if needed. File 03 checks the exact byte count and MIME list. The SQL installs the required access restrictions.

If your self-hosted Studio cannot set the byte count exactly or lacks MIME controls, use the Storage API from a trusted server with a configured server client to update the new bucket. Here is the equivalent call:

```js
const { error } = await serverSupabase.storage.updateBucket("s2v__creation_media", {
  public: false,
  fileSizeLimit: 33554432,
  allowedMimeTypes: ["image/webp", "video/mp4", "video/webm"],
});
if (error) throw error;
```

On the home server, check that the Storage service's global `FILE_SIZE_LIMIT` permits a 32 MiB object and its storage backend survives container replacement. For a file-backed installation, check the durable mount for `FILE_STORAGE_BACKEND_PATH` as well as the Postgres data volume. File 04 verifies database and bucket settings. A later integration test should actually upload, read, and delete through Storage, and reopen a link after replacing the Viewer container. [Bucket setup](https://supabase.com/docs/guides/storage/buckets/creating-buckets) · [Self-hosted Storage settings](https://supabase.com/docs/guides/self-hosting/storage/config) · [Object versioning](https://supabase.com/docs/guides/storage/buckets/object-versioning)

## What the schema stores

- **`s2v__private.s2v__creations`** holds the normalized `joemore.creation` JSON, its scene ID and template revision, a hash of the random share token, publication and expiry times, and cleanup state. Viewer still owns the trusted scene manifest catalogue and validates each override against its specific template revision.
- **`s2v__private.s2v__creation_files`** holds the inventory of processed delivery files, including variants of the same image. Each row records the logical upload ID, variant, safe delivery name, MIME type, byte count, dimensions, and video duration where applicable. Storage object keys are generated as `<internal-creation-uuid>/<delivery-name>`. Keep these keys and the server credential inside Viewer.
- **`s2v__creation_media`** contains the actual media bytes. Template assets continue to use the template release's existing locations.

## How Viewer will use it

| Server RPC | Contract |
| --- | --- |
| `s2v__creation_begin(p_manifest, p_token_hash, p_files)` | Before uploading, reserve the creation UUID and complete delivery inventory. Hash the lowercase 64-hex link token as its UTF-8 string using SHA-256, and store the lowercase hex digest. Generate the token from 32 cryptographically random bytes. Retry an interrupted request with the same token, manifest, and inventory. Use an empty file array for a text-only creation. |
| `s2v__creation_publish(p_creation_id)` | Call after Storage acknowledges every upload. Checks object presence and available size/type metadata, then publishes the record. Returns the database-issued expiry, exactly 48 hours after publication. A retry returns the original deadline. |
| `s2v__creation_resolve(p_token_hash)` | Call for each descriptor request and each media GET or HEAD. Internal status 200 includes manifest and file inventory. Viewer serves only the requested inventory member through its own URL and applies private/no-store headers. An expired published record returns 410 while tracked, and a removed or unknown record returns 404. Visits do not renew the share. |
| `s2v__creation_claim_cleanup(p_limit)` | A scheduled server worker claims expired creations and staging reservations abandoned for an hour, in bounded batches. Each claim includes the UUID, a ten-minute lease and the object keys to remove. |
| `s2v__creation_finish_cleanup(p_creation_id, p_lease_id)` | After deleting the claimed objects through the Storage API, finish with the matching lease. The function returns true and removes the creation and inventory only when its object prefix is empty. An incomplete deletion remains eligible for another attempt when the lease expires. |

Each entry in `p_files` is a JSON object. For a converted photo, for example:

```json
{
  "upload_id": "family-photo",
  "variant": "main",
  "delivery_name": "family-photo.webp",
  "mime_type": "image/webp",
  "byte_size": 82419,
  "width": 1200,
  "height": 900
}
```

For a clip, include numeric `duration_seconds`. Supply the actual values measured by Viewer. Viewer validates the ZIP, image/video bytes and supported codecs, and enforces upload limits before reserving inventory. Upload to reserved keys with overwrite disabled. Bound upload time well inside the one-hour staging window. If a delayed upload completes after the reservation has lapsed, remove that object through Storage. A periodic reconciliation of this dedicated bucket can catch orphaned late writes after a process crash.

The bucket setting limits each file. Choose the installation's total active-share and storage-byte quotas before connecting public uploads. If multiple Viewer instances accept POSTs, coordinate those reservations centrally so concurrent requests share one capacity limit.

## Access and cleanup

The integration uses a server-only Supabase credential mapped to `service_role`. The public Studio sends its ZIP to Viewer. Browser roles cannot call the five functions, query the private tables, or access this bucket through ordinary Storage policies. Keep `s2v__private` out of the Data API exposed schema list. The functions use the standard exposed `public` schema and execute with the caller's privileges. [Data API access](https://supabase.com/docs/guides/api/securing-your-api) · [Storage access control](https://supabase.com/docs/guides/storage/security/access-control)

The 48-hour clock starts when publication succeeds. The read check enforces the deadline independently of physical deletion. In the Viewer integration, run a cleanup worker periodically, for example once per minute, and resume pending work on startup. It must call the Storage API to delete bytes and then finalize the database record. Run this worker separately from Admin's existing 24-hour stale-upload cleanup. [Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects)
