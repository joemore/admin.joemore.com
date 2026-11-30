# Joemore.com security changelog

## November 30, 2026 · Initial audit

**Decision — NO-GO.** Remediate the public signup setting, the database’s direct Admin grants and the authentication assurance required for privileged users. The shared Supabase identity model remains viable. This entry covers the public site and its APIs, Admin pages/actions/APIs, Studio publishing and Viewer delivery, the self-hosted Auth/Data/Storage services, R2, and the available Cloudflare/Tunnel/proxy configuration.

| Evidence source | Revision |
| --- | --- |
| Admin, with local Creations and schema work | `6ab634ca4813fce7fe952873915ad027c04a4bbd` |
| Public website, with local Studio changes | `cc42b90e5a3d08bc4cc6890d023ff3bff9542a0c` |
| 3D Viewer, with local publishing and short-link changes | `6c7264dfe75012f7d38212468358f4adf86188ca` |
| Infrastructure source, confirmed remote main | `c17b5ced46b180c6056e002139ca050041290fef` |
| Infrastructure local working HEAD | `3951e94d66867270fceeb61a4c2c78abb84b9d89` |

Production reported GoTrue 2.197.0, PostgREST 14.18, Storage 1.81.0 and an older scene reservation signature than the newer local migration. The test ledger records 12 passing groups and six failing groups. Exact app image revisions, full runtime grants, Auth policy and the authorized user journey were not verified. The original audit identified 0 critical, 3 high, 7 moderate, 1 low and 0 informational findings. [Baseline](00-SECURITY-BASELINE.md) · [Test ledger](03-SECURITY-TEST-RESULTS.md) · [Readiness decision](04-PUBLIC-AUTH-READINESS.md)

### Finding register

| Permanent ID | Severity | What opened the finding | Initial status |
| --- | --- | --- | --- |
| SEC-001 | P1 | Production Auth advertises public email signup before launch approval. | Open · immediate containment recommended |
| SEC-002 | P1 | PostgreSQL grants let active members read private data and perform selected edits without Cloudflare Access. | Open · remediation and production grant verification required |
| SEC-003 | P1 | Admin authorization has no independently enforced assurance floor for OTP or recovered sessions. | Open · privileged step-up and ingress verification required |
| SEC-004 | P2 | The production Storage version falls within three published advisory ranges. | Open · patch or establish inapplicability before launch |
| SEC-005 | P2 | Infrastructure source logs full request targets and referrers on verification paths. | Open · redact and verify before public email flows |
| SEC-006 | P2 | Admin resolves a Next.js version covered by seven November advisories. | Open · patch and confirm deployed image |
| SEC-007 | P2 | Two historical notification credentials match local configuration, and the public relay lacks caller authorization. | Open · rotate and authenticate the relay |
| SEC-008 | P2 | Public image and legacy S3 demos lack cumulative application usage limits. | Open · confirm provider controls and limit usage |
| SEC-009 | P2 | The public build includes all five PIN-gated account inventory addresses. | Open · remove from public assets |
| SEC-010 | P2 | The hiring API logs complete applications if mail configuration is incomplete. | Open · remove personal fields and review retention |
| SEC-011 | P3 | Sampled edge responses lack HSTS. | Open · schedule header rollout |

### Remediation, retesting and risk acceptance

| Date | Event | Outcome |
| --- | --- | --- |
| November 30, 2026 | First baseline and assessment | Findings opened. No production setting, grant, account, credential or deployed application was changed. |
| November 30, 2026 | Initial verification | Recorded current production metadata, isolated tests and redacted history/artifact checks. This is the baseline for subsequent retests. |
| November 30, 2026 | Risk decisions | No owner acceptance or formal deferral was supplied. The remediation plan identifies work that could be scheduled separately. All findings remain open. |

For each subsequent change, append its date, permanent ID, owner, scope, commit or image digest, configuration/migration reference, test IDs and observed outcome. Record residual risk, approving owner and revisit date for a deferral. Preserve the discovery record and close a finding only after verifying the fix at the applicable boundary. [Audit findings](01-SECURITY-AUDIT.md) · [Remediation plan](02-REMEDIATION-PLAN.md)

## November 30, 2026 · Task 02 remediation prepared and rehearsed

**NO-GO for Task 03 on shared production and for opening registration.** The application and infrastructure candidates implement containment, a Cloudflare-bound server-side Admin role, and independently pinned TOTP. Local database, Auth, Viewer, Storage upgrade/restore, browser and container regressions are recorded separately from production observations. The production settings still advertised open signup and Storage 1.81.0. No production permission change, MFA enforcement, deployment or credential rotation took place during this task.

| Findings | Release evidence and disposition |
| --- | --- |
| SEC-001–003 | Closed-signup fixture, scoped database boundary and pinned TOTP verified locally. Operator containment, deployment and live verification remain outstanding. |
| SEC-004–006 | Staged Storage 1.98.7 with matched recovery; remediated logging paths and public analytics; Admin Next.js 16.4.6 tested with the standalone image. Live versions and downstream privacy checks remain open. |
| SEC-007–011 | Authenticated POST sender migration, legacy demo controls, inventory removal, hiring log minimization and host-only HSTS prepared. Rotation, cache invalidation and deployment remain operator work. |

Release owner: Joe. No production release digest or risk acceptance is recorded. The original finding register above describes discovery. [Task 02 register](task-02-remediation/01-REMEDIATION-REPORT.md) · [Regression evidence](task-02-remediation/04-REGRESSION-TEST-RESULTS.md) · [Operator checklist](task-02-remediation/02-MANUAL-OPERATOR-CHECKLIST.md) · [Readiness](task-02-remediation/06-PUBLIC-AUTH-READINESS.md)
