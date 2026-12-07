# Task 01 · Build Software Downloads for JoeMore Admin

Build the first working Software Downloads section in the existing Next.js Admin repo, `joemore/admin.joemore.com`. Give Joe a reviewable SQL file to run in the existing JoeMore Supabase database, then implement the Admin tool in the same task. Joe should be able to open Command Center, drop a customer ZIP, assign a version, download it back for inspection and mark a stable release ready for future customer delivery. He should be able to repeat this for a Blender project or desktop app without linking it to a scene.

### 1. Start from the existing implementation

Use a feature branch from the current Admin `prod` baseline. On Joe’s workstation the checkout is `/Users/joegilmore/Develop/JoeMore/admin.joemore.com`. Read its `AGENTS.md`, relevant installed Next.js docs and `supabase/schemas/README.md`. Inspect these references before deciding what code to add.

| Area | Existing implementation |
| --- | --- |
| Navigation and styling | `src/components/layout/admin-shell.tsx`, `src/app/globals.css`, Photography and CDN Media screens |
| Access checks | `src/lib/auth/access.ts`, `src/lib/media/http-policy.ts`, `src/lib/photography/http.ts` |
| Large uploads and private downloads | `src/lib/media/r2.ts`, `src/components/media/upload-queue.tsx`, `src/lib/photography/storage.ts`, `docs/photography-setup.md` |
| Studio catalogue | Sibling `joemore.com/lib/studio-tool/scenes.ts`. Its exported `SCENES` contains the public entries and their artwork. |
| Existing packages | Sibling `joemore.com/docs/scene-standards/evidence/task-09/release-matrix.md`. It records candidate ZIPs, exact versions, sizes, checksums and owner-review notes. |
| Future customer access | Sibling `joemore.com/pages/my-account/downloads.tsx` and `docs/public-auth.md`. The guarded page already exists as an empty state. |

Use the sibling checkouts as references. Deliver the SQL, Admin implementation and setup instructions together, with local verification. Joe will run the production SQL himself. Production rollout, charging customers and wiring the public account page are subsequent tasks. The Admin build must work without production credentials. When setup is incomplete, show the specific missing step and keep working on everything that can be verified locally.

### 2. Build the catalogue Joe will use

Add **Software Downloads** to the existing desktop and mobile navigation, with its own breadcrumb and protected `/software` area. Use the existing Admin typography, icons, spacing, focus states and responsive shell.

- **Library.** Give products room for recognisable cover artwork. Each row or compact card shows title, type, current stable version or “No stable release”, and a draft indicator where useful. Put search, a type filter and **New product** above the list. Use the actual Studio thumbnails for the eight scenes if available. A quiet file-type icon is enough for a product without artwork.
- **New product.** Ask for a title and type. Derive an editable slug. Offer 3D website, Blender project, Next.js template, desktop app and Other. Let Joe add a short description, cover and optional list price. A missing price means “Unset”. Store an entered price in integer minor units with its currency. Leave the initial currency, price and commercial terms for Joe to choose.
- **Product detail.** Open on **Releases**. Keep the title, artwork, current stable release and **Add release** visible. A **Details** tab holds catalogue copy and pricing. Keep optional Studio/demo links, compatibility, source reference and internal notes under a collapsed **⚙ Advanced** section. Use readable release history rows with version, channel, date, filename, size and a working test-download action.
- **Add release.** Make the ordinary case one drop zone, one version field and **Save draft**. Support a native file chooser and keyboard use. Include release notes and a visible **Pre-release / Stable** choice, defaulting to Pre-release for the first test. Show per-file progress, verification, errors and retry. Put **Add another file** and variant details under Advanced. One version may include a source ZIP, a standalone build, or separate Windows and macOS installers later.
- **Release controls.** A saved upload is a draft. Once ready, Joe can test-download it and explicitly publish it inside the catalogue. Publishing a pre-release keeps it available for internal testing. An explicit **Make current stable** action selects a published stable release. Allow switching back to an earlier published stable release. Withdrawing the current one must either select an eligible replacement atomically or clear the current version. Keep version history and past bytes intact.

