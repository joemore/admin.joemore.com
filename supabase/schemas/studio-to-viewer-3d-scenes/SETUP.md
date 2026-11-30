# Install 48-hour scene creations in Supabase Studio

For an existing installation with creations or bucket objects, use the [production cutover runbook](../../../docs/creations-cutover.md). It covers preflight, controlled clearing of disposable test data, version checks, deployment order, and rollback.

For a fresh installation, use the self-hosted **joemore.com** Supabase project and install Admin membership migrations `001_admin_users.sql` and `002_admin_access.sql` first. Keep the schema `s2v__private` and the bucket `s2v__creation_media` private.

## Installation order

In **SQL Editor → New query**, paste one entire file at a time and select **Run**. Use the Studio database administrator account. The first three scripts each run in a single transaction.

| Order | Action | Expected result |
| --- | --- | --- |
| 1 | Run `01_schema.sql`. | Creates the private `s2v__private` schema, the creation and delivery-file tables, access restrictions, and cleanup indexes. |
| 2 | Run `02_lifecycle.sql`. | Installs five backend-only functions in `public`. Existing Data API clients can use RPC without exposing the private schema. |
| 3 | Create the private bucket using the steps below. | One empty bucket named `s2v__creation_media`. |
| 4 | Run `03_storage_guard.sql`. | Validates the bucket settings and adds two bucket-specific restrictions for browser roles. |
| 5 | Run `04_verify.sql`. | Nine rows, all **PASS**. This query reads configuration and privileges. |
| 6 | Run `05_capacity_rpc.sql`. | Installs shared capacity accounting for 100 reservations and 1 GiB of delivery storage. |
| 7 | Run `06_creations_dashboard.sql`. | Installs membership-checked Admin reads, expiry edits and preview issuance. |
| 8 | Run `07_short_links_dated_storage.sql` on the empty installation. | Installs the short-code registry, retry receipt and dated object keys. |
| 9 | Run `07_verify.sql`. | Nine **PASS** rows verify the current contract, permissions, bucket and inventory. |

File 01 is a one-time installation. Run 04 before the upgrades and use the 07 verifier after step 8. If a preflight finds an existing installation, determine its version before proceeding. The [cutover runbook](../../../docs/creations-cutover.md) includes the read-only version queries.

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

- **`s2v__private.s2v__creations`** holds the normalized `joemore.creation` JSON, its scene ID and template revision, the independent retry-attempt digest and first-reservation UTC folder, publication and expiry times, and cleanup state. Viewer still owns the trusted scene manifest catalogue and validates each override against its specific template revision.
- **`s2v__private.s2v__creation_files`** holds the inventory of processed delivery files, including variants of the same image. Each row records the logical upload ID, variant, safe delivery name, MIME type, byte count, dimensions, and video duration where applicable. Postgres assigns and returns exact object keys as `YYYYMMDD/<internal-creation-uuid>/<delivery-name>`. Keep these keys and the server credential inside Viewer.
- **`s2v__private.s2v__creation_codes`** holds SHA-256 digests for both 16-character visitor and Admin codes in a single unique namespace. Admin grants have their own deadline. Short-lived retired-attempt records prevent replay after cleanup.
- **`s2v__creation_media`** contains the actual media bytes. Template assets continue to use the template release's existing locations.

## Viewer RPCs after migration 07

| Server RPC | Contract |
| --- | --- |
| `s2v__creation_begin(p_attempt_hash, p_zip_hash, p_code_hashes, p_manifest, p_files)` | Reserve capacity once per encrypted ticket, choose the first available candidate digest, and return the creation UUID, candidate index, and exact file keys. A retry uses the same ticket and inventory. Text-only creations have an empty file array. |
| `s2v__creation_receipt(p_attempt_hash, p_zip_hash)` | Recovers an existing publication for a matching retry ticket, including the chosen candidate index and current deadline. |
| `s2v__creation_publish(p_creation_id)` | Call after Storage acknowledges every upload. Checks object presence and available size/type metadata, then publishes the record. Returns the database-issued expiry, exactly 48 hours after publication. An already-published live creation returns its current deadline. |
| `s2v__creation_resolve(p_token_hash)` | Call for each short-link entry, descriptor request, and media GET or HEAD. Internal status 200 includes manifest and file inventory. Viewer serves only the requested inventory member through its own URL and applies private/no-store headers. An expired published record returns 410 while tracked, and a removed or unknown record returns 404. Visits do not renew the share. |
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

The bucket setting limits each file. All Viewer instances share the PostgreSQL reservation lock and the installed capacity limits. Every tracked creation and its delivery files occupy capacity until cleanup finishes.

## Access and cleanup

The integration uses a server-only Supabase credential mapped to `service_role`. The public Studio sends its ZIP to Viewer. Browser roles cannot call the six Viewer functions, query the private tables, or access this bucket through ordinary Storage policies. Keep `s2v__private` out of the Data API exposed schema list. The functions use the standard exposed `public` schema and execute with the caller's privileges. [Data API access](https://supabase.com/docs/guides/api/securing-your-api) · [Storage access control](https://supabase.com/docs/guides/storage/security/access-control)

The 48-hour clock starts when publication succeeds. The read check enforces the deadline independently of physical deletion. In the Viewer integration, run a cleanup worker periodically, for example once per minute, and resume pending work on startup. It must call the Storage API to delete bytes and then finalize the database record. Run this worker separately from Admin's existing 24-hour stale-upload cleanup. [Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects)
