# TASK 02 — JoeMore 3D Website Update & Release Guide

## Project objective

Build a permanent, practical, easy-to-follow 3D Website Update & Release Guide inside my existing JoeMore Admin website.

This guide will become the reference for updating, testing, deploying and packaging each of my 3D website products.

It should also generate complete, scene-specific Codex prompts that I can copy and paste into a future Codex session whenever I want to make a change to one of the 3D websites.

This task follows the successful Monitor Pile · Afterglow release completed on 16 December 2026.

The Monitor Pile release is our first worked example. Learn from the actual process and evidence.

This task is LOCAL DEVELOPMENT AND REVIEW ONLY.

Do not deploy to production.
Do not push to prod.
Do not publish software.
Do not change existing software releases.
Do not modify any customer entitlements.
Do not change Stripe or checkout configuration.
Do not upload files to production storage.
Do not change any 3D scene.
Do not perform a new scene release.

The only application being modified in this task should be the JoeMore Admin application, plus its own supporting documentation and tests.

Other repositories should be treated as read-only sources.

---

# 1. Locate the project and read the previous evidence

Locate my existing Admin repository by checking its Git remote:

https://github.com/joemore/admin.joemore.com

The normal JoeMore development directory is:

/Users/joegilmore/Develop/JoeMore/

Production Admin:

https://admin-jg.joemore.com/software

Local Admin:

http://localhost:3001/software

Public website repository:

https://github.com/joemore/joemore.com

Shared Viewer repository:

https://github.com/joemore/3d-scenes-demo-tool

Native 3D scene repositories are generally located under:

/Users/joegilmore/Develop/3dnames/

Read all applicable AGENTS.md instructions.

Inspect the actual installed Next.js documentation requested by the Admin AGENTS.md before writing code.

Preserve all unrelated work and existing local changes.

Create an isolated branch or worktree where appropriate.

Suggested branch:

codex/3d-website-release-guide

## 1.1 Mandatory Monitor Pile evidence review

Before designing the guide, read the actual completed Monitor Pile Afterglow handoff:

/Users/joegilmore/Develop/3dnames/scene-old-skool-monitor-pile/work/monitor-pile-afterglow-20261216/HANDOFF.md

Also inspect:

/Users/joegilmore/Develop/3dnames/scene-old-skool-monitor-pile/work/monitor-pile-afterglow-20261216/STANDARDS.md

/Users/joegilmore/Develop/3dnames/scene-old-skool-monitor-pile/work/monitor-pile-afterglow-20261216/REVIEW.html

And the relevant release receipts and evidence under:

/Users/joegilmore/Develop/3dnames/scene-old-skool-monitor-pile/work/monitor-pile-afterglow-20261216/

There are hundreds of evidence files. Identify the relevant documents and receipts without copying unnecessary binary assets, logs or private data into Admin.

Extract the useful operational knowledge, including:

- Every repository involved.
- The working directory used for each operation.
- The actual commands that worked.
- The original assets and source files that were edited.
- The generated assets and files.
- The order in which the work was performed.
- What was required for Orion.
- What was required for the permanent CDN.
- What was required for the shared Viewer.
- What was required for Studio.
- What was required for software packaging.
- What was required for Admin.
- How each destination was independently verified.
- Issues encountered during the release.
- How those issues were resolved.
- Which steps were unique to Monitor Pile.
- Which steps are reusable across other scenes.
- How a future release can be rolled back.
- What can be skipped when making a smaller change.

Do not blindly promote emergency fixes or one-off workaround commands into permanent release instructions.

For example, the nginx infrastructure patch required during this release should be documented as a historical issue and relevant prerequisite, rather than automatically applied during every future scene update.

If any of the handoff documents are missing, continue with the available evidence and current source. Identify exactly what could not be verified.

## 1.2 Confirm the existing standards

Read:

https://www.joemore.com/studio-tool/scene-standards

In the public joemore.com repository inspect the current versions of:

docs/scene-standards/v0.0.2.md
docs/scene-standards/original-content-and-studio-readiness.md
docs/scene-standards/studio-readiness-checklist.md
docs/scene-standards/compatibility-checklist.md
docs/scene-standards/catalogue-authoring.md

Also inspect:

docs/scene-standards/evidence/task-09/release-matrix.md

docs/scene-standards/evidence/task-09/native/README.md

docs/scene-standards/evidence/monitor-afterglow/

lib/studio-tool/scenes.ts

lib/studio-tool/templates.ts

