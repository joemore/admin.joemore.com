# TASK 02: Security Remediation & Verification

## 1. Objective

Complete the security remediation work identified in Task 01, bringing the Joemore.com ecosystem to a sufficiently secure state so that we can proceed with implementing our full public authentication system.

Our previous security audit identified:

- 0 Critical findings.
- 3 High-severity findings.
- 7 Moderate-severity findings.
- 1 Low-severity finding.
- 12 passing assessment groups.
- 6 failing assessment groups.

The current public authentication readiness status is NO-GO.

Our objective is to change this to GO for public authentication development, with clearly documented requirements for the eventual production launch.

We want a practical, secure, maintainable system without unnecessary overengineering.

## 2. Security audit reference documents

The existing audit documents are located at:

`/Users/joegilmore/Develop/JoeMore/admin.joemore.com/__security_audit/`

Read all six documents before commencing implementation:

- `00-SECURITY-BASELINE.md`
- `01-SECURITY-AUDIT.md`
- `02-REMEDIATION-PLAN.md`
- `03-SECURITY-TEST-RESULTS.md`
- `04-PUBLIC-AUTH-READINESS.md`
- `05-SECURITY-CHANGELOG.md`

Use the existing permanent SEC-001 through SEC-011 finding identifiers throughout this task.

Preserve the original audit evidence and maintain a clear history of the changes made during remediation.

## 3. Relevant repositories and infrastructure

Review the relevant repositories identified in the original security baseline, including:

- Joemore.com Admin website.
- Joemore.com public website.
- 3D Scenes Viewer.
- Ubuntu Home Server infrastructure repository.
- Shared self-hosted Supabase configuration.
- Cloudflare Access and Tunnel configuration.
- Relevant Docker and GitHub Actions deployment configurations.

Production websites:

- https://www.joemore.com/
- https://admin-jg.joemore.com/
- https://www.joemore.com/studio-tool
- https://3d-scenes.joemore.com/

Inspect current repository status, branches, working-tree changes and deployed versions before making changes.

There has been substantial ongoing development across the Admin, Studio and Viewer repositories. Do not overwrite, revert or accidentally deploy unrelated work.

In particular, verify compatibility with the recently developed Studio-to-Viewer persistent creations, short links, private media storage and Admin Creations functionality.

## 4. Architectural requirements

Retain our existing shared authentication architecture:

- One shared Supabase backend.
- One Supabase-managed `auth.users` table.
- One separately provisioned `admin_users` table.
- Independent website authentication sessions.
- Cloudflare Access protecting the Admin application.
- Server-side administrative authorisation.
- Independent MFA for administrators.

We do not want separate Supabase instances, a complete authentication rewrite or unnecessary additional infrastructure.

The future public authentication system will be implemented under `/auth/` on www.joemore.com in Task 03.

It will eventually support registration, email verification, password login, six-digit email OTP login, forgotten passwords, password recovery and session management.

An existing administrator must be able to reset their password through the future public website without losing their existing UUID, administrative membership or MFA enrolment.

## 5. Priority and risk philosophy

We appreciate security but recognise that achieving a completely bulletproof system is unrealistic.

Prioritise meaningful, exploitable vulnerabilities.

All P1 findings must be resolved and verified before proceeding with public authentication implementation against the shared backend.

Moderate findings should be addressed where they are straightforward, directly relevant to authentication or present meaningful financial, privacy or operational risks.

Do not introduce substantial new systems simply to eliminate minor theoretical risks.

Where a moderate or low finding is deferred, document the reason, residual risk, owner and recommended revisit date.

Do not silently accept risks on our behalf.

## 6. Remediation work

### 6.1 SEC-001: Temporarily disable public Supabase registration

Priority: Immediate.

Identify the effective production Supabase Auth setting responsible for enabling new public registrations.

Prepare the infrastructure configuration change necessary to disable new self-service registrations.

Ensure:

- Existing administrators can still log in.
- Existing user accounts remain unchanged.
- Existing password recovery functionality remains available.
- New accounts cannot be created through alternative public OTP or signup paths.
- Administrative account provisioning remains available through approved methods.