### 3. Provide the SQL Joe can run

Create the next numbered, transaction-wrapped schema in `supabase/schemas/`. At briefing time the next filename is `005_software_downloads.sql`. Check the sequence first. Follow the repository’s apply-once convention and document exactly which file an existing installation should run. Include read-only preflight and post-install checks in the setup guide.

Use three core tables, adapting names if the repo has already introduced equivalent objects.

| Table | Responsibility |
| --- | --- |
| `software_products` | Stable UUID, unique slug, title, type, summary, cover reference, optional Studio scene ID and demo link, optional price and currency, archive state, current stable release reference, creator and timestamps. |
| `software_releases` | Product FK, unique canonical version per product, channel, draft/published/withdrawn state, release notes, optional compatibility/source reference, creator and timestamps. Accept versions such as `0.0.1`, `1.0.0-beta.1` and `1.0.0`. Joe can designate `0.0.1` as a test release. |
| `software_release_files` | Release FK, display filename, format, optional variant/platform/architecture, one primary download, byte size, private object identity, upload/verification state, full-file SHA-256 and the upload recovery fields the implementation uses. |

Use foreign keys, unique constraints, appropriate indexes and transactional state changes. Enforce product ownership of the current stable reference and release ownership of files. Publishing requires verified files and exactly one primary file. A version carrying a SemVer pre-release suffix belongs to the pre-release channel. A plain version such as `0.0.1` can also be marked pre-release. Prevent ambiguity from concurrent publish, rollback, draft edits or upload completion. Published files, versions and file membership are immutable. A replacement binary gets a new version. Archive a product without removing its release history. Accept older eligible releases as rollback targets without comparing version strings alphabetically.

Follow the existing session and server-only Supabase access pattern. Enforce active Admin access and the existing MFA policy on pages and every software endpoint. Check the origin on mutations before privileged operations. Apply RLS and explicit grants following the existing schemas. Software storage identities, upload sessions and writes belong behind the authorised Admin service. Preserve ordinary customers’ and anonymous callers’ lack of access to management data. Document product UUID → release UUID → file UUID as the future account integration contract. Entitlements and payment provider tables can be added alongside it when customer fulfilment is built.

### 4. Store customer files privately and handle real package sizes

Use a dedicated private R2 bucket, proposed name `joemore-com-software-downloads`. Supabase holds the catalogue and release records. Public artwork can use the existing CDN. Give software its own server-only bucket configuration and format policy. Validate that software uploads cannot target the public Media bucket or the Photography originals bucket. List precise bucket, scoped credential, CORS and environment steps for the actual Admin origin, including `https://admin-jg.joemore.com` if it is the deployed origin. Keep public bucket access and custom domains disabled on the software bucket.

Reuse the existing signed direct upload and multipart transport. Tiny Planet’s recorded candidate is 890,956,400 bytes. Preserve browser-to-R2 transfer, bounded memory, progress, part retries, cancellation and recovery after an interrupted completion. Use server-generated immutable keys tied to file UUIDs. Confirm object ownership and size from R2, and verify the full-file SHA-256 using a bounded-memory approach. Support retrying verification independently of the upload. An ETag or a sampled fingerprint does not establish a full-file SHA-256. Clean up abandoned multipart sessions and owned draft objects using the existing patterns.

Ship ZIP upload and download end to end. Represent file format independently of product type, so a future Electron installer can be added by extending an allowlist and verifier. Keep direct executable uploads disabled in this first ZIP release. Use an Admin-authorised, short-lived signed attachment download with the intended customer filename and private cache policy. Store object keys and metadata only. Generate signed URLs on demand. Preserve the bytes Joe uploads, including original licenses and folder paths.

### 5. Seed the eight Studio products and establish the ZIP convention