lib/studio-tool/README.md

lib/software/editorial.ts

components/Software/ShopLayout.tsx

Inspect the latest published standards if newer versions exist.

Scene Standards remain the authority for how the scenes should work.

This new Admin guide explains how to update, build, synchronise, deploy and release those scenes.

Avoid duplicating the complete Scene Standards inside Admin.

Provide relevant concise rules and links back to the authoritative documentation.

---

# 2. Existing Admin architecture

Inspect the current implementation before modifying it.

The expected relevant files include:

src/app/software/page.tsx

src/components/software/library.tsx

src/components/software/software.css

src/components/software/product.tsx

src/components/software/release-editor.tsx

src/components/software/shared.tsx

src/lib/software/types.ts

docs/software-downloads-setup.md

The existing SoftwareLibrary component already obtains its list of products from:

/api/software/products

Use the existing product information wherever applicable.

Current useful ProductListItem fields include:

- id
- title
- slug
- product_type
- studio_scene_id
- studio_url
- demo_url
- price_tier_id
- archived
- included_in_shop
- current_stable_version
- has_draft

Verify against the current implementation.

Reuse the existing authenticated Admin page and existing product response.

Do not create a new authentication mechanism.

Do not introduce unnecessary API endpoints.

Do not introduce Supabase migrations or additional database tables for this first version.

Do not add AI API dependencies.

Do not create a server-side command runner.

Do not build an automatic deployment service.

The guide is a read-only operational reference and prompt generator.

Copying a prompt must never execute anything.

---

# 3. Main UI location

Add the new guide at the bottom of:

/software

Immediately beneath the existing:

Upload maintenance

Use a separate collapsible panel.

Main heading:

3D Website Update & Release Guide

Suggested subtitle:

Find the right repositories, follow the release steps and generate a Codex prompt for your next website update.

The guide should be collapsed by default so normal Software Downloads administration remains uncluttered.

Use the existing Admin design language, typography, spacing, borders, colours, responsive behaviour and Lucide icon library.

Make the expanded guide attractive, tidy and very easy to navigate.

It should feel like a carefully designed native part of my existing Admin tool.

Avoid excessive nested cards, oversized headings, excessive colour coding and unnecessary dashboard statistics.

I want simple, concise bullet-point instructions with optional technical detail.

Use progressive disclosure for longer explanations and command references.

---

# 4. Scene selection

At the top of the expanded panel provide a dropdown labelled:

Select a 3D website

Populate it using the existing unfiltered catalogue response for active website_3d products.

Do not accidentally filter the guide's scene choices when the user searches or filters the main product catalogue.

Match scene-specific instructions by the stable studio_scene_id.

Do not rely on display titles being unique.

Do not confuse product UUIDs, scene IDs and public slugs.

The initial eight public scenes are:

1. Gallery of You
2. Rocket Launch
3. Command Center
4. Monitor Pile
5. Tiny Planet
6. Neon Arcade
7. Scary Corridor
8. Pink Memory Lane

Kitchen Sink is an unlisted technical reference.

Provide an unobtrusive way to open its relevant technical documentation or example.

Do not add Kitchen Sink to the public software catalogue or create a commercial product for it.

If an additional website_3d product exists without a complete scene-specific configuration, display the common release instructions and clearly identify the missing scene-specific information.

Do not show another scene's configuration as a fallback.

Handle unavailable catalogue data, an empty product list and archived products gracefully.

---

# 5. Build a maintainable scene reference registry

Create a typed, maintainable configuration structure inside the Admin repository.

Suggested structure, subject to existing conventions:

src/lib/software/release-guide/

    types.ts
    scenes.ts
    checklist.ts
    change-types.ts
    build-prompt.ts

src/components/software/release-guide/

    release-guide.tsx
    scene-destinations.tsx
    release-checklist.tsx
    prompt-generator.tsx

Use a simpler structure where appropriate.

Avoid unnecessary abstraction.

Keep the operational information separate from presentation components.

The same underlying configuration should drive both:

1. The instructions displayed in Admin.
2. The prompt generated for Codex.

This prevents the displayed checklist and generated prompt becoming inconsistent.

Use strict TypeScript types and readable data.

It must be easy for a developer to add a ninth public scene in the future.

## 5.1 Scene reference information

Each scene should have the applicable information below:

