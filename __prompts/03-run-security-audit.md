# TASK 01: Joemore.com Security Audit & Public Authentication Readiness

## 1. Objective

Perform a comprehensive but pragmatic security audit of the Joemore.com ecosystem, focusing primarily on our Admin website, shared Supabase backend and the security implications of introducing public user authentication.

We are preparing to allow members of the public to register accounts on www.joemore.com using the same Supabase authentication system that currently authenticates our administrators.

Before implementing this functionality, we need to establish that our existing architecture is sufficiently secure.

This task is a security audit, not a redesign or public authentication implementation.

## 2. Project locations

**Admin website repository:**

`/Users/joegilmore/Develop/JoeMore/admin.joemore.com/`

**Security audit directory:**

`/Users/joegilmore/Develop/JoeMore/admin.joemore.com/__security_audit/`

**Production websites:**

- Public website: https://www.joemore.com/
- Admin website: https://admin-jg.joemore.com/
- 3D Scene Viewer: https://3d-scenes.joemore.com/
- Studio Tool: https://www.joemore.com/studio-tool

Locate and inspect the relevant public website repository, Supabase configuration, database migrations, deployment configuration and other related repositories where access is available.

Do not assume that historical documentation accurately represents our current production environment. Verify the actual implementation wherever possible.

## 3. Existing architecture

Our public website and Admin website intentionally share the same self-hosted Supabase backend.

Our architecture currently consists of:

- A single Supabase-managed `auth.users` table.
- An additional `admin_users` table that determines administrative privileges.
- Cloudflare Access protecting the Admin website.
- A separate Supabase authentication login on the Admin website.
- A Next.js server-side Admin application.
- Supabase database, storage and API services.
- Cloudflare Tunnel and our existing reverse proxy infrastructure.

Our intended Admin security model requires:

1. The user must successfully pass Cloudflare Access.
2. The user must possess a valid Supabase authenticated session.
3. The authenticated user must be authorised through the `admin_users` table.

Ordinary members of the public must never gain administrative privileges simply by registering a Supabase account.

We intentionally want to retain this shared authentication architecture unless the audit identifies a compelling security reason why this is not viable.

Do not propose separate Supabase instances or a complete architectural rewrite simply because they could theoretically provide greater isolation.

## 4. Planned public authentication functionality

Following this audit, a separate development task will introduce a complete public authentication system under the `/auth/` namespace on www.joemore.com.

Potential routes include:

- `/auth/login`
- `/auth/register`
- `/auth/forgot-password`
- `/auth/reset-password`
- `/auth/verify-email`
- `/auth/verify-code`
- `/auth/callback`

The future authentication system should support:

- Email and password registration.
- Email and password login.
- Email address verification.
- Six-digit email OTP authentication.
- Secure password recovery.
- Password reset.
- Session management.
- Logout.
- Secure authentication redirects.
- Future optional social authentication.
- Bot protection and rate limiting.

Because the Admin website uses the same `auth.users` table, an existing administrator should also be able to securely reset their password using the public website's password recovery functionality.

This must not remove, modify or grant administrative privileges.

Consider the security implications of all these planned authentication methods during the audit, but do not implement them yet.

## 5. Security philosophy

We want a secure, maintainable and commercially sensible platform.

We recognise that no system is completely bulletproof.

Do not overengineer the solution, introduce unnecessary infrastructure, or recommend expensive enterprise security products without a compelling reason.

Prioritise real, exploitable vulnerabilities over theoretical issues and minor deviations from security best practices.

Classify findings using the following severity levels:

- **P0 / Critical:** Immediate unacceptable security risk.
- **P1 / High:** Significant exploitable vulnerability or meaningful compromise of a security boundary.
- **P2 / Moderate:** Important improvement that can generally be scheduled for later.
- **P3 / Low:** Minor hardening opportunity.
- **P4 / Informational:** Observations and optional best-practice recommendations.

Critical vulnerabilities must be resolved before public authentication is enabled.

High-severity vulnerabilities must normally be resolved before launch unless there is a documented and explicitly accepted reason to defer them.

Moderate and low-severity findings should not automatically prevent us from moving forward. However, consider whether combinations of moderate findings create a more serious vulnerability.

## 6. Audit scope

### 6.1 Supabase authentication

Review:

