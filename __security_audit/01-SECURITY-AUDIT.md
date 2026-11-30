# Joemore.com security audit

**November 30, 2026 · NO-GO for public authentication. Complete remediation first.** Production Supabase already advertises email signup as enabled. Three anonymous requests to the Admin hostname reached Cloudflare Access. In isolated database tests, an ordinary identity could neither acquire Admin membership nor read private photography, but an active member could read that data and edit certain media fields using the database identity alone. The reviewed privilege checks also accept the member without an independent second factor. Keep the shared identity store and close those gaps before adding public login and recovery.

| Severity | Open findings | IDs |
| --- | ---: | --- |
| P0 · Critical | 0 | — |
| P1 · High | 3 | SEC-001–003 |
| P2 · Moderate | 7 | SEC-004–010 |
| P3 · Low | 1 | SEC-011 |
| P4 · Informational | 0 | — |

Twelve assessment groups passed and six failed. An assessment group can cover multiple SQL assertions or HTTP requests. Findings also include source-supported issues for which a live test would require production writes, real mail or access to restricted logs. “Open” means the audit recorded no remediation or accepted risk. Paths refer to the repositories and revisions in the [baseline and permissions matrix](00-SECURITY-BASELINE.md). See the [test results](03-SECURITY-TEST-RESULTS.md) for environments and identity coverage.

## High severity

### SEC-001 · Production Auth already allows email signup

**P1 · Open · Production configuration verified · Shared Supabase Auth · Blocks launch · Small change**

The project intends to keep enrollment closed until the security review and implementation are complete. Production Auth answered a read-only settings request with signup enabled, email enabled and email autoconfirm disabled. A missing public registration form therefore leaves the backend's enrollment control open. The risk is that new identities can exist before ordinary-user data and abuse controls have been approved. An account does not acquire Admin membership by registering. No accounts were created or enumerated, and this audit did not establish whether anyone registered.

**Evidence.** Test F01 and P03, live GoTrue 2.197.0. Infrastructure `stacks/11-supabase-stacks/joemore.com/docker-compose.yml:117–130` supplies the enrollment, provider and confirmation settings at runtime. Application code is not the authority for that switch.

**Remediation.** Have the Auth operator close new self-service enrollment under change control, preserve existing login and recovery, and review aggregate registration activity. Verify the setting from outside the Admin perimeter. Reopen it only after the release gates pass.

### SEC-002 · A Supabase member session can exercise Admin privileges outside Cloudflare Access

**P1 · Open · Verified in isolated PostgreSQL · Admin SQL and Data API · Blocks launch · Medium to large**

An active member can select all managed media rows, edit the display name, description and alt text on ready media, and read all five photography tables. The latter can include unpublished records, raw GPS coordinates, upload state and private object keys. The checked-out Creations dashboard grants also allow listing and preview issuance for all active member roles and expiry edits for admin/super_admin. Those Creations grants apply only if the corresponding schema is installed. None of these predicates receives a verified Cloudflare identity.

A valid member session acquired through another host or a previously authenticated device can therefore authorize some private reads and edits even when that client cannot enter the Admin site. Knowing a private object key does not itself grant bytes from R2. The database fixtures denied membership administration, direct photography writes and service-only media operations to end-user roles.

**Evidence.** Admin `supabase/schemas/002_admin_access.sql:10–28`, `003_media_assets.sql:119–135`, `004_photography.sql:46–62,141–158`, `studio-to-viewer-3d-scenes/06_creations_dashboard.sql:51–71,98–110,133–141,167–190`. Existing SQL suites exercised these grants on synthetic records without Access. Production metadata confirmed the public Data API and base relations. Its older reservation signature differs from migration 07. Exact production end-user ACLs and the installation of migration 06 remain unverified. Tests P06, P07, P11 and F02.

**Remediation.** Move restricted reads, edits and Admin RPCs behind the protected server, using its verified end-user session, current membership and role. Remove end-user grants for those operations after adapting their callers. Keep the minimal own-membership check and application-specific backend operations. Verify a valid member without Access cannot obtain the protected data or perform the changes.

### SEC-003 · Admin privileges have no independent authentication assurance requirement

**P1 · Open · Static review of the Admin and SQL checks · Admin and shared Auth · Blocks launch · Medium**

The Admin server verifies the Supabase user and reads current UUID membership. The tested SQL role helper also evaluates membership. Neither requires a second factor or checks the session's authentication assurance level. The app does not bind a verified Access subject to the Supabase identity. The strength of the live Access identity-provider policy and the exclusivity of its origin path remain unknown.