- Stable scene ID.
- Display name.
- Native GitHub repository.
- Verified local repository path.
- Normal native release branch.
- Native website directory.
- Renderer directory where applicable.
- Customer website source directory.
- Original media and configuration locations.
- Blender authoring directory where applicable.
- Native build output.
- Orion deployment hostname.
- Shared Viewer application location.
- Viewer release manifest location.
- Immutable CDN asset prefix.
- Studio editor URL.
- Studio catalogue location.
- Public software product URL.
- Admin product link.
- Scene-specific release documentation.
- Package creation instructions.
- Validation commands.
- Important compatibility considerations.
- Any scene-specific exceptions.
- Last verification date and evidence reference where useful.

Only include verified paths and commands.

Clearly mark unknown or unverified information.

Do not invent local folder names based on GitHub repository names.

Some of these repositories have a legacy structure.

Never assume all 3D websites use the same directory structure, package manager or deployment process.

## 5.2 Existing native repository mappings

Use these as starting references and verify each against the current repositories.

Gallery of You:

https://github.com/3dnames/3d-scene-the-gallery-of-you

Rocket Launch:

https://github.com/3dnames/3d-scene-rocket-launch

Command Center:

https://github.com/3dnames/3d-scene-creators-command-centre

Monitor Pile:

https://github.com/3dnames/3d-scene-old-skool-monitor-pile

Tiny Planet:

https://github.com/3dnames/3d-scene-tiny-planet

Neon Arcade:

https://github.com/3dnames/3d-scene-neon-arcade

Scary Corridor:

https://github.com/3dnames/3d-scene-scary-corridor

Pink Memory Lane:

https://github.com/3dnames/3d-scene-pink-memory-lane

Kitchen Sink:

https://github.com/3dnames/3d-scene-kitchen-sink

Inspect the shared Viewer application's README files, SOURCE.json files and relevant release runbooks.

Inspect the native repo package.json files, lockfiles, AGENTS.md files, READMEs and release scripts.

Inspect the actual Orion deployment helper:

/Users/joegilmore/Scripts/deploy-site

Read its mapping and usage.

Do not perform a deployment during this task.

---

# 6. Destination links and copy buttons

Once a website is selected, display a compact, readable section called:

Repositories & destinations

Show the actual destinations for the selected website.

Include applicable rows for:

- Local native repository.
- Native GitHub repository.
- Local shared Viewer repository.
- Local joemore.com repository.
- Local Admin repository.
- Native website source.
- Customer website source.
- Studio personalisation editor.
- Shared Viewer demonstration.
- Orion full website export.
- CDN release manifest or authoritative release reference.
- Public software product page.
- Admin product management.
- Scene Standards.
- Relevant release runbook.

Make URL links clickable with appropriate external-link icons.

Provide small copy buttons for local directory paths, commands and relevant URLs.

Use safe, validated link destinations.

Do not allow arbitrary catalogue strings to create executable URLs.

Build Admin product links using the actual product UUID.

Use the actual public product slug.

Use configured Studio and Viewer URLs where suitable.

Do not expose credentials, access tokens, signed URLs, customer data, environment values, private network credentials or other sensitive infrastructure information.

Local development directory references are useful inside this existing protected Admin area. Keep guide data within the protected Admin application.

Avoid embedding sensitive information in client code.

---

# 7. Change-type selector

Add a section called:

What are you changing?

Allow multiple selections.

Provide the following initial categories:

1. Website design, styling or copy
2. Original photographs, video or media
3. 3D models, materials, textures or baked lighting
4. Camera, controls, performance or interactions
5. Studio personalisation and editable fields
6. Studio catalogue screenshots and thumbnails
7. Customer download package and documentation
8. Software listing, product details or pricing

Each type should have a concise explanation.

Use a compact checkbox group or selectable cards that match the Admin interface.

The selected categories should influence the checklist and generated prompt.

Create a simple dependency model so that each relevant task is classified as:

- Required
- Review if affected
- Not required for the selected changes

Use an accessible visual distinction.

Do not rely on colour alone.

When multiple changes are selected, combine dependencies without producing duplicate checklist items.

Required takes precedence over Review if affected.

Review if affected takes precedence over Not required.

Avoid hiding important information entirely. Allow the operator to expand skipped steps if desired.

## 7.1 Important dependency examples

A Studio catalogue description change may only require a public website repository update.

A website CSS change may require the native website, Orion, shared Viewer and customer website source to be rebuilt.

A website-only change does not automatically require a new permanent 3D asset release.

A change to original photographs usually affects native media, image preparation, the customer website, Orion, the shared Viewer, the immutable CDN release, original-content templates, Studio thumbnails, catalogue captures and the customer ZIP.