- Current Supabase Auth configuration.
- Public signup settings.
- Email verification settings.
- Password requirements.
- Authentication rate limits.
- CAPTCHA and Cloudflare Turnstile support.
- JWT configuration and validation.
- Access and refresh token lifetimes.
- Session renewal and revocation.
- Authentication redirect allowlists.
- Password recovery configuration.
- SMTP configuration.
- Email templates.
- OTP expiration, replay protection and verification limits.
- User enumeration risks.
- Account takeover risks.
- Email change security.
- Account linking risks.
- Available MFA functionality.

Establish whether enabling public registrations introduces any unexpected changes to the security of existing administrator accounts.

Pay particular attention to the fact that public authentication methods, including email OTP and password recovery, may also authenticate privileged administrator identities.

Ensure weaker public authentication methods cannot bypass any stronger authentication requirements intended for administrators.

### 6.2 Administrative privileges

Thoroughly inspect the `admin_users` table and all associated application and database logic.

Verify that:

- Administrative privileges are associated with an immutable Supabase user UUID.
- Ordinary users cannot add themselves to `admin_users`.
- Ordinary users cannot modify or delete administrator records.
- Administrative privileges cannot be granted through registration metadata.
- User-editable metadata is never trusted for administrative authorisation.
- Administrator status is verified server-side.
- Removing an administrator's membership effectively revokes administrative access.
- Public password recovery cannot grant or modify administrative privileges.
- Public user registration cannot overwrite or take over an existing administrator identity.
- Account deletion cannot accidentally remove or compromise administrative identities without appropriate safeguards.

Identify every location where administrative privileges are checked.

Determine whether these checks are consistently enforced or whether alternative code paths bypass them.

### 6.3 Cloudflare Access and infrastructure

Review the available Cloudflare Access, Cloudflare Tunnel, reverse proxy and deployment configuration.

Verify whether:

- All Admin website pages are protected.
- All Admin API endpoints are protected.
- Next.js Server Actions and Route Handlers are appropriately protected.
- The Admin origin can be reached without passing Cloudflare Access.
- Alternative hostnames, ports or direct IP addresses expose the Admin application.
- Cloudflare Access identity headers can be spoofed.
- Cloudflare Access JWTs are validated where necessary.
- The Cloudflare Access identity should be matched against the authenticated Supabase administrator identity.

Pay particular attention to whether Cloudflare Access protects only the Admin website interface or also provides meaningful protection against unauthorised privileged operations.

Do not assume that Cloudflare Access automatically protects the public Supabase API.

### 6.4 Direct Supabase API access

This is one of the most important parts of the audit.

Assume that a member of the public:

- Knows our public Supabase URL.
- Knows our public or anonymous Supabase key.
- Has successfully registered an ordinary user account.
- Possesses a valid authenticated session.
- Understands our database schema.
- Can make direct requests to Supabase without using our website.

Determine what this user can actually read, create, modify and delete.

Also consider the scenario where someone obtains a valid Supabase administrator session but has not passed Cloudflare Access.

Can they perform administrative database, storage or API operations directly?

If so, document precisely which operations are possible and whether this undermines our intended security architecture.

### 6.5 Database security and RLS

Inspect all application-owned database tables and exposed schemas.

Review:

- Row Level Security policies.
- Database grants.
- Anonymous role permissions.
- Authenticated role permissions.
- Administrator permissions.
- Publicly exposed tables.
- Views and materialized views.
- RPC functions.
- SECURITY DEFINER functions.
- Function execution permissions.
- Function search paths.
- Database triggers.
- Cross-user data access.
- Unauthorised record modification.
- Unauthorised record deletion.

Identify tables that are intentionally public and distinguish them from tables that should remain private.

Verify that authenticated public users do not automatically receive access to administrative content or other users' private information.

Produce a permissions matrix covering anonymous users, ordinary authenticated users, administrators and privileged backend services.

### 6.6 Supabase Storage and media security

Review our storage buckets and media-management functionality.

Verify:

- Public versus private buckets.
- Storage object RLS policies.
- Upload permissions.
- File deletion permissions.
- File replacement permissions.
- Signed URL functionality.
- Cross-user file access.
- File type and size restrictions where applicable.
- CDN and storage credentials.
- Administrative media-management endpoints.

Consider whether ordinary authenticated users could modify or delete existing Joemore.com media assets.

Also consider the future introduction of customer-uploaded images and videos through our Studio Tool.

### 6.7 Next.js application security

Review both the Admin and public applications where available.

Inspect:

