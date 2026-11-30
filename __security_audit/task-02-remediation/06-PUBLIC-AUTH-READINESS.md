# Public authentication readiness

**November 30, 2026 · Task 03 against the shared backend: NO-GO. Production registration: NO-GO.**

Local implementations and rehearsals cover SEC-001, SEC-002 and SEC-003. **0 of 3 P1 findings are verified resolved in production.** The public settings endpoint still reports open signup, the new grants have not been applied, and the existing operator has not yet completed protected enrollment and re-entry. No owner risk acceptance or production authorization is assumed.

| Decision gate | Evidence required to change it |
| --- | --- |
| Task 03 development using the shared backend | Closed signup verified at production; aggregate activity reviewed; actual Access application and origin verified; live catalog matched; existing operator safely enrolled and pinned; cutover applied, seven SQL checks pass; signed-in and denial tests at the real boundary. Record digests and sanitized results. |
| Enabling production registration | Complete Task 03 and Task 04 with real email configuration, rate limits, recovery, OTP single-use/expiry, anti-enumeration, redirect allowlists and session/logout handling. Prove isolation between ordinary A/B users and Admin. Verify privacy at CDN, proxy, application and analytics; patched Storage/Admin images; appropriate handling of historical credentials and data. Explicit operator approval to reopen signup is last. |

The future public UI should update the existing Auth UUID and leave its Admin membership and enrolled factor intact. On GoTrue 2.197.0 the recovery email creates an AAL1 session. For an administrator with an enrolled factor, challenge their **existing TOTP on the public recovery session before updating the password**. A new identity, new member row, operator-side password override or replacement factor would break that contract. The independent Admin origin then requires its own Access identity and pinned AAL2 session. A six-digit email OTP provides ordinary public access only. Guard any future hard- or soft-delete feature before invoking Auth administration for a member. [GoTrue password-change behavior](https://github.com/supabase/auth/blob/v2.197.0/internal/api/user.go) · [Fixture test results](04-REGRESSION-TEST-RESULTS.md)

Registration should already be contained until Task 04. Complete the immediate operator action even if development is postponed. Isolated fixture work can continue without connecting Task 03 to the shared backend. [Operator checklist](02-MANUAL-OPERATOR-CHECKLIST.md)