A change to a Blender model or baked lighting may require updated 3D exports, asset validation, a new immutable CDN release and updated marketing screenshots.

A change to an editable field may require updates to the shared scene template, receiver, event mapping, validation rules, compatibility tests and Studio.

A pricing change normally belongs to Admin product configuration. It should not trigger a complete website, model or package rebuild.

A change to customer-only installation instructions normally requires a new package release without replacing the public demonstrations.

These are starting principles.

Check the dependencies against each selected scene's actual implementation.

Technical dependencies must be confirmed by the Codex agent performing the future update.

---

# 8. Shared release checklist

Create a clean, collapsible operational checklist.

Keep the visible instructions concise.

Provide optional expandable technical information, scene-specific instructions, command examples and useful links.

Include the following six main stages.

## STAGE 01 — Prepare

- Read the current Scene Standards.
- Identify the native source repository.
- Confirm the working directory and target branches.
- Read relevant AGENTS.md and release instructions.
- Inspect the current native, Viewer, Studio and software versions.
- Identify which destinations are affected.
- Record baseline screenshots and measurements where relevant.
- Check for unrelated working-tree changes.
- Identify rollback sources.
- Confirm any applicable asset or redistribution restrictions.

## STAGE 02 — Update the native website

- Make the requested change in the authoritative source.
- Preserve existing unrelated behaviour.
- Update configuration and original media where required.
- Regenerate derived assets using the established tooling.
- Check manifests, hashes and provenance.
- Test the original website.
- Verify desktop, tablet and mobile layouts.
- Check fullscreen, interaction, recovery and reduced motion where applicable.
- Verify VR behaviour where supported.
- Confirm that customer personalisation remains functional.
- Build the production website.
- Record the verified source revision.

## STAGE 03 — Update demonstrations and Viewer

- Build the correct native export for Orion.
- Preserve the previous Orion export.
- Check the exact deployment target and perform the supported dry run.
- Deploy only when authorised by the chosen release scope.
- Verify the mounted files and public HTTPS responses.
- Identify whether permanent CDN assets have changed.
- Prepare a fresh immutable release when required.
- Never overwrite existing immutable release assets.
- Test LOCAL and CDN modes where applicable.
- Publish and verify new permanent assets before adopting the new pin.
- Update the appropriate shared Viewer integration.
- Preserve existing Viewer-specific adaptations.
- Preserve historical release templates and compatible creation playback.
- Update the Viewer and preview receiver when necessary.
- Verify the actual deployed release.

## STAGE 04 — Update Studio

- Synchronise the relevant original-content definitions.
- Synchronise the active Viewer templates.
- Verify physical field IDs and presentation order.
- Verify Original, Custom, Cleared and Reset behaviour.
- Confirm an untouched scene opens directly with zero uploads.
- Confirm restoring every effective change returns to zero-upload behaviour.
- Test individual replacements and sparse personalisation.
- Verify an actual temporary personalised share where applicable.
- Check the exported Studio content ZIP.
- Refresh the legacy thumbnail where required.
- Capture an authentic settled 3D hero.
- Capture a distinct authentic website screenshot.
- Regenerate the six responsive catalogue WebPs where affected.
- Verify accessible descriptions and field counts.
- Review Studio at desktop and mobile widths.
- Verify that unrelated scenes remain unchanged.
- Verify the deployed Studio edition.

## STAGE 05 — Prepare the software download

- Check the existing product and release history.
- Choose an appropriate unused customer software version.
- Build the native customer source package.
- Update setup, hosting and personalisation instructions.
- Include the correct assets, project files and dependencies.
- Update licensing and attribution notices where appropriate.
- Exclude secrets, caches, temporary files and unnecessary originals.
- Extract the exact generated ZIP into a fresh directory.
- Validate the package and checksums.
- Follow the customer installation instructions.
- Build and start the extracted project independently.
- Test an original scene and a customer replacement.
- Record the final filename, version, bytes and SHA-256.
- Confirm the public software description and compatibility are accurate.
- Prepare the appropriate private release draft in Admin.
- Upload the exact tested customer package.
- Ensure exactly one Primary file.
- Confirm all required files are Verified.
- Use Test download and compare the returned bytes and checksum.

## STAGE 06 — Approve and release

This stage must be clearly separated from implementation and draft preparation.