Review aggregate existing registration activity where authorised.

Do not delete existing accounts or assume that unfamiliar accounts are malicious.

Provide exact production deployment instructions for this containment change as early as possible in the task.

Public registration must remain disabled until Task 04 has been completed and I explicitly approve opening registration.

### 6.2 SEC-002: Prevent administrative operations bypassing Cloudflare Access

Priority: High.

This is the most important architectural remediation.

First establish the effective production database schema, grants, RLS policies and RPC signatures.

Pay particular attention to differences between the deployed scene schema and local migrations 06 and 07.

Do not blindly apply the latest local schemas to production.

Implement a protected administrative execution boundary using our existing Next.js Admin server.

All privileged operations must require:

1. A verified Cloudflare Access identity or equivalent verified Access assertion at a trusted ingress.
2. A valid Supabase user session.
3. The required Supabase authentication assurance level.
4. Active membership of `admin_users`.
5. The appropriate administrative role for the requested operation.

Move restricted database reads, writes and RPC operations behind this boundary.

Review:

- Media metadata.
- Photography metadata.
- Unpublished photography.
- Private GPS information.
- Private object keys.
- Administrative creation listings.
- Administrative preview issuance.
- Creation expiry modification.
- Other privileged operations identified during implementation.

Remove unnecessary direct end-user database grants and RPC execution permissions after their legitimate callers have been migrated.

A valid Supabase administrator token used directly against the public Supabase API must no longer be sufficient to perform these privileged operations.

Preserve the minimal own-membership lookup required by the Admin application where appropriate.

Use backend-only credentials with the smallest practical permissions.

Never expose a service-role credential to a browser.

Derive the acting administrator UUID from the verified session, not a browser-supplied value.

Preserve existing role restrictions, attribution and auditing.

Avoid giving the public website or Viewer service new general-purpose administrative capabilities.

Preserve the legitimate Viewer publishing, private-media delivery, expiry and cleanup operations.

Prepare all required database migrations, verification scripts and rollback procedures.

### 6.3 SEC-003: Introduce independent Admin MFA

Priority: High.

Implement Supabase-supported authenticator-based MFA for all administrative roles, including editors with access to private data.

Prefer a standard TOTP solution compatible with common authenticator applications.

The Admin experience should include:

- Initial MFA enrolment.
- QR code setup.
- Six-digit authenticator code verification.
- MFA challenge during login when required.
- Clear handling of expired or invalid codes.
- Secure logout.
- An operator-controlled lost-factor recovery procedure.

Require verified AAL2 authentication for all privileged administrative operations.

Enforce this server-side, not simply through a client-side MFA screen.

Review every Admin page, API handler, Server Action and privileged execution path.

Verify the effective Cloudflare Access application configuration and origin protection.

Validate the required Access assertion, including signature, issuer, audience and expiry, at the appropriate trusted boundary.

Bind the verified Cloudflare identity to the intended Supabase administrator identity using a maintainable, securely provisioned mapping.

If a database migration is required for this mapping, include it in the remediation migration plan.

Ensure the future public authentication system cannot undermine administrative MFA.

In particular:

- Public email OTP authentication must not unlock Admin functionality by itself.
- Password recovery must preserve MFA enrolment.
- Mailbox-only access must not allow an attacker to remove or replace the independent Admin factor.
- Public account settings must not allow administrative membership to be modified.
- A future customer account-deletion feature must protect existing administrator identities.

IMPORTANT: Do not enforce production MFA in a way that locks out my existing administrator account.

Prepare and test a safe enrolment and enforcement sequence.

Maintain a documented, operator-controlled recovery and rollback path.

Do not create an insecure permanent MFA bypass.

### 6.4 SEC-004: Supabase Storage security upgrade

Priority: Before public launch.

The previous audit identified production Storage version 1.81.0 and recommended a supported compatible release containing the relevant security fixes, at least version 1.89.10.

