# Local review of short creation links

Verified November 30, 2026, using the three regular checkouts. The review services are [Studio](http://localhost:3000/studio-tool), [Viewer](http://localhost:3001/) and [Admin Creations](http://localhost:3002/dashboard/creations). Viewer and Admin share a disposable loopback Supabase installation. The example Gallery URL and the local Admin sign-in file are in the delivery message.

## Branches

| Checkout | Local branch | Base commit | Change |
| --- | --- | --- | --- |
| `joemore.com` | `local/s2v-release` | `cc42b90` | Studio accepts, copies and opens the exact short URL returned for the publication. |
| `3d-scenes-demo-tool` | `prod` | `6c7264d` | The Viewer resolves the stored edition, uses the reserved object inventory, and serves private scene and media responses. |
| `admin.joemore.com` | `prod` | `6ab634c` | Migration 07 supplies the shared code registry and UTC paths. Admin opens a separate, short-lived credential. |

The changes are uncommitted. Production deletion, SQL, pushes, and deployment are pending operator review. The [numbered production runbook](creations-cutover.md) includes preflight, pause, Storage cleanup, application rollout, smoke test, and rollback.

## Acceptance results

| Environment | Passed |
| --- | --- |
| Chrome, actual local Studio and Viewer | All nine scenes published and reopened in fresh browser contexts at their stored revisions. The Gallery rendered the personalized image and caption in 3D. Caption-only sharing worked. Kitchen Sink loaded its poster and decoded video. Copy, Open and default/reset flows passed. The suite ran 19 scenarios against the actual services and 20 against the Studio response fixture. |
| Chrome, interrupted Studio publication | After the Gallery published, the test withheld its success response. Retrying returned the same short link and expiry. The database and private Storage retained one creation with the same three WebP keys. |
| Signed-in Chrome, actual Admin and Viewer | Open preview issued a different code and opened the personalized Gallery. Extending the creation to 96 hours preserved visitor access. Early expiry stopped the visitor and Admin at the entry URL, descriptor and media, including HEAD. In a separate case a shortened Admin grant expired while the visitor and another Admin grant still worked. |
| Disposable Supabase, PostgREST and Storage | Real uploads, concurrent retries, a forced digest collision, receiver replacement, and interrupted deletion passed. The actual object keys matched the database inventory. Cleanup removed the expired creation and preserved the extended neighbor under the same date folder. Text-only publication reserved no files. All nine rows of the final SQL verifier returned PASS. |
| Disposable PostgreSQL 16 | Both migration suites passed. They exercised the 100-slot and 1 GiB limits, concurrent reservations, visitor/Admin code collisions, exhausted candidates, revoked grants, retired ticket replays, and expiry-edit races. Migration 07 refused nonempty installations, including orphaned Storage. The empty-install rollback restored 06 routines and grants, preserved Admin membership and unrelated data, and allowed a second upgrade. |
| Controlled fixtures | Changed-default fixtures verified revision pinning for all nine scenes. A database clock fixture put the first reservation and retry on opposite sides of UTC midnight. Its code and original object keys stayed fixed. The Admin TTL and cleanup tests also shortened deadlines or leases to exercise expiry immediately. |
| Cutover rehearsal | The scoped Storage helper enumerated and then removed 104 disposable objects, including nested orphans and a folder spanning two listing pages. A second API listing and a SQL count confirmed zero. |
| Repository and image checks | Admin lint, typecheck, 107 tests and its production build passed. Studio lint, typecheck, 144 tests and its production build passed. Ten Studio regressions cover obtaining a fresh ticket after explicit rejection and reusing the original ticket after a transient failure. Viewer checks passed, including 30 receiver API tests, 89 release tests, its normal build and the nine-scene CDN build. The linux/amd64 production image passed the fast Nginx suite with and without sharing configured. An offline receiver returned a private 502 without logging the test code. |

The optional full-browser **container** CI job was not run. Interactive browser coverage used the running local applications. Production ingress, external analytics and production container replacement remain operator smoke checks. Studio lint reported six existing warnings.

## Changed files

Paths are relative to each checkout. This inventory covers the short-link task and excludes pre-existing work.

<details>
<summary>Studio (5 files)</summary>

```text
docs/scene-standards/sharing.md
lib/studio-tool/README.md
lib/studio-tool/__tests__/post.test.ts
lib/studio-tool/post.ts
scripts/test-studio-sharing.mjs
```

</details>

<details>
<summary>Viewer (58 files)</summary>

```text
apps/command-center/04-nextjs-website/preview-content.test.ts
apps/command-center/04-nextjs-website/preview-content.ts
apps/command-center/04-nextjs-website/share-release.ts
apps/gallery-of-you/share-release.mjs
apps/gallery-of-you/src/content/image-url.ts
apps/gallery-of-you/tests/asset-mode.test.ts
apps/gallery-of-you/tests/captions.test.ts
apps/gallery-of-you/tests/preview.test.ts
apps/gallery-of-you/tools/check-preview.mjs
apps/kitchen-sink/04-nextjs-website/share-release.ts
apps/kitchen-sink/04-nextjs-website/src/scene/preview.ts
apps/kitchen-sink/VIEWER-OVERLAYS.json
apps/monitor-pile/VIEWER-OVERLAYS.json
apps/monitor-pile/engine/src/studio-resources.ts
apps/monitor-pile/share-release.ts
apps/monitor-pile/src/preview-content.test.ts
apps/monitor-pile/src/preview-content.ts
apps/neon-arcade/04-nextjs-website/share-release.ts
apps/neon-arcade/04-nextjs-website/src/content/preview-content.test.ts
apps/neon-arcade/04-nextjs-website/src/content/preview-content.ts
apps/pink-memory-lane/04-nextjs-website/share-release.ts
apps/pink-memory-lane/04-nextjs-website/src/content/preview-content.test.ts
apps/pink-memory-lane/04-nextjs-website/src/content/preview-content.ts
apps/preview-api/README.md
apps/preview-api/src/app.mjs
apps/preview-api/src/store.mjs
apps/preview-api/src/tickets.mjs
apps/preview-api/test/http.test.mjs
apps/preview-api/test/lifecycle.test.mjs
apps/preview-api/test/supabase-rpc.test.mjs
apps/rocket-launch/04-nextjs-website/share-release.ts
apps/rocket-launch/04-nextjs-website/src/content/preview-content.test.ts
apps/rocket-launch/04-nextjs-website/src/content/preview-content.ts
apps/scary-corridor/04-nextjs-website/share-release.ts
apps/scary-corridor/04-nextjs-website/src/content/preview-content.test.ts
apps/scary-corridor/04-nextjs-website/src/content/preview-content.ts
apps/tiny-planet/04-nextjs-website/share-release.ts
apps/tiny-planet/04-nextjs-website/src/content/preview-content.test.ts
apps/tiny-planet/04-nextjs-website/src/content/preview-content.ts
deploy/nginx.conf
deploy/private-headers.conf
scripts/dev.mjs
scripts/preview.mjs
scripts/releases/check-command-modes.mjs
scripts/releases/check-gallery-modes.mjs
scripts/releases/check-monitor-modes.mjs
scripts/share-releases.mjs
tests/creation-adapters.mjs
tests/helpers/browser-origin.mjs
tests/helpers/container-sharing.mjs
tests/neon.mjs
tests/pink.mjs
tests/previews.mjs
tests/rocket.mjs
tests/scary.mjs
tests/sharing-storage.mjs
tests/smoke.mjs
tests/tiny-planet.mjs
```

</details>

<details>
<summary>Admin (12 files)</summary>

```text
docs/creations-cutover.md
docs/creations-dashboard.md
docs/creations-short-links-review.md
scripts/creations-bucket-cutover.mjs
src/lib/creations/policy.ts
supabase/schemas/studio-to-viewer-3d-scenes/07_short_links_dated_storage.sql
supabase/schemas/studio-to-viewer-3d-scenes/07_verify.sql
supabase/schemas/studio-to-viewer-3d-scenes/SETUP.md
supabase/schemas/studio-to-viewer-3d-scenes/rollback/07_to_06.sql
supabase/tests/creations_dashboard.py
supabase/tests/short_links_dated_storage.py
tests/creations-policy.test.ts
```

</details>
