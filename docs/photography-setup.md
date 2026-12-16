# Photography Manager

The current work is local. A local URL can still connect to live Supabase and R2. Use disposable data and mock storage for tests. No public website changes, object migration, derivative regeneration, archive sweep or automatic purge are required.

## Upgrade an existing Photography installation

1. Review [016_photography_library.sql](../supabase/schemas/016_photography_library.sql) and [schema notes](../supabase/schemas/README.md#photography-upgrade). Rehearse on the disposable cluster described below. The database must already contain Photography 004. Leave earlier schemas unchanged.
2. For a separately approved rollout, confirm the database backup and independent private-file recovery options. Pause Photography writes and drain old workers, including imports and publication copies. Confirm that the configured account and both R2 buckets are unchanged.
3. Apply only 016 once as the trusted database owner. It changes the edit RPC signature, removes direct browser access to all five forced-RLS tables and reserves RPCs and table access for the verified server. Wait for the schema cache reload and run [verify_016_photography_library.sql](../supabase/tests/verify_016_photography_library.sql). All eight results must be true.
4. Start the matching Admin build. Check authentication, library counts, album order, editor restrictions and Trash visibility before reopening writes. Keep hosted storage checks in a separately authorised test environment. No change to the public application is needed.

A failed SQL transaction can be rolled back. After commit, pause writes and fix forward with code that understands 016. An older build can expose trashed records or private state. Keep the pending rows, keys and versions intact. **Rolling back code or restoring metadata cannot recover purged R2 files.** Reconcile file availability separately from any backup restore.

## Fresh installation

1. Use Node 22 or later and the Yarn version pinned in `package.json` via `corepack yarn`.
2. Review and manually install `supabase/schemas/004_photography.sql` after existing schemas 001–003, once, using the trusted SQL Editor. This creates five photography tables and three service-only RPCs. Apply and verify 016 as described above before starting this Admin build. Do not rerun the foundation schemas. Keep `private` outside the Data API's exposed schemas. No anonymous photography grants or public views are installed.
3. Manually create the **private** R2 bucket `joemore-com-photography-originals` in the same account as `joemore-com-cdn`. Disable r2.dev public access and do not attach a custom domain. It holds `originals/<item UUID>/` and `staging/<item UUID>/`.
4. Set `R2_PHOTOGRAPHY_ORIGINALS_BUCKET=joemore-com-photography-originals` on the admin server. Existing `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_BASE_URL`, `SUPABASE_SECRET_KEY`, and public Supabase settings remain in use. Use a server-only Object Read & Write key restricted to these **two** buckets; server-side derivative copies need access to both. Never use a `NEXT_PUBLIC_` prefix for credentials. See `.env.example` and the existing Media Library setup guide.
5. Apply the private bucket CORS rule below manually, replacing/adding only the actual admin origins you use. No CDN upload CORS change is required for photography; browsers upload exclusively to private staging/originals. Preserve existing public-bucket rules.
6. Restart the local admin app and open `/photography`. Cloudflare Access continues to protect the deployed admin origin; every API separately verifies the Supabase user and current active membership.

```json
[
  {
    "AllowedOrigins": ["https://admin.joemore.com", "http://localhost:3000"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type", "content-disposition", "cache-control", "if-none-match", "x-amz-meta-asset-id", "range"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
    "MaxAgeSeconds": 600
  }
]
```

Browser-set signed headers must be allowed by CORS. Browsers compute Content-Length from the Blob; application code must not set that forbidden header. Signed upload links last ten minutes, and multipart part links are issued just before each part. Import sessions last 24 hours. Private preview links last ten minutes. A failed thumbnail refreshes once through the authenticated API and then offers a manual retry.

## First import and publication

Open Photography → Import, drop photographs or videos, then choose **Import items**. Each item shows its own progress and retry action. Image originals upload without recompression; browser-generated, orientation-corrected WebP display images (maximum longest edge 2560, no upscaling) and 480px thumbnails upload privately. Publication independently removes EXIF/XMP from every WebP derivative. Thumbnails, never originals, power the grid.

For a video, supply a separate web-ready MP4/WebM, or explicitly confirm the original is already optimized and its embedded location metadata reviewed. Browser decoding generates a poster and thumbnail. There is no FFmpeg or automatic video transcoding. Supplied video bytes may contain metadata: review/sanitize them before publishing.

Choose **Edit imported items** to work through a batch using the filmstrip or Left/Right keys. Fields in focus retain normal arrow-key behavior. Edits remain attached to each item while navigating; save each changed item. Closing warns about unsaved edits. Metadata with no EXIF stays blank and can be entered manually. `capture_local` stores the original wall-clock time without a timezone. `date_taken` is an instant only when an explicit offset is known; entering a timezone label does not silently convert it.

Use inline tag search/create, removable chips, and tag rename management. An album is a collection, not a storage folder. Library multiselect can add tags/albums or apply the offered metadata fields. Album ordering supports drag/drop and keyboard buttons; saving order changes database positions only. Deleting an album leaves photographs and R2 objects intact.

Save metadata, then use Publishing → **Publish to CDN**. Only completed, verified derivatives are copied under versioned `u/photography/<item UUID>/` keys in `joemore-com-cdn`. The original remains private, and existing Media Library records/URLs are untouched. The optional `media_asset_id` supports future explicit linking; photography does not create duplicate generic Media Library records. Copy the public media URL or use Public preview. The public `/gallery` website is not implemented.

Publication records destination keys before copying and marks an item published only after all derivatives finish. On failure, the item remains visible with its operation/error state. Retry publication, or remove partially published derivatives with unpublish. Publication uses a two-minute recovery window and bounded provider writes. Retry a failed publication using the recorded versioned paths. Wait for any indicated copy deadline before unpublishing or moving the item to Trash. Unpublish changes the metadata to draft first and removes only owned photography CDN objects. It keeps originals and staged derivatives for later publication.

Photography CDN objects use `public, max-age=0, s-maxage=0, must-revalidate`, rather than the generic Media Library's immutable caching. **Manually ensure no Cloudflare cache rule overrides origin caching for `u/photography/*`** before relying on immediate unpublication. Purge that path manually if an overriding rule has cached it. No purge credentials or Cloudflare configuration automation is introduced. Previously downloaded or independently saved copies cannot be revoked; public images and videos remain savable at the network level.

Original downloads require individual review, explicit enablement, a published ready item, and a fresh authorized server request. The admin UI exposes an admin-only test download operation with a five-minute signed GET. Raw originals can carry GPS even when display locations are hidden; missing EXIF detection is not proof of absence. No public download endpoint exists yet. Signed R2 URLs necessarily identify their resource in their path and are bearer permissions: never persist them as public metadata or log/share them.

## Phase 1 · Capture order and single-item Trash

The grid and list start with **Date taken · Newest first**. Choose oldest first, either date-added direction or Title A–Z. Sorting retains filters, returns to page one and clears the current page’s selection and bulk form. An invalid or inaccessible browser preference falls back to the default. Date ordering and the year filter use the original wall-clock value, otherwise the UTC instant. Missing dates come last in both directions. UUID resolves ties. Album and public display order are independent.

- Use **Unpublish** to remove public copies and keep a library item. To remove one ready item, open **Delete…** from its actions menu or editor. Save any drafts first. Review the filename, public links, memberships and covers. Cancel is initially focused.
- **Move to Trash** immediately hides the item, clears covers, stops new downloads and publication, and tries to remove each recorded public copy. Previously issued signed links can still work until expiry. An HTTP 202 means some files are still outstanding. Private files, metadata, tags, membership positions and the fingerprint reservation remain.
- After every public file is resolved, **Restore as draft** returns surviving album memberships. An intervening album reorder places hidden items after the visible order. Deleted albums and replaced covers stay as they are. Restore leaves downloads off and never republishes.
- **Delete permanently…** requires a second confirmation and the exact original filename. The safety window ends twelve minutes after upload completion for new imports, or twelve minutes after the recorded import-session expiry on older rows. This allows ten-minute signed uploads to expire plus a two-minute margin. Once the private purge is claimed, restore is disabled. Each generated file, including any video poster, must be resolved before the private original. The final conditional row deletion removes the item's assignments. Albums, tag definitions, linked Media Library assets and the NAS are unaffected.

### R2 recovery

Only active `admin` and `super_admin` accounts with a verified session and any required MFA can use Trash and recovery. Requests identify an item and file role. The server uses its own bucket configuration, the exact recorded key and the R2 `asset-id` metadata. Each mutation compares the original `expected_updated_at` string and requires confirmation. Do not round the timestamp or supply a storage path. Only one cleanup worker can claim a version.

1. Open **R2 cleanup (N)**. It counts file reminders, with unverified acknowledgements shown separately. Find the relevant item by following **View cleanup** from Trash. Check whether it is a public CDN copy or a private file. If a worker stopped or the reply was lost, refresh the server view. Wait until the displayed retry time before retrying. An interrupted final row removal can be resumed without repeating successful storage deletions.
2. Prefer **Retry** after restoring access. For a manual check, copy the **bucket** and **full object key** separately. Use the exact versioned key displayed, including any `-thumb.webp` or `-poster.webp` suffix. Never delete a prefix. Compare custom metadata `asset-id` with the displayed item UUID. Stop if it is missing, differs, or the path is flagged unsafe. Investigate the record and ownership before proceeding. **Recheck ownership** only inspects an earlier conflict.
3. If authorised and identity is verified, remove only that exact object in R2. Choose **I deleted this in R2** and confirm the single file. This action calls HEAD and never R2 DELETE. An explicit 404 resolves that file. A present object stays pending. A 403, timeout or other read failure records the report separately and clears only that administrator’s local reminder. The server still lists the unresolved file and blocks restoration or final deletion until verified.
4. If a public URL still serves a cached copy, use the separate public URL for an authorised CDN cache purge. Removing an R2 object does not purge every cache. Reopen Photography and verify the outstanding files, counts and affected albums.

Browser reminders are versioned by origin and signed-in administrator. Only public bucket/key pairs or opaque item/role references are saved. The recovery record in PostgreSQL survives unavailable, full or corrupt browser storage and interrupted sessions. Keep the original account and bucket configuration while resolving pending files. The abandoned-import cleaner is independent of Trash.

## Phase 2 · Review and thumbnails

Search by partial filename such as `0287` alongside the existing filters. **Needs attention** filters before counting and paging. Click a missing-field badge to open the relevant tab. Either timestamp is sufficient. A hidden pin or coordinates of zero still count. Whitespace-only text counts as blank. Camera and lens gaps are optional. Date-only, estimated, timezone and source notes are clues. They never generate a precise time. Pasting a valid latitude/longitude pair leaves location visibility unchanged.

**Save & next** patches changed fields and advances after a successful save using the same tab and filters. A row that stops matching may shift the next result onto the current page. A conflict preserves the draft. If only the subsequent read failed, use **Retry next**. Each edited photo retains its own draft during navigation.

Bulk selection is limited to the current page. Check the filenames, skips and replacements in the preview. **Fill blanks only** applies to place, region, country, make, model and lens. Opt in to overwrites deliberately. Tags and albums are additive. Featured and visibility stay unchanged unless explicitly selected. A stale item rejects the whole batch. Refresh and review it again. The API limit is 100. Bulk changes cannot publish, copy camera settings, acknowledge GPS review or enable downloads.

**Fill** crops the grid cell using CSS. **Fit** shows the complete thumbnail. Both use the existing 480 px WebP thumbnails. The active editor loads the larger private preview. Small import rows use the prepared thumbnail, and temporary browser URLs are released when replaced or removed. No originals are requested for browsing.

## Safe future public contract

Do not grant anon access to management tables or reuse `/api/photography` for public reads. Build a separate trusted server read operation that independently filters `trashed_at IS NULL AND status='published' AND storage_status='ready'` and constructs an explicit field allowlist:

```ts
type PublicGalleryItem = {
  id: string; type: "photo" | "video";
  title: string; caption: string | null; description: string | null; altText: string | null;
  displayUrl: string; thumbnailUrl: string; posterUrl: string | null;
  width: number | null; height: number | null; durationMs: number | null;
  captureLocal: string | null; captureTimezone: string | null; dateTaken: string | null;
  camera: { make: string | null; model: string | null; lens: string | null;
    aperture: number | null; shutterSpeed: string | null; iso: number | null; focalLength: number | null };
  location: null | { name: string | null; country: string | null; region: string | null;
    latitude: number | null; longitude: number | null };
  tags: { name: string; slug: string }[];
  albums: { title: string; slug: string }[];
  featured: boolean; displayOrder: number | null; publishedAt: string;
  originalDownloadEnabled: boolean;
};
```

Derive URLs only from approved public keys and the configured CDN origin. Hidden location must produce `null`, including place name/country/region; approximate location rounds coordinates to one decimal degree and excludes altitude and precise place names. Exact location can include explicitly approved coordinates. A future gallery must decide whether titles/captions themselves reveal sensitive places. Include only published albums and published items within them; album publication never auto-publishes member media. Do not expose `camera_settings` JSON without a separate allowlist.

The management dimensions describe the original. Determine actual display-image dimensions from the derivative when implementing the public image component, accounting for orientation and downscaling; do not assume the original dimensions match the WebP bytes.

Never include private keys, upload state, fingerprints, uploader identities, internal errors, credentials, admin rows, or signed private-preview links. For future public original downloads, accept only an item UUID; recheck ready/published/allow-download/review flags server-side and redirect to a five-minute signed original GET. Do not accept a bucket or object key. Use no-store responses; previously issued GET permissions remain usable until expiry even if permissions change. Return availability flags, not signed URLs, in listings. No original key is a permanent public identifier.

## Cleanup and validation

Library → **Clean abandoned imports** processes at most 30 expired pending/failed imports, after the 24-hour session plus the ten-minute signing window and a two-minute safety interval. It aborts multipart sessions and removes only matching ownership-marked objects under their generated private item paths. Ready originals are never candidates. Failed cleanup remains tracked and retryable; cleaned failed records remain as an audit tombstone. A retry creates a new independent session; failed-session fingerprints do not block reimport. Never apply a lifecycle rule to the whole originals bucket. A manually configured abort-incomplete-multipart rule is optional for untracked provider failures.

### Local checks

Use the pinned Yarn from the Admin directory. If this checkout has binaries in `node_modules/.bin` and an older global Yarn shim, enable them with `export PATH="$PWD/node_modules/.bin:$PATH"` and use `corepack yarn`. Keep any configured live app separate. These checks do not require a signed-in session.

```sh
corepack yarn node --import tsx --test tests/photography-*.test.ts
corepack yarn check
python3 -B supabase/tests/photography_library.py
```

The Python test requires local PostgreSQL tools on PATH. It starts a temporary Unix-socket-only cluster, creates stub roles, runs the original 004 security checks, upgrades a populated database and verifies 016, including concurrent writes. Never point the rehearsal at a connected database.

The offline browser suite uses the actual React components, mock HTTP responses, synthetic files and an in-memory storage service. Use a locally available Playwright installation with Chromium. Set `PHOTOGRAPHY_PLAYWRIGHT` to its absolute package folder if it is outside this project. For an installed Chrome, set `PHOTOGRAPHY_BROWSER_CHANNEL=chrome`. Run `corepack yarn node --import tsx scripts/photography-browser.mjs` for both phases or append `--trash` or `--review` for one. No Admin server or real secrets are needed.

For anonymous smoke testing, use a clean copy without environment files. Supply inert public configuration at both build and startup, for example `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54329` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_disposable_fixture_only`. Run `corepack yarn build`, then `HOSTNAME=127.0.0.1 PORT=34176 node .next/standalone/server.js`. In a second terminal run `PHOTOGRAPHY_SMOKE_BASE_URL=http://127.0.0.1:34176 corepack yarn test:photography-smoke`. Stop the temporary server afterwards. This checks anonymous denials and private no-store headers. It cannot validate hosted authentication, CORS, R2 permissions or actual CDN cache expiry.

Current format limits: JPEG/PNG/WebP/AVIF/GIF images, MP4/WebM browser videos; no RAW/HEIC/TIFF conversion or MOV import UI. Browser images are bounded to 120 MiB/80 megapixels; unsupported decode or memory limits require a smaller supported input. Animated images become a still display derivative. Fingerprints hash full files up to 64 MiB; larger masters use size plus first/middle/last 1 MiB samples, a duplicate heuristic rather than integrity verification. Video dimensions/duration are read where the browser supports them; embedded video capture/camera/GPS metadata needs manual review. No map picker or durable cross-tab import queue is included. Keep the import tab open until completion. Large libraries paginate server-side; full-text/trigram indexing, background processing and CDN purge automation can be added when needed.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Cloudflare R2 presigned URLs and CORS](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [exifr](https://github.com/MikeKovarik/exifr).