Revalidate the advisory applicability and currently supported upgrade path.

Review compatibility with the remaining self-hosted Supabase components.

Prepare:

- Infrastructure configuration changes.
- Backup requirements.
- Any vendor-required migration procedures.
- Staging upgrade tests.
- Production upgrade instructions.
- Rollback and recovery procedures.

Do not perform an uncontrolled upgrade of the entire Supabase stack.

Preserve our existing private scene-media bucket, published creations, media inventory, content-type restrictions and file-size restrictions.

Verify legitimate Viewer publishing and delivery after the upgrade.

If the upgrade cannot safely be completed in this task, document the precise blocker and whether the relevant advisory prerequisites can be excluded with evidence.

Do not automatically defer an applicable serious vulnerability.

### 6.5 SEC-005: Prevent authentication credentials entering logs and analytics

Priority: Before public authentication launch.

Prepare our infrastructure and public website for secure email verification, OTP and password recovery.

Review:

- Envoy request logging.
- Vector and downstream logging.
- Reverse proxy logging.
- Cloudflare logging and caching.
- Application logging.
- Browser referrers.
- Google Analytics and other analytics integrations.

Prevent sensitive authentication parameters, codes, tokens and bearer capabilities from being retained unnecessarily in logs or forwarded to analytics.

Preserve useful non-sensitive operational logging.

Prepare the public application so future `/auth/` pages can exclude inappropriate analytics and use secure callback handling.

Use harmless synthetic markers to verify redaction.

Do not implement the complete public authentication UI during this task.

Document remaining callback-specific tests for Task 03 and Task 04.

### 6.6 SEC-006: Update Admin Next.js

Priority: Complete during this task.

Update the Admin application to a compatible supported Next.js release containing the identified security fixes.

The original audit recommends at least 16.4.5.

Revalidate that recommendation against current authoritative advisories.

Keep the package manifest, npm lockfile and Yarn lockfile consistent.

Run:

- Type checking.
- Relevant linting.
- Existing automated tests.
- Production build.
- Standalone Docker image smoke tests.
- Authentication and Admin regression tests.

Avoid unrelated dependency upgrades.

### 6.7 SEC-007: Secure Pushover notifications

Priority: Address promptly.

Review the historical Pushover credential exposure and public notification relay.

Implement authenticated server-to-server notification requests.

Use POST rather than exposing notification content or credentials through URL parameters.

Add appropriate rate limiting and input validation.

Inventory all known legitimate notification senders, including Codex automation and repository instructions.

Prepare the credential rotation instructions and deployment sequence.

Update legitimate senders to use the replacement authenticated notification mechanism.

Do not break existing completion notifications without providing a compatible migration path.

Do not print any actual credentials in reports, terminal output intended for sharing, source files or example commands.

Verify that authorised notifications work and unauthorised notifications are denied.

### 6.8 SEC-008: Protect or disable legacy AI and S3 demos

Priority: Pragmatic housekeeping.

Determine whether the public image-generation and legacy S3 upload demonstration endpoints are still required.

If they are clearly obsolete, prepare a straightforward and reversible way to disable them.

If their purpose remains uncertain, document their consumers and provide a recommended decision rather than removing functionality blindly.

For retained endpoints, establish proportionate usage limits and provider-side financial or storage safeguards.

Do not spend significant development effort building sophisticated quota systems for unused demonstrations.

### 6.9 SEC-009: Remove exposed account inventory

Priority: Complete during this task.

Remove private account inventory information from publicly delivered JavaScript and HTML.

A client-side PIN must never be considered a security boundary for sensitive information already delivered to a browser.

If the inventory remains useful, relocate it to an appropriately protected Admin location.

Remove obsolete hardcoded PIN fallbacks where safe.

Rebuild the public website and verify that the protected information is absent from browser-delivered artifacts.

Provide CDN cache invalidation instructions where necessary.

### 6.10 SEC-010: Remove sensitive job application logging

Priority: Complete during this task.

Remove logging of personal information and complete job applications from configuration-error handling.