- Confirm the final package is cleared for commercial distribution.
- Confirm all applicable third-party and customer licence terms.
- Confirm the approved product description and compatibility.
- Confirm the pricing tier.
- Verify the product imagery and demonstration links.
- Obtain explicit owner approval for the commercial release.
- Publish the approved release in Admin.
- Select Make current stable only when authorised.
- Verify the resulting public shop status.
- Verify the appropriate customer delivery journey.
- Record the final release details and rollback instructions.

The guide must accurately explain that Save draft, Publish and Make current stable are separate actions in the existing Admin application.

A published release is not automatically the current stable release.

A verified private ZIP is not proof of commercial distribution approval.

The guide must not implement its own publishing or deployment buttons.

---

# 9. Scene-specific instructions

This is one of the most important parts of the task.

Every scene should display a concise section called:

Specific instructions for [Scene Name]

Use real evidence and current repo contents.

Do not paste the same generic instructions into every scene.

## 9.1 Monitor Pile

Use the completed Afterglow release as a worked example.

Known native source:

/Users/joegilmore/Develop/3dnames/scene-old-skool-monitor-pile

Known implementation characteristics:

- Legacy repository layout.
- The native static exhibition uses viewer-full/.
- Orion previously received viewer-full/dist.
- The customer Next.js website uses customer-web/.
- The original gallery uses customer-web/config/gallery.json.
- The customer website has its own site configuration.
- The Vite exhibition and Next.js customer product are distinct outputs.
- 52 editable CRT positions.
- 24 illuminated original photographs.
- 28 intentionally dark editable positions.
- Four permanently off props.
- Physical centre-out presentation mapping.
- Existing geometry, classroom bake and chalkboard.
- Independent entrance and website imagery.
- Customer package validation and distribution checks.

Inspect the relevant native scripts:

tools/monitor-originals/

tools/webgl04c/prepare.py

tools/webgl04c/package.py

tools/webgl04c/validate-package.py

Inspect the shared Viewer files:

apps/monitor-pile/README.md

scripts/sync-monitor.mjs

scripts/releases/capture-monitor-entrance.mjs

scripts/releases/prepare-photo-pins.mjs

scripts/releases/monitor-template.mjs

scripts/share-releases.mjs

releases/monitor-pile.json

Inspect the website scripts:

scripts/sync-studio-photo-originals.mjs

scripts/sync-studio-templates.mjs

scripts/capture-studio-catalogue-assets.mjs

Verify actual command syntax and working directories from the completed handoff.

Record how candidate mode was used, when the verified production receipt was adopted and how retained template compatibility was checked.

Do not treat every future Monitor Pile change as a photograph replacement.

Include a clearly dated example of the confirmed Afterglow release:

- Date: 16 December 2026.
- Native revision: 7bbd334.
- Viewer asset release: v0.0.4-1579fec0190a.
- Compatible content scene version: 0.0.1.
- 24 original photographs.
- 28 intentionally dark editable monitors.
- Seven Studio catalogue and thumbnail images.
- Orion verification covering 352 files.
- Customer software version: 0.0.4.
- Customer ZIP: 31,723,326 bytes.
- Software release at time of handoff: Private Stable draft.
- Price tier at time of handoff: Tier 8.
- Commercial distribution approval outstanding at time of handoff.

Obtain the real ZIP checksum from the handoff evidence.

Do not invent it.

Label these values as a historical worked example.

Do not present them as permanently current live values.

## 9.2 Neon Arcade

Neon Arcade is our primary test case for reusing this system.

Inspect its actual native repository, existing shared Viewer integration and release documentation.

Review:

apps/neon-arcade/README.md

apps/neon-arcade/SOURCE.json

scripts/sync-neon.mjs

docs/releases/NEON-ARCADE-RELEASE-RUNBOOK.md

docs/releases/NEON-GALLERY-WEBSITE-REFRESH.md

Known important differences:

- Six editable arcade cabinet images.
- Fourteen independently editable text fields.
- Existing title and panel text behaviour.
- Existing blank and omission semantics.
- 04-nextjs-website is the integrated website application.
- 03-browser-model-viewer contains the related renderer and assets.
- Existing Viewer-specific changes must survive future updates.
- The existing sync-neon script was designed for the original import and rejects an already imported integration.

Do not recommend deleting SOURCE.json or forcing an initial import over the current integration.

Document the supported procedure for a subsequent change.

Explain how to compare native website changes with the integrated Viewer, preserve adaptations and verify the result.

The previous Neon website refresh changed the website revision while retaining its existing permanent CDN release.

