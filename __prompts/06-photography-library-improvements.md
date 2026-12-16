# Task 06 · Photography library improvements

Implement and test the following locally in the **admin.joemore.com** repository. Start with the two required changes, date sorting and safe single-item deletion with manual R2 cleanup. Keep sections 3 and 4 as a separate second phase so the core changes can be reviewed independently. Complete both phases unless the operator asks for the core changes only. Finish with a working local change set, tests and rollout instructions.

The target is [Photography on localhost](http://localhost:3001/photography). Treat all connected Supabase and R2 resources as live, even when the URL says localhost. Use disposable fixtures and mock storage for destructive tests. Do not modify any real records, publish or delete any real objects, change the NAS, run remote SQL, edit credentials, deploy, push, or send notifications. Leave the public website alone.

## Start here

Read the checkout's `AGENTS.md`, the relevant installed Next.js guides under `node_modules/next/dist/docs/`, `docs/photography-setup.md` and `supabase/schemas/README.md`. Check the working tree and preserve all existing work, including changed or deleted prompts. Use the current Yarn setup and existing UI components. Check the following observations against the checkout before editing.

| Area | Starting points |
| --- | --- |
| Library, editor and albums | `src/components/photography/{library,editor,albums,importer}.tsx` and `photography.css` |
| API and authorisation | `src/app/api/photography/`, `src/lib/photography/http.ts`, `src/lib/auth/policy.ts`, `src/lib/media/http-policy.ts` |
| Import, publication and persistence | `src/lib/photography/{browser,service,storage,store,validation,types}.ts`, `src/lib/media/r2.ts` |
| Database | `supabase/schemas/004_photography.sql`, `src/lib/supabase/database.types.ts` |

The 16 December review covered 231 files, including four pairs of alternative exports, 57 without a capture timestamp, 21 without coordinates and seven without alt text. These are examples for testing. Calculate every count from current records. Never choose between similar files automatically.

## 1 · Make date sorting explicit

In both grid and list views, offer **Date taken · Newest first** (default), **Date taken · Oldest first**, both date-added directions and Title A–Z. Remember the choice across reloads, validate stored preferences and keep the current filters when sorting. Reset to page one and clear stale selections and bulk inputs.

- Reuse the existing API. `date_taken` is an alias for `taken` and the API already accepts `taken_oldest`. The SQL function `photography_list` already orders the entire filtered result before pagination.
- Preserve `coalesce(capture_local, date_taken at time zone 'UTC')`, unknown dates last in either direction and `id` as the stable tie-breaker. Keep the year filter and visible date consistent. Leave album order and display order alone.
- A camera wall-clock time is useful even without a timezone. At review time all 174 populated timestamps were in `capture_local`. Never convert these via the browser timezone, substitute upload dates, infer midnight or promote estimates from JSON into exact capture times.

## 2 · Delete one photograph or video safely

### What the administrator sees

Keep **Unpublish** as the way to take an item off the CDN while leaving it in the library. Add **Delete…** to the single-item editor and the item's actions menu. No bulk deletion. Use an accessible confirmation showing the thumbnail, filename, title, dimensions, publication state and affected albums or covers. Warn when public links may break. Protect unsaved edits and focus Cancel initially.

1. **Move to Trash** removes the item from normal results, album displays and cover choices, disables publication and downloads, and attempts to remove its public CDN copies. Retain the private files and metadata. Show an accurate result, including a visible warning if an old public URL could still work.
2. Provide **Trash** with **Restore as draft**, cleanup status and **Delete permanently…**. Restore only after public cleanup is resolved. Keep tags and recover album memberships without overwriting newer album changes. Never republish on restore.
3. Permanent deletion requires a new confirmation, naming the private R2 original, generated files and metadata that will be lost. Require the original filename to be entered. Explain that files on the NAS are unaffected. No automatic purge or empty-all action. Once permanent file removal starts, disable restore and support resuming cleanup.

After each action refresh affected results, counts, album views and selection. If the last result on a page disappears, return to the last valid page. Never silently discard another item's draft.

### Server and storage behaviour

- Use the existing per-item route and service patterns. Add `DELETE /api/photography/[id]` for moving to Trash and explicit restore, purge and retry operations. Recheck session, MFA, active membership, same-origin JSON mutations and UUIDs. Restrict destructive operations and cleanup details to `admin` and `super_admin`. The general access helper also accepts editors. Require explicit confirmation and the unmodified `expected_updated_at` for mutations. Reject stale or busy requests before any storage work.
- Persist the state and exact outstanding keys before the first storage call. A trashed timestamp and a retryable deletion state on the existing row are sufficient if they cover recovery. Claim transitions atomically and guard completion with the returned database version. Block conflicting edits, album reassignment, publication and duplicate imports. Keep abandoned-upload cleanup separate. Prevent late publishing copies and still-valid signed upload permissions from recreating deleted objects. Show when a retry is safe.
- Resolve bucket and key exclusively from trusted server configuration and the claimed record. Reuse the service's key validation and R2 ownership check (`asset-id` must equal the item UUID). Validate role, exact item prefix and ownership before removal. Never accept a client-supplied path, delete a prefix, or remove shared Media Library objects. An absent object is already clean. A permission error, timeout or ownership mismatch is never evidence of absence.
- For Trash, process each non-null `public_key`, `public_thumbnail_key` and `public_poster_key` under `u/photography/<item-id>/`. Keep their actual versioned filenames until each is resolved. Permanent deletion must finish public cleanup first, then remove private staging derivatives and the optional poster, then the private original last. Preserve a retryable record on partial failure. Only then conditionally delete the row. Respect the existing membership cascades and cover nulling. Keep albums, tags and linked media intact.

### Manual R2 cleanup

Put a persistent **R2 cleanup (N)** button in Photography. If cleanup is incomplete, open or link directly to the outstanding files. Count files, group by item and clearly distinguish public CDN copies from private storage. A failed public delete must leave the item out of the regular library even if the file is still reachable.

- Show the filename, file role, actual bucket, full raw object key, safe reason and timestamp. Provide **Copy bucket**, **Copy key**, **Retry** and **I deleted this in R2** on each row. For example, a public thumbnail key has the form `u/photography/<item-id>/<version>-thumb.webp`. Display the exact stored value in the app. Show a public URL separately when useful for a manual cache purge. Never imply that deleting the R2 object purged every cache.
- Persist outstanding public file entries in versioned `localStorage` scoped by environment and signed-in administrator. Deduplicate by bucket and exact key. Reconcile on load, retries and changes in other tabs. Store only what is needed. Keep credentials, signed links, private object paths, GPS, raw errors and photo data out of browser storage. For private cleanup after explicit purge, store only a task reference and retrieve the exact location through the authorised cleanup view. Keep ordinary list and editor responses free of private storage keys.
- The manual action clears only the chosen entry after confirmation. It never calls R2 DELETE. Recheck server-side by item and role. If the object still exists, explain why it remains pending. If verification is unavailable, record the manual acknowledgement separately from verified success and allow clearing that local reminder. Keep unresolved storage visible in the server recovery view without repeatedly recreating acknowledged reminders.
- When automatic deletion fails, return a structured pending result the client can use, for example HTTP 202 with outstanding tasks. The existing `mediaRequest` helper discards extra fields on non-success responses. Reconcile with the server even when the response was lost.
- If read access is denied, show a validated recorded location for inspection and explain how to confirm the object's identity. For unsafe keys or an ownership mismatch block removal and flag the conflict for investigation. Never advise deleting a mismatched object. Handle disabled, full or corrupt local storage, a lost response and an interrupted browser session. A server-side pending record must still be recoverable.

## 3 · Speed up the metadata review

Keep these controls compact, consistent with Photography and usable by keyboard on desktop and touch on mobile.

**Find a photo.** Extend the existing search to `original_filename`, including partial numbers such as `0287`. Show the filename in the editor and list. Add a **Needs attention** filter with Missing capture time, Missing GPS, Missing alt text, Missing description, Missing camera model and Missing lens. Combine it with existing filters on the server before counting and paging. Add small issue badges that open the appropriate editor tab.

**Save & next.** Keep the current editor tab, filters and order. Move to the next matching ID only after a successful save, across page boundaries. When an item drops out of a filtered list, avoid skipping its successor. End with a clear completion message. On failure or conflict keep the draft and stay on the photo. Patch only changed fields. Preserve other drafts, memberships, additional camera settings and existing keyboard shortcuts.

**Fill blanks only.** Make this the default bulk edit mode for place, region, country, camera make, model and lens. Retain additive tags and albums. Keep the existing explicit featured and visibility controls separate with an unchanged default. Require deliberate opt-in for overwriting populated fields. Show selected filenames and a preview of changes, skips and overwrites before applying. Label selection as current-page only. Reset stale inputs when selection changes.

Validate selected IDs, allowlisted fields, readiness and per-item versions inside the database transaction. Recheck blanks there. Reject stale batches with a useful conflict message. Preserve the current 100-item API cap. Never copy a blanket camera-settings object, publish, acknowledge GPS review or change download permissions through bulk editing.

**Respect uncertainty.** Missing capture time means both timestamp fields are absent. Surface available date-only, estimated date, timezone and location source notes from `camera_settings` beside the fields as read-only clues. Look for keys such as `CaptureDate`, `EstimatedCaptureDateRange`, `CaptureTimeSource`, `CameraTimeZoneCity` and `LocationSource` when present. Missing GPS means the coordinate pair is absent. Zero is valid and hidden pins still count. Accept pasting a validated latitude/longitude pair in the single editor without changing visibility. Trim whitespace for blank text checks. Keep optional equipment gaps separate from publication warnings.

## 4 · Keep thumbnails quick and accurate

The import pipeline already creates orientation-correct WebP files in the browser. The long-edge limits are 480 px for thumbnails and 2,560 px for preview images, without cropping or enlargement. The grid's 3:2 crop is CSS. Add a **Fit / Fill** toggle using `object-fit` for the grid, preserving Fill by default. No regeneration, new image sizes or reuploads.

Only request the larger image for the active preview. Generating a signed URL is separate from downloading an image. Keep small views on lazy-loaded thumbnails. Use the prepared thumbnail for small import rows, retain the larger preview for the selected item and revoke temporary object URLs. The admin uses private signed URLs valid for ten minutes. Refresh a failed thumbnail once via the authenticated API, then show a retry control. Avoid retry loops or discarding unsaved metadata. Preserve private no-store delivery, explicit publication, metadata stripping and current CDN caching policy.

## 5 · Prove it locally

Append the next unused numbered SQL file under `supabase/schemas/` (016 at review time). Leave earlier files unchanged. Update database types, setup notes, service-only grants, RLS coverage and schema verification. Provide rollout order and recovery instructions. Explain that rolling back code cannot restore purged files. Never run the migration on the connected database.

- Test both date directions across more than 36 fixtures with tied dates, nulls, wall-clock dates and offset-aware instants. Check filename search, issue counts, valid zero coordinates, hidden locations, edited rows leaving the current page and concurrent bulk edits.
- Cover draft, published and video deletion, cancellation, restore, album covers, 404, 403, mismatched ownership, partial deletion, stale edits, interrupted retries, signed upload expiry and a late publish. Deny unauthorised roles and cross-origin mutations. Add new routes to the anonymous smoke test.
- Demonstrate a simulated public delete failure with two remaining keys. Reload the page, manually clear one, verify the other survives another reload, then complete cleanup. Test unavailable local storage, a different account and expired thumbnails. Verify ordinary library views never fetch originals.
- Run the relevant Photography tests and `yarn check`. With a local server running, run `PHOTOGRAPHY_SMOKE_BASE_URL=http://localhost:3001 yarn test:photography-smoke` or use the actual local port. Rehearse SQL only in a disposable local database. Report any unrun checks and why.

Return a concise summary of changes, test results, exact migration filename, manual R2 recovery steps and any outstanding limitations. Stop before deployment.

**Leave for a later task** — side-by-side comparison of two selected exports, dedicated date-only precision fields, batch camera-clock correction and a map picker. Do not perform an automatic archive cleanup.
