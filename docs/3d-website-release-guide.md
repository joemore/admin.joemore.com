# Maintaining the 3D Website Update & Release Guide

The authenticated [Software Downloads library](http://localhost:3001/software) has a collapsed guide below Upload maintenance. Choose a website, select all relevant changes, set the release scope, then preview or copy the Markdown. The checklist is a personal aid. Keep independent release evidence outside the application.

## Where the data lives

- [The server page](../src/app/software/page.tsx) calls `requireAdmin()` before passing the [registry](../src/lib/software/release-guide/registry.ts) to the library. Keep the registry and scene values on that side of the import boundary. Use type-only imports in browser modules so that local paths and private reference notes stay out of public static JavaScript.
- [The library](../src/components/software/library.tsx) supplies the unfiltered response from its existing catalogue request. [Reference helpers](../src/lib/software/release-guide/reference.ts) restrict the picker to active 3D websites. The UUID selects an Admin product, `studio_scene_id` selects a scene and the validated slug identifies its shop route. Only canonical links are emitted. An unknown ID gets common checks and a gap notice. Kitchen Sink stays outside the product list.
- [Scene modules](../src/lib/software/release-guide/scenes) describe source, working directories, checks, packaging, exceptions and command references. [The React components](../src/components/software/release-guide) render these and the [checklist](../src/lib/software/release-guide/checklist.ts). The guide has no mutation API, command runner or model service.
- [Progress](../src/lib/software/release-guide/progress.ts) stores one resumable update per browser, product and scene. Its start time identifies the job. Only recognised change and tick IDs are restored, and only after **Resume checklist**. **Reset checklist** clears ticks, **Start a new update** replaces the job. Scope starts local, including on resume. Requests and evidence are never saved. Without storage the UI works in memory.

## Add or revise a website

1. Resolve the real catalogue identity. Compare the native remote and release branch with the release matrix, native instructions, lockfiles, scripts and current Git heads. A checkout can lag its release branch. Confirm the actual directory and the helper’s exact source and host mapping without running a deployment.
2. Inspect the integrated Viewer app, source receipts or equivalent, runbook, immutable receipt and receiver templates. Trace the active Studio scene, thumbnail generation and shop editorial. Locate the actual customer distribution and distinguish it from older pilot packages. Record what remains unverified.
3. Add a file under `src/lib/software/release-guide/scenes/` using [Scene](../src/lib/software/release-guide/types.ts). Register it in `registry.scenes`. Folder names and repository names are independent. Paths are relative to the native root unless the customer source explicitly uses the Viewer. Each command specifies its repository, optional relative working directory and purpose. Confirm any nonstandard routes before extending the URL helpers.
4. Record exceptions in the scene’s `exceptions` array with a date and evidence reference. Use conditional checks for unresolved prerequisites. Keep historic IDs and delivery results clearly labelled. Never store tokens, signed URLs, private media, environment values or raw logs in this registry.
5. Add cases in [the guide tests](../tests/software-release-guide.test.ts), including the expected path and any dependency exceptions. Review the actual generated prompt as well as the panel. Update the review date only for evidence you checked.

## Dependency and prompt rules

A category is a `Change` in `types.ts` with its title and explanation in `categories`. Add the new ID to affected required and review lists in `checklist.ts`. Each task has a stable ID, stage, short instruction, detail and scope gate. The same task appears once even with multiple categories. Required wins over review, then the rest are marked not required. Scene exceptions account for embedded portraits and website-local art. Test combinations in both orders.

The release scope further limits the plan. Local work excludes promotion, uploads and live changes. Live demonstrations exclude software preparation. Draft preparation includes package work for a changed product and ends at a private, independently verified download. A pricing-only review gets no rebuild or permission to change live settings. Commercial steps always remain a separate owner record, excluded from every generated prompt.

[The prompt builder](../src/lib/software/release-guide/build-prompt.ts) uses the same decisions, destinations, source notes and commands as the UI. Map new command purposes to their prerequisite checks there. Keep risky or historical examples out of executable guidance. The preview and clipboard use the identical string. A denied clipboard opens a selectable preview.

## Evidence and outstanding checks

The authority is the [published Scene Standards](https://www.joemore.com/studio-tool/scene-standards). On 16 December 2026 the current edition was v0.0.2. v0.0.1 covers frozen interoperability and v0.0.3 remained a proposal. Recheck the index, [Studio readiness](https://www.joemore.com/studio-tool/scene-standards/studio-readiness-checklist), [compatibility](https://www.joemore.com/studio-tool/scene-standards/compatibility-checklist) and the public repository’s `docs/scene-standards/catalogue-authoring.md` when these contracts change.

The Monitor Pile checkout contains `work/monitor-pile-afterglow-20261216/`. Start with `HANDOFF.md`, `PROCESS.md`, `STANDARDS.md` and `REVIEW.html`. The native, Viewer and Studio records document the two independent builds, centre-out photo register, local candidate roster, immutable publication before pin adoption, retained templates, zero-upload restoration and catalogue captures. Orion’s mounted and public HTTPS inventories establish delivery. The archive and private draft receipts establish byte parity. The worked example records the checksum and pending commercial clearance. The nginx repair and one-run scripts are historical exceptions.

For other scenes, compare `docs/scene-standards/evidence/task-09/release-matrix.md` and its sibling `native/README.md` with current source. The earlier matrix predates some commercial packages. In particular, confirm Command Center’s current commercial builder, Neon’s repeatable source ZIP process, Gallery’s local packaging revision and Scary’s ignored packaging inputs before relying on them. Keep the Tiny Planet inventory discrepancy and source-lock failures visible. Verify Pink’s import lineage and Kitchen Sink’s broken helper mapping separately. No scene release was performed to validate this guide. Device acceptance and commercial clearance remain edition-specific.

## Local regression checks

Run from the Admin root with the project’s Node and Yarn versions.

```sh
node --import tsx --test tests/software-release-guide.test.ts
PATH="$PWD/node_modules/.bin:$PATH" corepack yarn check
SOFTWARE_SMOKE_BASE_URL=http://127.0.0.1:3001 corepack yarn test:software-smoke
```

The optional Command Center test accepts `SOFTWARE_REHEARSAL_ZIP` pointing to the exact historical fixture specified by `tests/software-upload.test.ts`. Its storage is simulated on local disk.

For browser review, use a disposable development copy with local Auth, membership and product fixtures. Keep production credentials out of that copy. Use the real authenticated page, block external traffic and intercept clipboard writes. Verify these behaviours.

- Start collapsed. Check keyboard expansion, the scene picker, catalogue filters and upload maintenance. Review desktop and narrow widths in the supported Admin theme.
- Generate the Neon styling, Monitor photography, Gallery pricing, Scary photography and Rocket camera scenarios. Compare preview to copied text and deny clipboard access for one pass. Confirm no guide request or service write.
- Switch scenes, resume explicitly, cancel and confirm a reset, then start a new job. Test an unknown ID, archived-only list, empty catalogue and a failed request.
- Check product details, release editor, price tiers, orders and new product screens without submitting anything. Inspect the production build’s static chunks for accidental inclusion of workstation paths.
