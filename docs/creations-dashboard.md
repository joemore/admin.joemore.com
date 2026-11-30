# Creations dashboard

Open **Creations** in the Admin sidebar or go to `/dashboard/creations`. The first page contains the 25 newest creation reservations. Each page uses one metadata RPC, ordered by `staged_at` and then `id`, both descending. A shared browser clock updates visible countdowns. Refresh retrieves the latest page and capacity totals.

**Active creations** counts published scenes with time remaining. Every tracked row reserves a creation slot until cleanup finishes, including staging, expired, and cleanup-pending rows. **Delivery storage** counts reserved file variants in bytes. The installed capacity upgrade allows 100 slots and 1 GiB.

## Apply after review

The Admin release opens a schema 06 preview at its revision-pinned scene path and a schema 07 preview at `/?c=<code>`. Match the installed Viewer to its existing schema. The [short-link cutover](creations-cutover.md) is a separate release. For a new stack, follow the [fresh-install order](../supabase/schemas/studio-to-viewer-3d-scenes/SETUP.md) through the final verifier.

Admin calls the three protected RPCs with its scoped `ADMIN_DATABASE_JWT` and the user UUID, session ID and Access subject derived by the server. For existing databases follow the [Task 02 migration order](../__security_audit/task-02-remediation/03-DATABASE-MIGRATIONS.md) and verify the installed creation contract before deploying. The optional server environment variable `PREVIEW_PUBLIC_BASE_URL` sets the Viewer origin and defaults to `https://3d-scenes.joemore.com`. For isolated testing, point it at the loopback Viewer that uses the same disposable Supabase project as Admin.

## Access and expiry

Active editors, admins, and super admins can list creations and open previews. Active admins and super admins can edit a live publication’s deadline. Every edit compares the original full-precision deadline while holding the creation row lock shared with cleanup. Choosing **Expire now** shows the exact time for confirmation. If another operator edits the deadline first, refresh the list to see their change.

Opening a preview mints a random, creation-specific bearer token. The database stores its SHA-256 digest and retains up to eight previews per creation. Issuing a ninth evicts the oldest. Each preview lasts up to 15 minutes and ends earlier if the creation expires. Viewer uses the same pinned revision and private inventory as the visitor link. The resolver marks the request as `admin_preview` or `visitor` for future reporting. Cleanup cascades to the preview digests.

## Local verification

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` in Admin. Run `python3 supabase/tests/creations_dashboard.py` with local PostgreSQL binaries available. The latter creates and removes its own database cluster. It covers historical creations, the 48-hour default, bounded pagination with tied timestamps, direct permissions, preview retention and expiry, competing edits, and cleanup races.

The browser acceptance check used a disposable Supabase Auth, PostgREST, and Storage stack with a Gallery published before migration 06. From a signed-in Admin session, **Open preview** opened the pinned revision in a fresh Chrome tab and loaded the personalized caption and private WebP. A São Paulo deadline extended the original link to 96 hours. Early expiry then blocked both links and their media. Separate desktop and mobile checks covered loading, retries, empty pages, countdown rollover, and stale-edit recovery.
