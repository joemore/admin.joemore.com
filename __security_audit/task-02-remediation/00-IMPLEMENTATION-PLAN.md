# Task 02 implementation plan

November 30, 2026. Shared GoTrue identities, independently provisioned Admin membership, separate host sessions and private Viewer media remain the design constraints.

| Order | Work and release dependency |
| --- | --- |
| Immediate | SEC-001. Close public account creation on the existing Auth service. Preserve existing identities, recovery and approved provisioning. Check the exposed setting and review registration counts privately. |
| Inventory | Match running digests, Access application, ingress, JWT configuration and SQL catalog to the proposed release. The production Data API still advertises a three-argument scene reservation and no receipt function. Do not install scene 06 or 07 as a side effect. |
| Prepare | SEC-002/003. Add a server-only database identity and operator-managed Access binding. Keep the old application functional during the additive step. Verify the new Admin boundary in staging, enroll an existing member safely, then cut over grants in an approved window. |
| Parallel | SEC-006. Patch Admin Next.js and verify both lockfiles plus the standalone deployment. SEC-005/007–011. Remove sensitive logs and public inventory, coordinate notification senders, constrain demos and stage host-specific headers. |
| Storage | SEC-004. Isolate the Storage image upgrade from Auth containment and application migrations. Rehearse against an isolated DB and file volume, preserve bucket rules and verify rollback with a matched backup. |
| Decide | Re-run the identity and functionality matrix at the actual ingress. Record the evidence in the regression ledger and decide separately on Task 03 and the eventual opening of registration. |

## Change scope

| Repository | Work base | Isolation |
| --- | --- | --- |
| Admin | `8a8c3c2` on `prod` with the operator's untracked Task 02 prompt | `security/task-02-admin` |
| Public | `c16df93` on `local/s2v-release`; recent Studio work already present in this local base | `security/task-02-public`. Review the release delta against deployed public code when preparing an image. |
| Viewer | `5292da5` on `prod`, one local commit ahead of its tracking ref | Regression tests on this checkout. Deploying the Viewer requires its own release decision. |
| Infrastructure | `c17b5ce` from `origin/main`; the pre-existing main checkout is 34 commits behind | Separate worktree `joemore-security-task-02`, branch `security/task-02-infra` |

Privileged dashboard traffic must pass through the Admin application. The backend credential is confined to that server. Provision against a verified Cloudflare identity, keep every administrator's independent factor under operator control, and maintain a recovery path that leaves private operations closed. Stage SQL amendments against both known dashboard schema variants. The catalog preflight, backup, enrollment and permission cutover are separate release decisions. Applying permission changes or a mixed release to production requires operator approval.



## Notification instruction inventory

The release also updates the sender instructions in Admin and the public repo (including the public 3D scenes skill prompt), plus these existing local copies. These are instruction-only edits. Other files in the scene repositories may belong to unrelated work.

| Sender repository or directory | Branch at edit |
| --- | --- |
| scene-kitchen-sink | main |
| scene-neon-arcade | codex/neon-arcade-personalisation |
| scene-pink-memory-lane | codex/pink-authored-photographs |
| scene-rocket-launch | main |
| scene-scary-corridor | main |
| scene-old-skool-monitor-pile | codex/task08-monitor-pile-website |
| scene-pink-fluffy-clouds | main |
| JoeMore/brazil-trip-planner | local non-Git folder |

Ten dedicated prompt files and the public 3D scenes prompt now refer to authenticated POST delivery. No matching relay caller was found in the local Codex automation definitions inspected. Contact and hiring retain their internal server-to-provider notification calls. The production image and other copies of these instructions require a coordinated credential rollout.