Use that as an example demonstrating why a small website or interaction update does not necessarily require a new CDN asset release.

Do not modify Neon Arcade in this task.

## 9.3 Gallery of You

Inspect the current source and release documentation.

Record the actual website and customer package structures.

Cover the six photographic destinations and twelve text fields.

Explain the relevant artwork, caption, frame selection, camera and fullscreen checks.

Identify the actual editable Blender or other customer deliverables included in its current approved software package.

## 9.4 Command Center

Check the actual repository naming and release branch.

Cover the five editable surfaces:

- Main monitor.
- Left portrait monitor.
- Right portrait monitor.
- Tablet.
- Shelf sign.

Include the mixed aspect ratios, light and dark themes, fullscreen preservation, personalised content and existing website-specific integration.

## 9.5 Rocket Launch

Inspect its current repository layout, package manager, website build, renderer and asset-release process.

Document the six photographic destinations.

Include important camera, launch sequence and performance tests.

## 9.6 Tiny Planet

Inspect the existing shared renderer and website layout.

Document one photographic destination and the four sign fields.

Identify the current test failure referenced in the Monitor Pile handoff.

Record it accurately as a dated known issue if it is still present.

Do not fix Tiny Planet during this job.

## 9.7 Scary Corridor

Inspect the current source layout, shared renderer, website build and export structure.

Document the six photographic frames.

Preserve the measured physical order on both walls.

Include the relevant root-path and mounted-path checks.

## 9.8 Pink Memory Lane

Document its original six photographs.

Explain dynamic expansion up to 50 frames.

Preserve sparse editing, frame-count behaviour, image fitting, independently assigned photographs and the relevant image resolutions.

Identify any differences between its native distribution and shared Viewer release.

## 9.9 Kitchen Sink

Treat this as the unlisted technical reference implementation.

Document its relevant typed-media rules, including:

- Photographs.
- Video.
- Poster imagery.
- Text.
- 3D lettering.

Use the existing unlisted route:

https://www.joemore.com/studio-tool?kitchen-sink=1

Do not change its visibility or commercial status.

---

# 10. Checklist interaction

Allow individual checklist items to be ticked.

Provide a small progress summary, for example:

7 of 18 applicable checks completed

Provide a Reset checklist action with an appropriate confirmation if progress exists.

Store checklist progress locally in the current browser if straightforward.

Keep progress separated by scene and update job.

Do not allow the completed checklist for one scene or one previous release to automatically mark the next release complete.

Provide an explicit way to start a new update.

Do not store credentials, secrets or sensitive release evidence in browser storage.

The checklist is a personal workflow aid.

A ticked checkbox must never be represented as independent evidence that a deployment succeeded.

Do not implement a multi-user database-backed task-management system in this version.

---

# 11. Codex prompt generator

At the bottom of the expanded guide, add a section called:

Generate a Codex prompt

Provide a textarea labelled:

What would you like to change?

Example placeholder:

"Update the Neon Arcade loading indicator to have a more retro 1980s feel and make the mobile navigation smaller."

Use the selected scene and selected change types.

Provide a release scope selection with these options:

1. Local development only
2. Update live demonstrations
3. Prepare software release

The safe default must be:

Local development only

Explain each option clearly.

## Scope 1 — Local development only

The generated prompt must instruct Codex to:

- Read the relevant project documentation.
- Inspect the current source and deployment structure.
- Implement the requested change.
- Test the appropriate local builds.
- Produce local review URLs.
- Return screenshots, changes and verification results.
- Leave production branches, live infrastructure and Admin releases untouched.

## Scope 2 — Update live demonstrations

The generated prompt must clearly state that the applicable live demonstration updates are requested.

It should include the relevant steps for:

- Native source changes.
- Native repository promotion.
- Orion.
- Permanent CDN assets where affected.
- Shared Viewer and receiver where affected.
- Studio defaults and catalogue where affected.
- Production verification and rollback.

It should require appropriate validation before promoting changes.

It must preserve existing customer releases and commercial settings.

It must not publish a new software release or change the current stable software version.

## Scope 3 — Prepare software release

The generated prompt should include the appropriate live demonstration work plus:

- Customer package updates.
- Customer version selection.
- Required installation and compatibility documentation.
- Package validation and clean extraction.
- ZIP integrity and SHA-256 verification.
- Admin draft preparation.
- Upload and verification of the correct Primary file.
- Admin Test download verification.
- Public product page preparation.
- Explicit reporting of remaining commercial approval requirements.

