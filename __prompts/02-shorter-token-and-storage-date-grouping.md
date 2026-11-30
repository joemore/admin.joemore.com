Implement 16-character creation links and UTC `YYYYMMDD` Storage folders across these three regular checkouts:

- Studio: `/Users/joegilmore/Develop/JoeMore/joemore.com`
- Viewer: `/Users/joegilmore/Develop/JoeMore/3d-scenes-demo-tool`
- Admin: `/Users/joegilmore/Develop/JoeMore/admin.joemore.com`

Read each repo’s `AGENTS.md`, inspect the current branches and uncommitted edits, and preserve my work. Use the regular checkouts for development and testing. Run Studio on `localhost:3000`, Viewer on `localhost:3001`, and Admin on an available port. Existing production creations are disposable test data. A clean cutover is acceptable.

### 1. Make `/?c=<code>` the canonical share link

Studio’s **Create 48-hour link**, **Copy link**, and **Open link** must all use the URL returned by Viewer. In production it should look exactly like `https://3d-scenes.joemore.com/?c=k7m2q9vx4p8d3n6r`. Locally it should use `http://localhost:3001/?c=…`.

- Generate exactly 16 uniformly random characters from `[a-z0-9]` with a cryptographically secure generator. Preserve hash-only storage of public codes. Enforce uniqueness in the database and handle a collision without overwriting or granting access to another creation. Preserve idempotency when Studio retries the same submission after a lost response.
- Resolve the scene ID and exact template revision from the stored creation. Keep revision pinning across every supported scene, including the case where the current default revision changes after publication. An internal redirect is fine. Every link copied or returned for sharing must use the short form.
- Preserve Viewer’s ordinary homepage when `c` is absent and the existing default-scene experience when no content was personalized. Handle malformed, unknown, and expired codes. Keep creation and media responses private and uncached. Keep codes out of application logs and third-party referrers.
- Update the scene adapters, release routing, Studio response validation, and Admin **Open preview** wherever they assume a 64-character token or require `scene-release` in the copied URL. Distinguish the public code from SHA-256 digests and signing secrets, which retain their existing lengths.
- Admin must continue issuing its own short-lived preview credential through the existing authorization check. Use the same `/?c=` entry point. Preserve the Admin credential’s shorter lifetime, prevent ambiguity between Admin and visitor codes, and enforce the creation’s current expiry for both scene and media access. Keep the 48-hour default and Admin’s existing expiry-editing behavior.

### 2. Give every Storage object a stable UTC date prefix

Keep the existing private `s2v__creation_media` bucket. Store delivery files at `YYYYMMDD/<creation-uuid>/<delivery-filename>`, for example `20261130/<uuid>/photo-01.webp`.

- Derive `YYYYMMDD` from the database’s UTC timestamp for the **first reservation**. Keep it fixed through retries, publication, expiry edits, and cleanup.
- Have the database assign the exact object keys and return them through the reservation flow. Viewer should use those keys for upload and retry verification. Publication checks, media reads, and cleanup should use the same persisted inventory. Avoid independently calculating dates or paths in JavaScript.
- Preserve capacity accounting, concurrent reservations, private Storage access, and text-only creations with zero files. Keep the public code out of Storage paths. Cleanup must check the individual creation’s expiry because Admin can extend a creation beyond the age suggested by its folder.
- Add the next incremental `s2v__` migration in the canonical SQL directory in Admin. Review migrations 05 and 06 first so the upgrade preserves both the capacity RPC and the dashboard. Update fresh-install instructions and verification checks. If the migration requires an empty creation inventory, make it **abort with a clear message** when that condition isn’t met. The migration itself must never erase data.

### 3. Prove the change locally

My existing Viewer `.env.local` may point to **live self-hosted Supabase**. Verify the target without printing secrets. Use an isolated disposable Supabase database and Storage bucket for migration, cleanup, collision, and concurrency tests. Supply test settings to the local processes without overwriting my real env files.

Test through the actual Studio, Viewer, and Admin interfaces as well as the RPCs:

- Create a Gallery with a sample image and caption in Studio. Copy the short link and open it in a fresh browser session. Verify the personalized image and caption **in the 3D scene**. Exercise a text-only scene and a video-bearing creation too. Check short-link routing and revision resolution for every supported scene.
- Open the Gallery through Admin. Extend its expiry, verify the original visitor link still works, expire it early, and verify both entry points and their media stop serving it. Separately verify that an Admin credential can expire while the visitor link remains valid.
- Exercise a forced code collision, a lost-response retry, and a retry across UTC midnight. Verify a single logical creation keeps its code and exact Storage keys. Verify cleanup removes its files and leaves an extended creation in the same date folder intact.
- Inspect the actual Storage inventory to verify the exact dated paths. Run the relevant repository checks and builds. Report which checks passed against real local services, which used fixtures, and anything still unverified.

### 4. Stop and deliver the production runbook

After local testing, give me the changed files and branches, an example local share URL, the test results, and a numbered production runbook with exact commands or Studio steps. Determine the rollout order from the actual implementation and deployment workflows.

The runbook must cover:

1. **Preflight and pause.** Identify the intended Supabase instance and bucket without exposing secrets. Show read-only counts of creations by state, file inventory rows, Admin preview grants, and actual Storage objects. Explain how to pause new creation writes and let in-flight uploads finish before clearing anything.
2. **Clear test data.** Give me a separate, explicitly destructive procedure limited to the `s2v__` creation data and `s2v__creation_media` objects. List and remove objects through the Storage API, including pagination and any orphaned objects. Verify the bucket is empty before clearing dependent database records. Retain the bucket, policies, RPCs, Admin users, and unrelated services.
3. **Migrate and deploy.** Identify the exact SQL file, role, repository branches, and deployment order. Keep publishing paused until the deployed components agree on the new contract. Identify the rollback point and what happens to any links created after cutover.
4. **Verify and reopen.** Give me a short production smoke test covering Studio creation, opening the copied link as a second visitor, Admin preview, and confirming the UTC Storage path. Include how to verify the old test data is gone and when to reopen publishing.

I am authorizing implementation and isolated local testing. Leave production deletion, live SQL, pushes to `prod`, and deployment for me to review after the local results.