- Authentication middleware or proxy configuration.
- Server Actions.
- Route Handlers.
- API endpoints.
- Server-side authorisation.
- Client-side-only security checks.
- Session cookie configuration.
- Cookie domain scope.
- Secure, HttpOnly and SameSite attributes.
- Cross-site request forgery.
- Cross-site scripting.
- Open redirects.
- Input validation.
- Unsafe HTML rendering.
- Server-side request forgery where applicable.
- File upload functionality.
- Insecure direct object references.
- Sensitive information returned to clients.
- CORS configuration.
- Security headers.
- Accidental caching of private or authenticated responses.

Ensure that an ordinary public website session cannot unintentionally become an Admin website session through broadly scoped cookies.

Recommend independent host-scoped website sessions unless there is a compelling reason otherwise.

### 6.8 Secrets and credentials

Inspect the repository and available deployment configuration for accidentally exposed credentials.

Review:

- Supabase service-role credentials.
- Supabase secret keys.
- Database passwords.
- JWT signing secrets.
- Cloudflare credentials.
- R2 credentials.
- SMTP credentials.
- Environment variables.
- NEXT_PUBLIC environment variables.
- Docker configuration.
- GitHub Actions configuration.
- Git history where appropriate.
- Client-side JavaScript bundles.
- Source maps.
- Application logs.

Ensure privileged credentials cannot be accessed through browser-delivered code or public endpoints.

Distinguish between intentionally public Supabase keys and genuine secrets.

Never print, copy or include actual secret values in the audit documents.

If a credential exposure is discovered, record its type, location and recommended rotation procedure without reproducing the credential.

### 6.9 Dependencies and software versions

Review relevant dependency manifests, lockfiles and deployed software versions where available.

Identify:

- Known exploitable vulnerabilities.
- Outdated security-sensitive dependencies.
- Vulnerable Next.js versions.
- Vulnerable Supabase components.
- Vulnerable authentication libraries.
- Relevant Docker image vulnerabilities.

Use current, authoritative security advisories where possible.

Do not recommend updating every dependency purely because a newer version exists.

Prioritise vulnerabilities that are relevant to our actual deployment and attack surface.

### 6.10 Future commercial functionality

Our future platform will include:

- Public user accounts.
- Saved and personalised 3D scenes.
- Shareable 3D scenes.
- Downloadable software products.
- Stripe or alternative payment-provider integration.
- Product entitlements.
- Purchase history.
- Referral tracking.
- Share-to-unlock rewards.
- Customer-uploaded images and videos.

Identify architectural security considerations that we should establish now to avoid significant problems later.

Do not implement these features or create unnecessary database tables during this task.

## 7. Security testing

Do not rely exclusively on reviewing source code.

Where safe and technically possible, perform controlled tests using the following identities:

- Anonymous visitor.
- Ordinary authenticated user A.
- Ordinary authenticated user B.
- Authorised administrator.
- Authenticated administrator without Cloudflare Access.
- Cloudflare Access-approved identity without Supabase administrator privileges.
- Expired, revoked or invalid session.

Test scenarios should include:

- Attempting to access protected Admin pages.
- Attempting to access protected Admin API endpoints directly.
- Attempting to read private database records.
- Attempting to access another user's records.
- Attempting to modify administrator membership.
- Attempting to invoke privileged RPC functions.
- Attempting to modify or delete protected media assets.
- Attempting administrative operations through the public Supabase API.
- Attempting to bypass server-side authorisation.
- Attempting to reuse invalid or expired authentication sessions.
- Attempting to manipulate authentication redirect destinations.

Use an isolated local or staging environment for write operations, destructive tests and temporary accounts.

Do not create, modify or delete real production user data.

Do not brute-force authentication endpoints, trigger denial-of-service conditions, send unsolicited emails or perform intrusive production testing.

Do not weaken production security settings to facilitate testing.

If a test cannot be performed safely, document the limitation and the recommended method for verifying it later.

Clearly distinguish between:

- Verified pass.
- Verified failure.
- Static code review only.
- Unable to verify.
- Not applicable.

Never mark an untested security control as passed.

## 8. Required audit deliverables

Create the following Markdown documents inside `__security_audit/`.

### 00-SECURITY-BASELINE.md

Document:

- Current application architecture.
- Authentication architecture.
- Infrastructure and deployment architecture.
- Security boundaries and trust relationships.
- Relevant repositories and services.
- Supabase configuration.
- Database permissions matrix.
- Known assumptions and verification limitations.
- Audit date and relevant Git commit hashes.

Include Mermaid diagrams where useful.

