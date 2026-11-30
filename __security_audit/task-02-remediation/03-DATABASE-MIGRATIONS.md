# Database migrations

**Two new application migrations**, in the Admin repository. They run at different points in the release. Storage manages its own internal migrations at startup. Prior scene migrations 06 and 07 belong to separate feature releases.

| Order | File to open in protected Supabase Studio → SQL Editor | Expected result |
| --- | --- | --- |
| Containment | [registration_activity.sql](../../supabase/operations/registration_activity.sql) | Read-only monthly totals. Keep the result in restricted operations records. |
| Preflight | [admin_boundary_catalog.sql](../../supabase/operations/admin_boundary_catalog.sql) | One JSON catalog document. Compare relations, forced RLS, column grants, owners, defaults, views, publication memberships, routine hashes and GoTrue session/factor columns. Check Portainer's effective exposed-schema list separately. |
| 1. Additive | [005_admin_boundary.sql](../../supabase/schemas/005_admin_boundary.sql) | Transaction commits after recognizing a supported scene contract. Creates a NOLOGIN role and scoped APIs. Existing memberships, factors and content survive. The membership foreign key protects an existing member from hard account deletion. The old application can still use its previous grants. |
| Per member | [admin_bind_identity.sql](../../supabase/operations/admin_bind_identity.sql) | Supply the existing Auth UUID and independently verified Access subject. The transaction inserts one binding. Duplicate or conflicting bindings abort. |
| After supervised setup | [admin_pin_factor.sql](../../supabase/operations/admin_pin_factor.sql) | Supply the existing UUID and the verified authenticator factor UUID confirmed with its owner. The member can now use their own TOTP at the guarded Admin. |
| 2. Cutover | [006_admin_boundary_cutover.sql](../../supabase/schemas/006_admin_boundary_cutover.sql) | Requires a live, pinned AAL2 admin or super-admin canary. Removes user and previous service-role table, column and RPC privileges on restricted resources. Checks effective role inheritance inside the transaction. |
| Acceptance | [admin_boundary_verify.sql](../../supabase/operations/admin_boundary_verify.sql) | All seven rows must read PASS. Also exercise the signed-in guarded application and the Viewer on the deployed version. |

## Catalog and rollout constraints

Run each file as the database operator, as a complete script. The two migrations hold short transactional locks and abort on failed prerequisites. Migration 005 is a one-time installation. If it already exists, inspect its definitions and the release record before attempting it. Migration 006 and the verification file can be run again after a separately approved scene change. Review all exposed views, security-definer functions and Realtime publications reported by the preflight. Any unexpected path to the protected tables, unfamiliar routine hash, missing forced RLS or unexpected role inheritance requires investigation on a restore before production.

The observed production OpenAPI document exposes one three-argument reservation, five Viewer RPCs and no receipt RPC. It establishes neither the full ACLs nor the presence of the scene dashboard. PostgreSQL fixtures covered the pre-dashboard 02/05 graph and dashboard 06 and 07. The pre-dashboard graph continues to publish and serve existing creations. Its Admin Creations operation returns unavailable until that feature is installed through its own release. For schema 06 the Admin returns the historical preview URL. Schema 07 retains short codes, dated media, preview expiration and existing links. A subsequent scene installation can regrant old functions. During that maintenance keep the affected gateway paths closed until migration 006 and the verification script pass again.

The duty of the scoped SQL role is limited to the implemented Admin operations. It cannot sign in to Postgres or bypass RLS. The Admin server supplies the actor UUID and session ID from the verified Supabase token and subject from the verified Access assertion. Scoped SQL looks up the active membership, live session and operator-pinned verified factor. Viewer retains its existing scene lifecycle and private bucket access. The Admin's R2 credentials remain server-side and distinct from its database credential.

## Recovery

An error inside a migration rolls that transaction back. Before cutover the additive objects may stay dormant. After cutover, suspend the dedicated role if the protected deployment is unhealthy, repair the guarded image, then resume and verify. These transaction files leave business data and enrolled factors intact. Use the lost-factor script for one verified individual. [Suspend role](../../supabase/operations/admin_boundary_suspend.sql) · [Resume role](../../supabase/operations/admin_boundary_resume.sql) · [Suspend lost factor](../../supabase/operations/admin_suspend_factor.sql) · [Release recovery](05-DEPLOYMENT-AND-ROLLBACK.md)