Replace these logs with generic operational error messages and request identifiers.

Verify using synthetic applications.

Preserve legitimate application submission and email delivery functionality.

### 6.11 SEC-011: HSTS

Priority: Optional / low.

Review the recommended HSTS configuration.

If this is a straightforward, safe configuration change, include it.

Otherwise, document it as a deferred improvement.

Do not enable broad includeSubDomains or preload settings without confirming HTTPS coverage across the relevant Joemore.com subdomains.

## 7. Database migration requirements

I want to minimise the amount of manual SQL work I need to perform.

Codex should write all necessary SQL.

Where practical, consolidate related application database changes into a small number of clearly numbered migration files.

Use the repository's existing migration conventions.

Avoid combining unrelated or vendor-managed database upgrades into one excessively large migration.

Every migration must include:

- Purpose and related security finding IDs.
- Expected prerequisites.
- Compatibility with the current production schema.
- Appropriate transactional execution.
- Safe execution order.
- Verification queries.
- Rollback or recovery instructions.
- Expected impact on existing data.
- Required application deployment order.

Prefer additive, reversible changes where practical.

Do not recreate existing tables or modify existing user UUIDs unnecessarily.

Do not delete existing user data, creations, photography or media.

Test migrations against an isolated production-equivalent database first.

Coordinate application deployment and permission changes carefully so that removing grants does not break the currently deployed application.

If I need to use Supabase Studio's SQL Editor, provide the exact SQL file to execute, in the correct order, with clear instructions about what successful execution should look like.

Do not require me to manually assemble SQL from multiple documents.

Do not execute production permission changes without explicit authorisation.

## 8. Minimise manual operator involvement

I would like Codex to complete as much of the implementation as possible independently.

Implement and test the website, SQL and infrastructure repository changes.

Where an action requires me to interact with Portainer, Cloudflare, Supabase Studio, Pushover, a private server or an authenticator application, document it in a single operator checklist.

For each manual action, provide:

- Which website, application or dashboard to open.
- Exactly where to navigate.
- Which setting or file to change.
- The expected result.
- Whether a restart or redeployment is necessary.
- How to verify success.
- How to recover if something goes wrong.
- Whether the action must occur before or after another step.

Separate immediate containment actions from the final deployment sequence.

Do not ask me to make unnecessary changes manually if they can be safely prepared and applied through our existing version-controlled deployment processes.

## 9. Regression and security testing

Run relevant existing automated tests across affected repositories.

Add focused security regression tests for the remediated findings.

Test the following identities and conditions:

- Anonymous visitor.
- Ordinary public user A.
- Ordinary public user B.
- Active editor.
- Active administrator.
- Active super administrator.
- Administrator without Cloudflare Access.
- Cloudflare-approved ordinary user.
- Mismatched Cloudflare and Supabase identities.
- Administrator with AAL1 authentication.
- Administrator with AAL2 authentication.
- Deactivated administrator.
- Expired or revoked session.

Verify:

- Ordinary users cannot gain administrative privileges.
- Direct Supabase user tokens cannot bypass the new Admin boundary.
- MFA is enforced on privileged pages, APIs and actions.
- Membership removal blocks new privileged operations.
- Existing administrator password recovery preserves identity and MFA.
- Password recovery and OTP sessions cannot bypass Admin assurance requirements.
- Public and Admin sessions remain appropriately isolated.
- Authenticated responses are not publicly cached.
- Sensitive credentials do not enter logs or analytics.

Where full public authentication UI tests are not yet applicable, test the underlying Auth behaviour with controlled fixture accounts and mailboxes.

Also perform regression testing of existing functionality:

- Admin login and logout.
- Admin dashboard.
- Media library.
- Photography manager.
- Admin Creations management.
- Studio Tool.
- Studio-to-Viewer publishing.
- Existing creation links.
- Private creation media.
- Scene preview and expiry behaviour.
- Viewer cleanup.
- CDN assets.
- Pushover notifications.
- Contact and hiring forms where affected.