A user who gains access to a member’s mailbox may be able to obtain the same Supabase identity through public OTP or password recovery. That identity would satisfy the current database membership check. At the Admin website, a caller would additionally need to pass Access on the sampled hostname. There was no attempt to recover a real account, reuse a real session or defeat the edge. This finding concerns the strength of authentication for an already privileged UUID. SEC-002 concerns where that privilege can be used.

**Evidence.** Admin `src/lib/auth/access.ts:16–45`, `src/lib/auth/policy.ts:43–80`, `src/app/auth/actions.ts:17–73`, `src/proxy.ts:13–22,49–61`, `supabase/schemas/002_admin_access.sql:10–28`. Source includes refresh, verified-user and active-member checks, with no assurance or paired Access-subject requirement. P01 established three public Access challenges only.

**Remediation.** Enroll staff in an independent factor and require verified AAL2 for sensitive Admin reads and writes. Enforce the same boundary across privileged paths and verify the applicable Access assertion at the trusted ingress. Bind the operator identities where both checks are intended to represent the same person. Public password recovery must preserve UUID, membership and independent factor enrollment. [Supabase MFA](https://supabase.com/docs/guides/auth/auth-mfa) · [Cloudflare Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)

## Moderate severity

### SEC-004 · Production Supabase Storage falls within three published advisory ranges

**P2 · Open · Running version verified, prerequisites unresolved · Supabase Storage · Prelaunch applicability or patch required · Medium**

Production Storage reported **1.81.0**. It holds a private scene-media bucket. The relevant vendor issues concern privileged data access when a trusted issuer produces an exceptional role, access beyond the scope of a signed Supabase S3 upload, and replay of certain signed S3 operations. The reviewed Viewer uses a server-side REST storage client. Admin uses separately signed Cloudflare R2 URLs. An ordinary account was not shown to receive a qualifying JWT or a signed URL to Supabase's S3 interface. Those distinctions affect local severity. No private object read or account compromise was observed.

**Evidence.** F06 and P09. Infrastructure `stacks/11-supabase-stacks/joemore.com/docker-compose.yml:215,246–254`. Viewer `apps/preview-api/src/store.mjs:20–46,79–121`. Version 1.81.0 is in all three November ranges and above the fix for the separate October unauthenticated resumable-upload issue. The vendor classifies the conditional trusted-role issue as critical. If the operator confirms its prerequisite, treat it as immediate containment work and reassess P0. [Trusted-token advisory](https://github.com/supabase/storage/security/advisories/GHSA-fgvp-cqg6-q8h2) · [Signed upload advisory](https://github.com/supabase/storage/security/advisories/GHSA-3m3f-pjv4-x2fp) · [Signature lifetime advisory](https://github.com/supabase/storage/security/advisories/GHSA-2p28-q2vx-mw6w) · [October fixed range](https://github.com/supabase/storage/security/advisories/GHSA-8rrf-w776-x75g)

**Remediation.** Validate and roll out a compatible supported release containing all three fixes, at least 1.89.10. If deferred, document effective token-issuer rules, active hooks, S3 protocol exposure, any signed operations and the principals allowed to receive them. Require explicit acceptance based on that evidence before launch or introducing direct customer uploads.

### SEC-005 · Auth verification URLs and referrers can enter gateway logs

**P2 · Open · Infrastructure source only · Supabase gateway, log pipeline and future public callbacks · Blocks email-flow launch until verified · Small to medium**

The infrastructure source records full request targets and referrers in Envoy stdout and forwards request metadata to the logging backend. Email templates include verification links and codes. An operator or external log destination could retain sensitive URL parameters or reusable grants. Some verification tokens will already have been consumed when a log is read. The public website also conditionally loads analytics and forwards navigation URLs. Actual production log contents, analytics enablement and retention were unavailable.

**Evidence.** Infrastructure `stacks/11-supabase-stacks/joemore.com/volumes/api/envoy/lds.template.yaml:26–33,59–64`, `volumes/logs/vector.yml:118–135,242–255` and `auth-email-templates/recovery.html:9,18`. Public `pages/_document.tsx:39–54`, `pages/_app.tsx:15–23`, `lib/gtag.ts:7–10`. [Supabase email template variables](https://supabase.com/docs/guides/auth/auth-email-templates)

**Remediation.** Redact at the first logging hop, disable analytics on credential-bearing pages, exchange codes server-side and redirect immediately to clean allowlisted paths. Verify harmless markers never reach logs, browser referrers or analytics.

### SEC-006 · Admin Next.js lockfile predates the November security fixes

**P2 · Open · Local installed dependency and lock verified · Admin app · Include in remediation release · Small**

The Admin lock resolves Next.js 16.4.3. The npm advisory check matched seven moderate advisories fixed in 16.4.5. The self-hosted image optimizer is relevant to a review of the default Admin configuration. Other advisories depend on cache features, an Edge handler setting cookies or forwarding a fetched response. The inspected Admin code uses private/no-store and Node handlers for its protected APIs. The seven version matches do not establish seven reachable defects. The running Admin image digest is unknown.

**Evidence.** Admin `package-lock.json:6321–6323` is used by the production image build via `Dockerfile:5–7` and agrees with `yarn.lock:4174–4176`. Also see `next.config.ts:3–18`, `src/proxy.ts:56–68`, `Dockerfile:22–34`. Public `yarn.lock:6375–6377` already resolves 16.4.5. Tests P12 and F05. [November security release](https://nextjs.org/blog/november-2026-security-release) · [Image optimizer advisory](https://github.com/vercel/next.js/security/advisories/GHSA-7qx7-33qx-rqx2)

**Remediation.** Resolve Admin to a supported fixed release, rebuild the standalone image and capture its deployed digest. Run the existing guard and media regression suites and recheck the public Access challenge.

### SEC-007 · Historical notification credentials match local configuration and the relay has no caller check

**P2 · Open · Historical match verified, production relay accepted the requested notice · Public site and Pushover · Independent of Auth launch, address promptly · Small to medium**

Two literal values in historical source exactly match the current local Pushover application token and recipient key. The current handler also accepts caller-supplied text and invokes the fixed-recipient notification service without a caller credential, method restriction or application rate limit. Someone with access to that history could send unwanted alerts if those credentials remain valid. A reachable relay can send unwanted notifications independently of whether the historical credentials are subsequently replaced. This can waste quota and make operational alerts unreliable.

**Evidence.** Public `pages/api/ping.tsx:9–10` at commit `608bfef`, current `README.md:52`, `pages/api/codex-message-joe-pushover.ts:9–19` and `lib/pushover.ts:1–19`. F04. Current local browser builds contained neither literal. An anonymous GitHub repository-metadata lookup returned 404. Repository visibility over its history, access by others, validity of the historic pair at the provider and equivalence to the deployed configuration are unknown. After the audit, the user-authorized completion request reached the production relay without a caller credential and received a success response. This establishes relay availability for that request. It does not identify which provider credentials production used.

**Remediation.** Replace and retire the affected application token, assess replacement of the recipient key with its other integrations, update authorized senders and review provider activity. Authenticate and rate-limit the relay, use POST and update the automation instructions with it. Removing old source references alone leaves already-distributed credentials usable.

### SEC-008 · Guest image generation and S3 uploads lack cumulative usage controls

**P2 · Open · Static source review · Public AI and upload demos · Independent of Auth launch · Small to medium**

The image demo can submit a paid provider job for each valid request when configured. The upload demo creates random-key S3 objects up to 4.5 MB apiece and accepts a caller-declared media type. Neither handler applies a cumulative application quota. Repeated legitimate-looking submissions could consume credit or storage. The generated keys limit replacement of existing assets. Bucket ACLs, edge limits, provider spend limits, actual model availability and upstream credentials were not tested. This is separate from the Viewer receiver, which implements its own size, validation and rate controls.

**Evidence.** Public `pages/api/dall-e.ts:5–24`, `pages/api/upload-files-to-disk.ts:10–35`, `README.md:40,48–49`. No paid generation or production upload was attempted.

**Remediation.** Retain guest access where intended, cap aggregate and per-client usage, and set provider spend/storage bounds. Validate uploaded content, isolate it from trusted assets and set a retention policy. Disable unused integrations.

### SEC-009 · PIN-protected account inventory ships in a browser bundle

**P2 · Open · Local production-build disclosure verified · Public unlisted-projects page · Independent of Auth launch · Small**

The page asks for a PIN before displaying an account inventory. Its imported component contains email addresses, provider and project details. All five source email strings appeared in one local browser-delivered JavaScript chunk. A visitor receiving that build could learn the inventory before passing the PIN check. These records were not verified as current accounts or Admin identities. The API also has a hardcoded PIN fallback. Rate-limiting that endpoint cannot protect data already shipped to the browser.

**Evidence.** Public `pages/unlisted-projects/index.tsx:5,24–26,41`, `components/UnlistedProjects/SupabaseAccounts.tsx:9–40`, `components/UI/SimplePinBlock.tsx:25–31,76–77,122–123`, `pages/api/validate-pin.ts:4`. F03 records the redacted comparison. Live CDN chunk contents were not tested.

**Remediation.** Remove the inventory from public build inputs or serve it from an authenticated Admin server. Rebuild and check HTML and client chunks, invalidate affected cached artifacts where appropriate, and retire unused fallback PIN logic.

### SEC-010 · A mail configuration error logs complete job applications

**P2 · Open · Static source review · Public hiring API and log retention · Independent of Auth launch · Small**

When either required mail or CAPTCHA configuration is absent, the hiring handler logs the generated email subject and full application before returning 503. A legitimate application submitted during a configuration fault could leave contact details, compensation, portfolio information and free text in operational logs. Log readers and retention may exceed the intended recruiting audience. No production log or applicant record was inspected.

**Evidence.** Public `pages/api/jobs/senior-developer/apply.ts:32–52`, `lib/mail.ts:61–65,86–92` and `lib/hiring/application.ts:173–210`.

**Remediation.** Keep a generic configuration error and request identifier, omit the application and subject, and check retention and authorized access. Verify with synthetic applications in both missing-configuration branches.

## Low severity

### SEC-011 · Sampled HTTPS responses omit HSTS

**P3 · Open · Verified on sampled production responses · Public, Admin and Viewer edge delivery · Can defer · Small**

The public homepage, Studio Tool, Viewer homepage and three Admin challenge responses lacked a Strict-Transport-Security header. A browser without an existing HSTS policy or preload entry lacks the header-based HTTPS guarantee when it follows a future HTTP link. The audit did not establish preload status, parent-domain HSTS inheritance for all clients, or actual HTTP downgrade. The public homepage's long shared-cache instruction is appropriate only while its response contains public content. Future authenticated pages require private/no-store and two-user cache tests.

**Evidence.** Production response headers collected with the P01/P02 HEAD reads. Public `next.config.js:2–12` and Admin `next.config.ts:6–18` do not set HSTS. Admin does set frame denial, nosniff, a restrictive permissions policy and same-origin referrer policy on its origin responses.

**Remediation.** Configure HSTS at the appropriate TLS edge for the intended hostnames. Establish HTTPS coverage before expanding to all subdomains. Repeat header checks on ordinary, denial and error responses.

## Remaining runtime and dependency evidence

- Live GoTrue 2.197.0 and PostgREST 14.18 matched the infrastructure repository. The brief npm scan covered 18 public packages including Supabase SSR, Auth JS, Storage JS, React, sharp, yauzl and the deployed apps' client libraries. No additional match was returned for those selected versions. Apple's and Azure's ID-token provider paths were not advertised as enabled. GoTrue 2.198.0 includes OTP, session and MFA-related changes. Rehearse the selected supported release with the actual account recovery policy. [Supabase Auth security advisories](https://github.com/supabase/auth/security/advisories) · [GoTrue release notes](https://github.com/supabase/auth/releases/tag/v2.198.0) · [PostgREST changelog](https://github.com/PostgREST/postgrest/blob/main/CHANGELOG.md)
- Infrastructure pins a Supabase Postgres 17.6-series image, Realtime 2.143.3 and Envoy 1.39.1. PostgreSQL 17.12 contains November security fixes. The vendor image's actual engine patch level, backports, extensions, role privileges and running digest were unavailable. Capture those facts and compare with vendor fixes before inferring a database vulnerability from the base tag. The website images use a moving Node 24 Alpine tag. The Viewer pins a Node image digest and installs its runtime tooling at build time. A registry/SBOM and operating-system scan of the actual images remains open. See infrastructure `docker-compose.yml:58,176,324`, the two web Dockerfiles at line 1, and Viewer `Dockerfile.cdn:4–14`. [PostgreSQL security release](https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-1425-and-19-rc-2-released-3442/)
- Redacted live exports are still needed for all exposed schemas, views/functions/grants, Storage object policies, origin/firewall rules, Access policy and IdP factor rules, R2 IAM/public exposure, Auth limits, session handling and redirects. Private production rows, real mailbox recovery and cross-account access were outside the read-only tests. The [readiness checklist](04-PUBLIC-AUTH-READINESS.md) names the evidence required for release.
