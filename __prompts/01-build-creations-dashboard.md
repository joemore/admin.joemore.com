Build a production-ready Creations dashboard in `/Users/joegilmore/Develop/JoeMore/admin.joemore.com`. Use the regular repository checkout. Inspect `/Users/joegilmore/Develop/JoeMore/3d-scenes-demo-tool` for Viewer’s deployed link format and lifecycle behavior. Follow each repository’s `AGENTS.md`. Implement and test locally, then stop for review before running live SQL, pushing, or deploying.

### Creations dashboard

Add a Creations entry to the existing Admin navigation and use the existing dashboard shell and sign-in flow. Match the app’s typography and controls. Give priority to a compact, readable list that works on desktop and mobile.

- Default to newest first. Use creation time (`staged_at`) and a stable ID tie-breaker. Include every tracked creation, including staging and cleanup-pending records, with a clear status. Someone looking for the scene they just published should find it at the top.
- Show the scene name, creation time, absolute expiry date and time with timezone, and time remaining. Use hours and minutes for longer intervals and seconds near expiry. Label unpublished records “Awaiting publication” and elapsed deadlines “Expired.”
- Include summary counts for active creations and reserved delivery bytes against the installed capacity limits. Label byte counts as delivery storage. A single uploaded image can generate multiple delivery files.
- Fetch a bounded page of metadata in one server request, with pagination. Keep manifests, media binaries, and preview credentials out of the list response. Use one shared client timer for visible countdowns. Page reloads or per-row network requests every second would make the dashboard unnecessarily expensive.
- Provide **Open preview** in a new tab for published, unexpired rows. Add **Edit expiry** as the sole creation-management action. Include loading, empty, and error states.

### Opening a preview

Viewer stores the public share token as a one-way hash. Existing links must keep working, and Admin must be able to open creations published before this feature ships.

Implement an authorized way to open the same revision-pinned Viewer scene and its private media. One workable approach is a short-lived, cryptographically random alternate token minted on demand after an Admin authorization check. Store only its digest, bind it to one creation, and enforce both its own deadline and the creation’s current deadline on scene and asset requests. Reuse Viewer’s existing resolution and delivery paths. Keep opening a preview independent of publishing, extending expiry, or rotating the visitor’s original link. Ensure repeated opens have bounded storage and that cleanup removes any associated tokens. Keep tokens out of dashboard list responses and logs.

### Editing expiry

Keep publication’s default at 48 hours. Add an incremental `s2v__` SQL migration to support a custom deadline for an already-published creation. Inspect the current capacity-RPC upgrade before writing the migration. The Admin repo’s SQL folder may lag the installed version.

The form should show the current deadline, let the operator choose a new date and time in their displayed timezone, and offer **Expire now**. Show the exact resulting deadline before saving. Persist a timezone-aware timestamp and update the row and countdown from the server response.

Enforce authorization on the server and in the database access path. Follow Admin’s existing role conventions for reads. Restrict expiry changes to active `admin` and `super_admin` members. Check that the row is still published and unexpired, and reject a stale edit if another operator changed the deadline. Coordinate with cleanup so a claimed or deleted creation cannot be revived. An extension made while the creation is live must preserve its original link. Early expiry must prevent subsequent scene and media requests, including through an Admin preview.

### History, later

Add a small **History** placeholder explaining that historical reporting will appear here. Defer the history table and tracking. Future metrics include original images added, original uploaded bytes, delivery bytes, and unique views. These are distinct measurements. Keep unavailable values out of the UI. Admin preview opens should be distinguishable from visitor views when tracking is introduced.

### Verification and handoff

Test newest-first ordering and pagination, authorization including direct requests, timezone conversion, countdown rollover, and opening a pre-existing creation in a fresh browser tab. Verify that its personalized media loads. Test extending past 48 hours, expiring early, simultaneous edits, and the cleanup race against a disposable database. Confirm that both the original visitor link and Admin preview honor the edited deadline.

Deliver the working dashboard, the incremental SQL file, the order for applying and deploying the changes, and a short account of what you tested. Identify any new configuration explicitly and reuse existing server-side configuration where possible. Leave production data and deployment to the review step.