Supply a separately runnable, repeat-safe draft seed SQL file outside the numbered schema history. Identify seeded items by their stable scene IDs so changing a product slug or title survives a rerun. Use the public catalogue’s existing titles, slugs, summaries and covers. Link each product to its Studio editor and Viewer demo. Seed only catalogue metadata. Joe will choose the customer package, version and price. The live Studio list confirmed on 7 December 2026 is below.

| Product | Scene ID |
| --- | --- |
| Gallery of You | `gallery-of-you` |
| Rocket Launch | `rocket-launch` |
| Command Center | `command-center` |
| Monitor Pile | `monitor-pile` |
| Tiny Planet | `tiny-planet` |
| Neon Arcade | `neon-arcade` |
| Scary Corridor | `scary-corridor` |
| Pink Memory Lane | `pink-memory-lane` |

Studio editor links use `https://www.joemore.com/studio-tool?scene=<scene-id>`. Viewer demos use `https://3d-scenes.joemore.com/<scene-id>/`. Kitchen Sink is the unlisted reference scene. Studio personalisation ZIPs only describe a user’s edits. The native customer packages are the relevant starting material for sale.

Document the following convention for newly prepared customer bundles. Put a small reusable example `start-here.html` alongside the setup guide. It should open offline, identify the product and version, show what is included, explain the first successful action and point to the correct local documentation. Make its sample paths easy to customise.

| ZIP path | What Joe puts there |
| --- | --- |
| `start-here.html` | The entry point at the root of a newly prepared bundle. |
| `blender-files/` | The main editable `.blend` and any linked textures, scripts or other dependencies. Preserve relative paths. |
| `website-nextjs/` | When included, runnable website source, lockfile, setup example and instructions for dev/build/start. |
| `docs/` | Setup, personalisation, compatibility and relevant licence/attribution notices. Put ready-to-use AI prompts in `docs/ai-prompts/` when supplied. |
| `tools/` | Optional helpers such as an offline HTML photo organiser for the birthday video. |

Use only the folders a product needs. A birthday template can include the editable Blender project, replacement-photo instructions and an organiser with sample images. A 3DNames style can include a single editable Blender scene and its dependencies. A Next.js template can include just the site and prompts. Existing ZIP formats remain valid uploads. Packaging is an authoring step. The uploader must preserve each ZIP byte for byte.

For the first rehearsal, the release matrix identifies `command-center-v0.0.2-product.zip` (175,928,131 bytes). It already has Blender source, Next.js source, a built site and notices in its own layout. Its sample assets and redistribution terms are recorded for owner review. Use it only for an explicitly local/private rehearsal if available. Preserve the existing candidate version when importing that exact file. For a new `0.0.1` test or commercial `1.0.0`, prepare and label the corresponding customer bundle deliberately.

### 6. Demonstrate completion

Run the repo’s lint, typecheck, tests and production build. Add focused coverage for the new access checks, schema constraints and release transitions. Use a disposable database/storage fixture where needed. Keep the browser smoke short.

1. Apply the new SQL on a disposable instance, apply the seed twice, confirm eight products, zero invented releases, and preservation of an edited title.
2. On Command Center, upload a small valid ZIP as `0.0.1` pre-release. Test-download it under its intended filename and compare the full-file SHA-256. Verify the current stable version is still empty.
3. Publish a verified `1.0.0` stable release, make it current, then exercise withdrawal or rollback. Verify a duplicate version, unverified file or cross-product reference cannot become current. Verify published bytes cannot be replaced.
4. Create a Blender birthday template without a scene ID. Exercise a second file on one release. Verify a multipart transfer, one failed part/retry and a repeated completion. Use a disposable payload just above the threshold rather than uploading the full Tiny Planet package.
5. Check denied access for an ordinary account and verify a private file has no public CDN delivery path. Check the library and release editor at desktop and mobile widths.

Finish with the exact SQL filenames and order, private bucket setup, the route to open, and a short first-upload walkthrough. Report checks actually run, including whether R2 or Supabase was simulated, and identify any live checks Joe will perform after setup.