Use isolated local or staging environments for destructive tests.

Clearly distinguish between source review, local tests, staging verification and actual production verification.

Never mark an unverified production control as passed.

## 10. Required deliverables

Create the following directory inside the existing security audit directory:

`__security_audit/task-02-remediation/`

Create:

### 00-IMPLEMENTATION-PLAN.md

Describe the planned remediation sequence, repository changes, database changes, dependencies, risks and deployment order.

### 01-REMEDIATION-REPORT.md

Record each finding from SEC-001 through SEC-011.

For each finding, record:

- Original severity.
- Changes implemented.
- Relevant files.
- Database changes.
- Infrastructure changes.
- Test results.
- Remaining limitations.
- Current remediation status.

Use clear statuses:

- Fixed and verified.
- Implemented, awaiting production deployment.
- Deployed, awaiting verification.
- Partially fixed.
- Deferred, awaiting owner acceptance.
- Blocked.
- Not applicable, with supporting evidence.

### 02-MANUAL-OPERATOR-CHECKLIST.md

This is the most important operational document for me.

Consolidate every manual action I need to perform into one numbered checklist.

Include Supabase, Portainer, Cloudflare, MFA enrolment, credential rotation and any required database migration steps.

Clearly identify dependencies and safe execution order.

Include approximate manual effort and distinguish operator interaction time from builds, deployment and testing.

### 03-DATABASE-MIGRATIONS.md

Document the SQL migration files, their repository locations, execution order, prerequisites, verification and rollback procedures.

The actual migration files should follow the existing repository conventions.

### 04-REGRESSION-TEST-RESULTS.md

Record all relevant tests, their environments, expected results, actual results and supporting evidence.

### 05-DEPLOYMENT-AND-ROLLBACK.md

Provide the coordinated deployment sequence across all affected repositories and services.

Include backups, recovery procedures and a safe Admin MFA enrolment process.

### 06-PUBLIC-AUTH-READINESS.md

Provide an updated readiness decision.

Distinguish between:

1. Readiness to begin public authentication development.
2. Readiness to enable public production registration.

Possible decisions:

- GO.
- CONDITIONAL GO.
- NO-GO.

Provide the remaining launch blockers and any deferred improvements.

Update the existing root `05-SECURITY-CHANGELOG.md` with the Task 02 remediation history.

Preserve the original Task 01 audit findings and evidence.

## 11. Deployment constraints

You are authorised to implement and test the remediation code, database migration files and infrastructure configuration changes.

You are not authorised to make uncontrolled production changes.

Do not:

- Enable public registration.
- Implement the public `/auth/` system yet.
- Modify production database permissions without approval.
- Enforce MFA before a legitimate administrator is safely enrolled.
- Rotate live credentials without a coordinated plan.
- Upgrade production Supabase without a validated upgrade and recovery procedure.
- Deploy unrelated working-tree changes.
- Overwrite existing work.
- Delete production data.
- Expose secrets.
- Commit, push or trigger production deployments without explicit approval.

Prepare the changes using appropriate isolated development branches or worktrees where needed.

Use our existing Orion test infrastructure where appropriate, but do not connect destructive security tests to the production Supabase database.

If a production action requires my involvement, clearly identify it in the operator checklist.

## 12. Final completion report

When the implementation and available tests are complete, provide a concise final summary containing:

- Overall remediation status.
- Updated findings table for all 11 security findings.
- Number of P1 findings resolved.
- Remaining launch blockers.
- Relevant automated test results.
- Repositories and branches modified.
- Number of SQL migrations I need to execute.
- Number of manual operator actions.
- Any required Portainer changes.
- Any required Cloudflare changes.
- MFA enrolment instructions.
- Credential rotation requirements.
- Links or paths to the seven Task 02 deliverables.
- A clear recommendation on whether we can proceed to Task 03.

Our goal is to resolve the meaningful security issues without overengineering the platform or disrupting existing functionality.

Once the remediation has been deployed and verified, our next development task will be:

TASK 03: Joemore.com Public Authentication System.