It must stop at a verified private release draft.

It must not authorise Publish or Make current stable.

It must not change checkout settings, place orders, modify customer entitlements or send customer emails.

A future commercial release requires a separate explicit owner instruction.

## 11.1 Generated prompt contents

The generated prompt must be a complete standalone Markdown instruction that can be pasted directly into a fresh Codex conversation.

Assume the next Codex conversation has no knowledge of any previous JoeMore conversation.

The prompt must include:

- Selected scene name.
- Stable scene ID.
- The exact requested change.
- Selected change categories.
- Selected release scope.
- Known native local paths.
- All applicable repository URLs.
- Correct working directories.
- Relevant Scene Standards link.
- Applicable source files and release documents.
- Applicable destination URLs.
- Scene-specific configuration and exceptions.
- Relevant verified commands with their working directories.
- The applicable checklist.
- Required tests and acceptance criteria.
- Compatibility requirements.
- Clear deployment boundaries.
- Information and evidence to return.
- Explicit commercial publication restrictions.

Clearly distinguish verified instructions from historical examples.

Require Codex to inspect the latest actual source before relying on previously recorded commands.

Do not include historical hashes as instructions to overwrite a current release.

Do not hardcode an old version as the next version.

Do not suggest bypassing validation, source locks, branch protections or release gates.

Do not invent deployment commands where no verified command exists.

Include an instruction to investigate and record any newly discovered differences in the release process so the guide can be improved later.

## 11.2 Prompt UI

Add the following buttons:

- Preview prompt
- Copy Codex prompt

The preview should show the exact text that will be copied.

Use a readable, scrollable presentation with appropriate typography.

Allow manual selection as a fallback if clipboard access is unavailable.

Provide clear success and failure feedback.

Disable prompt generation until the user has entered a meaningful change request and selected a scene.

Avoid sending the user's change request anywhere.

The entire generator should run locally in the browser using deterministic TypeScript configuration.

Do not require OpenAI API credentials, external LLM services or additional paid services.

Do not create a Run Codex button.

Do not execute generated commands.

---

# 12. Release and version handling

The guide must explain clearly that the following identifiers may be independent:

1. Native Git commit.
2. Native website version.
3. Shared Viewer Git commit.
4. Immutable CDN asset release ID.
5. Scene content version.
6. Studio template revision.
7. Customer software release version.
8. Admin current stable release.

A small website change may update the native and Viewer commits while keeping the existing immutable CDN release.

A new original-media collection can require a new immutable release and template while retaining the compatible scene content version.

A customer software package may have its own independent commercial version.

Do not incorrectly require all version numbers to match.

Use the existing live product information for fields already provided by the Admin catalogue.

For example:

- Current stable version.
- Whether a draft exists.
- Whether the product is included in the shop.

Do not infer the newest draft version, verification result or distribution approval from a simple has_draft flag.

If those details are unavailable from the current catalogue response, provide a link to the existing product release management screen.

Avoid unnecessary additional API requests.

---

# 13. Update and rollback instructions

Include a concise common section called:

Verification & rollback

Explain the principles of:

- Recording the last known working commit.
- Recording the previously deployed software and asset versions.
- Preserving older immutable release assets.
- Preserving historical template support.
- Backing up the previous Orion export.
- Verifying the correct Orion deployment target.
- Reverting a website or Viewer change through its established repository release process.
- Restoring a previous approved software release through the existing Admin workflow.
- Avoiding unrelated changes to purchases and customer entitlements.
- Verifying the final external result independently of CI success.

Use scene-specific instructions where needed.

Do not provide destructive one-line recovery commands that could overwrite unrelated deployments.

Only document verified recovery procedures.

---

# 14. Documentation and maintainability

Add an appropriate developer-facing document inside the Admin repository.

Suggested location:

docs/3d-website-release-guide.md

Explain:

- What the guide is for.
- Where the structured scene definitions are maintained.
- How to add a new 3D website.
- How to update an existing scene's workflow.
- How to record a scene-specific exception.
- How to add a new change category.
- How the checklist dependency rules work.
- How the prompt generator works.
- How to keep the guide aligned with Scene Standards.
- Which parts were verified from the Afterglow release.
- Which parts still need a future real-world release to confirm.

Keep the actual operational data in one source of truth wherever practical.

Avoid maintaining two independent copies of all scene instructions.

Do not change the published Scene Standards during this task.

---

# 15. Testing and acceptance criteria

Run the Admin repository's existing validation workflow.