This document should become our permanent security architecture reference.

### 01-SECURITY-AUDIT.md

Produce the full security audit report.

Begin with a concise executive summary and a table showing the number of findings at each severity level.

Assign each finding a permanent identifier, such as `SEC-001`.

For each finding, include:

- Finding ID.
- Title.
- Severity.
- Status.
- Affected application or service.
- Relevant source files and line numbers.
- Description.
- Evidence.
- Realistic attack scenario.
- Potential impact.
- Recommended remediation.
- Estimated implementation complexity.
- Whether it blocks public authentication.

Avoid vague or speculative findings without supporting evidence.

### 02-REMEDIATION-PLAN.md

Create a prioritised, actionable remediation plan grouped into:

1. Critical fixes.
2. High-priority fixes.
3. Moderate improvements.
4. Low-priority and optional improvements.

For each remediation task, include:

- Related finding IDs.
- Proposed solution.
- Affected repositories.
- Expected implementation complexity.
- Dependencies.
- Regression testing requirements.
- Whether a database migration is required.
- Whether an infrastructure change is required.

Where possible, propose the simplest effective solution that preserves our existing architecture.

### 03-SECURITY-TEST-RESULTS.md

Document:

- Tests performed.
- Testing environment.
- Identity or permission level used.
- Expected result.
- Actual result.
- Pass/fail status.
- Redacted supporting evidence.
- Tests that could not be performed.
- Reasons for verification limitations.

Include repeatable test procedures where possible so future audits can reuse them.

### 04-PUBLIC-AUTH-READINESS.md

This is the most important decision-making document.

Provide a clear recommendation using one of the following statuses:

- **GO:** Safe to proceed with public authentication development and subsequent launch, subject to testing the new implementation.
- **CONDITIONAL GO:** Public authentication development can proceed, but specific security improvements must be completed before enabling public registrations.
- **NO-GO:** Significant security vulnerabilities or unverified critical controls must be addressed first.

Explicitly answer:

1. Is our shared Supabase authentication architecture viable?
2. Is it safe to allow ordinary public users to register?
3. Can ordinary authenticated users access privileged data or functionality?
4. Can someone bypass Cloudflare Access through direct Supabase requests?
5. Can an existing administrator safely reset their password through the future public authentication system?
6. Could public OTP authentication undermine our administrator authentication requirements?
7. Should we introduce administrator MFA or stronger authentication requirements?
8. Is our existing session and cookie architecture appropriate?
9. What must be fixed before public registration is enabled?
10. What improvements can reasonably be deferred?

Provide a final launch-blocker checklist.

Unknown or unverified critical security controls must not be treated as passed.

### 05-SECURITY-CHANGELOG.md

Create a permanent security changelog that we can maintain during future development.

Record:

- Audit date.
- Audit scope.
- Relevant Git commit hashes.
- Findings discovered.
- Initial audit status.
- Subsequent remediation history.
- Retesting history.
- Accepted and deferred risks.

Use permanent finding IDs so we can track improvements over time.

## 9. Constraints

During this audit:

- Do not implement public authentication yet.
- Do not enable public registrations.
- Do not change production database schemas.
- Do not modify production RLS policies.
- Do not change Cloudflare Access configuration.
- Do not rotate credentials.
- Do not deploy application changes.
- Do not introduce breaking changes.
- Do not restructure the existing applications.
- Do not expose sensitive information in reports.
- Do not overwrite unrelated working-tree changes.
- Do not commit or push changes unless explicitly instructed.

The purpose of this task is to establish an accurate security baseline before making changes.

If you discover a critical vulnerability, clearly flag it and recommend immediate remediation or containment.

We will review the findings and then authorise a separate remediation task.

## 10. Final completion report

When finished, provide a concise report containing:

- Overall security assessment.
- Public authentication readiness status.
- Number of critical findings.
- Number of high-severity findings.
- Number of moderate findings.
- Number of low-severity findings.
- Number of informational findings.
- Number of tests passed and failed.
- Important controls that could not be verified.
- The most important vulnerabilities discovered.
- Recommended next steps.
- Links or paths to all six audit documents.

Give me a clear answer about whether we should move directly to implementing public authentication or complete a security remediation task first.

If our existing security architecture is sound, say so. Do not invent unnecessary work simply to make the audit appear more comprehensive.

Our goal is a practical, secure foundation that allows Joemore.com to evolve into a public platform with customer accounts, personalised 3D scenes, software purchases and downloadable products.