The current expected checks include:

yarn check

Confirm against the actual package.json.

Run the applicable existing Software Downloads smoke tests against the local environment.

The existing software smoke checks focus on unauthenticated access, so separately test the authenticated guide UI.

Use an isolated local fixture where appropriate.

Do not bypass production authentication.

Add useful focused tests for:

- Correct scene selection.
- Correct product and scene mapping.
- Correct local repository paths where verified.
- Correct generation of destination URLs.
- Selection of multiple change categories.
- Correct merging of checklist dependencies.
- Scene-specific instructions.
- Missing or unknown scene fallback.
- Separation of release scopes.
- Prevention of commercial publication instructions in draft preparation.
- Checklist progress separation.
- Resetting an update.
- Prompt generation and copying.
- Existing Software Downloads behaviour remaining functional.

Test desktop and mobile layouts.

Test keyboard navigation.

Test existing dark and light themes where supported.

Verify the page remains visually tidy when the new panel is collapsed.

Verify the guide does not change the product search results, upload maintenance, release management, price tiers, order management or existing product forms.

Verify that opening the guide and copying a prompt do not create any writes to production services.

## 15.1 Required example scenarios

Please generate and inspect the following example prompts without executing them.

### Scenario A — Minor Neon Arcade update

Selected scene:

Neon Arcade

Change:

"Reduce the height of the loading bar on mobile, and give the progress indicator a more retro 1980s feel."

Selected scope:

Local development only.

The resulting prompt should include the correct Neon source and website paths.

It should not instruct Codex to run the original one-time sync-neon importer over the existing integration.

It should not require an unnecessary Blender rebake, CDN publication or software release.

### Scenario B — Monitor Pile photography update

Selected scene:

Monitor Pile

Change:

"Replace three of the current original photographs with three different photographs from my JoeMore photography gallery."

Selected scope:

Prepare software release.

The generated prompt must understand the legacy structure, Vite and Next.js outputs, physical screen mapping, immutable photo assets, retained templates, catalogue previews, updated credits, Orion deployment and private software draft.

It must preserve the other original photographs and avoid resetting unrelated monitor assignments.

### Scenario C — Gallery of You pricing change

Selected scene:

Gallery of You

Change:

"Change the product to a different existing Admin pricing tier."

The guide should direct the update towards product pricing configuration.

The generated prompt must not request a Blender rebake, Viewer asset publication, Orion rebuild or customer ZIP rebuild solely because the price changed.

Scope restrictions must take precedence over the requested change.

### Scenario D — New Scary Corridor photo release

Selected scene:

Scary Corridor

Change:

"Replace the six default photographs and prepare the updated software download."

Selected scope:

Prepare software release.

Verify that the generated prompt refers to Scary Corridor's actual rendering and website structure, physical ordering and appropriate release tooling.

It must not include Monitor Pile-specific folders or commands.

### Scenario E — Camera adjustment

Selected scene:

Rocket Launch

Change:

"Make the launch camera movement smoother and reduce its speed on mobile."

Selected scope:

Update live demonstrations.

The guide should identify relevant website and renderer tests and determine whether changed permanent assets, screenshots or templates are actually required.

Do not modify Rocket Launch.

All five scenarios are prompt-generation tests only.

---

# 16. Final delivery

Leave the completed implementation ready for me to review locally at:

http://localhost:3001/software

Start or preserve the appropriate local Admin development server.

Do not replace a running unrelated service.

Do not push to prod.

Do not deploy the Admin tool yet.

Provide:

1. A concise implementation summary.
2. A list of changed files.
3. Local review URL.
4. Screenshots showing the guide collapsed and expanded.
5. A screenshot with Monitor Pile selected.
6. A screenshot with Neon Arcade selected.
7. Desktop and mobile screenshots.
8. A complete generated Neon Arcade example prompt.
9. A complete generated Monitor Pile example prompt.
10. A summary of verified scene-specific procedures.
11. A list of any missing or unverified information.
12. Test, TypeScript, lint and build results.
13. The location of the new developer documentation.
14. Git branch and isolated commit details.
15. Any recommendations for future improvements to the guide.

Confirm that no production deployments, real software release actions, database migrations, scene changes, private package uploads, pricing changes, orders or checkout changes were made.

The intended result is a polished, maintainable, genuinely useful Admin tool that lets me carry out future 3D website updates consistently, with as little manual investigation as possible.

Prioritise accuracy, simplicity and compatibility over adding lots of extra features.
