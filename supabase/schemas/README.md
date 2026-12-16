# Admin security schema

Nothing here runs automatically. Application startup and `npm test` never apply SQL, create users, or contact a database. These files have not been executed against your Supabase instance.

## Source of truth and installation

`supabase/schemas/` is the only schema definition source. Run the numbered files **once, in order**, through Supabase Studio → SQL Editor using the trusted `postgres` database role:

1. `001_admin_users.sql` — membership table, constraints, indexes, grants, own-row SELECT policy and RLS.
2. `002_admin_access.sql` — private schema and current-identity helper.
3. `003_media_assets.sql` — managed-media metadata, protected storage identity, upload lifecycle fields, active-admin RLS, and restricted metadata-edit grants.
4. `004_photography.sql` — private photography metadata, reusable tags, albums, transactional metadata/bulk assignment and ordering RPCs, and initial admin-only read policies. The current Photography application also needs 016. Review [Photography setup](../../docs/photography-setup.md) before enabling imports.
5. `005_software_downloads.sql` adds the Software Downloads catalogue, immutable releases and private file inventory. Install this file once in the existing Admin database. It creates its own restricted `software_private` schema. The optional [Studio product seed](../seeds/software_studio_products.sql) runs separately after 005. See [Software Downloads setup](../../docs/software-downloads-setup.md).

6. `006_software_shop.sql` adds opt-in listings and the narrow, read-only storefront catalogue. Run after 005 and the optional Studio seed. The initial opt-in is limited to the production Command Center UUID. The [shop setup](../../docs/software-downloads-setup.md#enable-the-unlisted-software-shop) includes the operator check.
7. `007_software_shop_coming_soon.sql` adds the read-only browsing projection and opts in the seven existing upcoming Studio scenes on first installation. Run after 006. The purchase catalogue continues to require a verified current stable release.
8. [008_software_test_orders.sql](008_software_test_orders.sql) adds the separate test-order ledger, delivery receipts and guest entitlements. On a database with 001–007 installed, run only 008 as `postgres` in SQL Editor. Keep `software_order_private` outside the Data API's exposed schemas. The migration creates the objects and reloads the schema cache in one transaction. Run `python3 -B supabase/tests/software_test_orders.py` to exercise a disposable, socket-only PostgreSQL cluster with fixture Auth identities.
9. [009_software_test_order_lines.sql](009_software_test_order_lines.sql) adds multi-product test orders. On an existing 008 database apply only 009, once as the trusted `postgres` role. Keep `software_order_private` outside exposed schemas. Existing guest grants, delivery attempts and account claims carry over. Scalar one-line creates and reads remain compatible during deployment. Verify installation and roll out both apps before creating a multi-product order. See the [order rollout checks](../../docs/software-downloads-setup.md#install-multi-product-test-orders).
10. [010_software_stripe_checkout.sql](010_software_stripe_checkout.sql) records hosted Stripe Checkout attempts, verified payment events, sandbox transaction amounts and funds collected. Apply once after 009 with checkout disabled. Run the [read-only installation check](../tests/verify_010_software_stripe_checkout.sql) and confirm every result is true before deploying the applications.
11. Apply [011_software_order_activity.sql](011_software_order_activity.sql) once after 010 and before deploying the Admin order filter. Run the [011 verification query](../tests/verify_011_software_order_activity.sql) and confirm all six results are true. The existing Admin can continue using its original RPCs during rollout.
12. Apply [012_software_sale_alerts.sql](012_software_sale_alerts.sql) before deploying the Admin and public sale notification changes. Run the [012 verification query](../tests/verify_012_software_sale_alerts.sql) and confirm all five results are true. Each new paid live receipt creates one alert. If a sender loses its connection after contacting Pushover, an expired claim is marked `unknown` to avoid sending the same alert twice.

13. [013_software_price_tiers.sql](013_software_price_tiers.sql) provides the standalone schema and ten GBP prices for the [local price-tier review](../../docs/software-downloads-setup.md#local-price-tier-review). Apply it once in the isolated review database.
14. [014_software_price_history.sql](014_software_price_history.sql) upgrades a populated 013 pricing database. It registers the planning currencies, imports opening price versions and installs the atomic Admin write function. The [upgrade verifier](../tests/software_price_history.py) exercises the migration on disposable data.
15. [015_software_product_price_tiers.sql](015_software_product_price_tiers.sql) connects products and new order lines to the catalogue database’s active tiers and price history. Run it once in that database after 014 and approval of Tier 8 at £19.99 and US$25.99. It assigns Command Center and Gallery of You. The [disposable database rehearsal](../tests/software_product_price_tiers.py) checks reservations, tier edits and historical receipts.
16. [016_photography_library.sql](016_photography_library.sql) adds recoverable Trash, album guards, sorting and metadata review. It updates the Photography database from 004 and has no dependency on the separate software catalogue. Follow the [Photography upgrade](#photography-upgrade) below.

For an existing v0.0.1 installation, install only step 3 after review; do not rerun steps 1 and 2. The full R2 credentials, CORS, caching, cleanup, and first-upload procedure is in [Media Library setup](../../docs/media-library-setup.md). No schema file imports or mutates existing R2 objects.

Each file has its own transaction. If a file fails, roll back its transaction and investigate before continuing. The files deliberately stop on existing app objects rather than overwrite unknown definitions. Before installation, check whether `public.admin_users`, `private`, or `private.is_admin()` already exists. If `private` is shared, review it with your database administrator and adapt step 2 to reuse a safe schema or choose a dedicated name consistently; do not drop existing objects or blindly change shared grants. The application queries `public.admin_users` and does not depend on the helper schema name.

Confirm `public` is available through the Data API and `private` is **not** in the exposed schemas. No application or helper needs `private` exposed. The scripts do not modify Supabase server settings, global default privileges, other tables, or Auth configuration.

After an installation, treat numbered files as immutable history. Append reviewed, ordered SQL change files for future alterations and record which files have been applied per environment. Do not maintain a second set of divergent definitions in a migrations directory. If adopting Supabase CLI migrations later, perform a deliberate one-time baseline transition to one canonical history, rather than independently editing both directories.

## Identity and permissions

`user_id` is the primary key and references `auth.users(id)` with `ON DELETE CASCADE`: deleting an Auth user removes membership. `created_by` uses `ON DELETE SET NULL` so removing the provisioning user preserves other membership records. Role is constrained to `super_admin`, `admin`, or `editor`; active membership is required for dashboard access. All three roles are allowed into this foundation; future content operations must define their own role-specific permissions.

On `admin_users`, the `authenticated` database role has only SELECT access, limited by RLS to `auth.uid() = user_id`. This applies even to `super_admin`. An inactive member can still read their own membership, allowing the application to explain a denial. The browser cannot INSERT, UPDATE, DELETE, TRUNCATE, self-promote, or reactivate an account. The `anon` role has no table access. Table privileges and RLS are both enforced; membership checks use the ordinary session client.

`private.is_admin()` takes no arguments and checks the current request's UUID, active status and allowed role. It uses `SECURITY INVOKER`: the caller's own-row RLS already supplies the needed information, so elevated execution is unnecessary. Its empty search path and qualified references avoid name shadowing. PUBLIC and anon execution are revoked; only authenticated execution is granted. With no request identity its result is false; a direct anon call is additionally denied at the privilege layer. Keep its use in future policies restricted to `TO authenticated`.

The membership SELECT policy does **not** call the helper, so there is no recursive RLS dependency. Do not replace that policy with `is_admin()`. Neither helper nor policy reads email or user-editable account metadata. A browser cannot set PostgreSQL request claims directly: the API gateway verifies its token and supplies them. Never add an RPC that lets clients supply arbitrary request claims or execute arbitrary SQL.

For a future content table, enable RLS, set explicit grants, then use a policy such as `FOR SELECT TO authenticated USING ((SELECT private.is_admin()))`. Define each write operation separately and test it.

## Media permissions and lifecycle

`media_assets` uses this helper for active-admin SELECT and metadata UPDATE on ready rows. Only `display_name`, `description`, and `alt_text` have browser UPDATE grants. Browser roles have no INSERT, DELETE, or internal-column UPDATE privileges. Storage identifiers, original upload attributes, and attribution are immutable, including for normal privileged application updates; renaming a display name cannot alter a public URL. The table retains deletion/failure states so partial R2 failures remain traceable. Its `uploaded_by` foreign key restricts deletion of referenced Auth users instead of erasing attribution.

Internal inserts and verified lifecycle transitions use the server-only `SUPABASE_SECRET_KEY` after each endpoint verifies the Supabase session and live admin membership. This privileged client is necessary because the browser must not set storage keys, ownership, or readiness. It does not replace session authorization. No secret key is sent to the browser, and the original membership grants/policies remain unchanged. See the dedicated setup document before enabling uploads. The table supports `pending`, `completing`, `ready`, `failed`, `deleting`, `delete_failed`, and `deleted` states; application comparisons serialize conflicting transitions. Only server verification of R2 content can mark a managed upload ready.

## First administrator

1. Install both schema files as above.
2. In Studio → Authentication → Users, manually create your personal email/password account and confirm its email according to your Auth configuration. There is no registration UI in this application.
3. Copy the exact UUID from that Auth user. Do not use an email or metadata field as identity.
4. Open `supabase/bootstrap.example.sql`, replace `<YOUR_AUTH_USER_UUID>`, and run its INSERT and verification SELECT from the trusted SQL Editor. Review that only your intended account has `super_admin`. Run the INSERT once; duplicate membership intentionally fails for review.
5. Configure the application's publishable key, restart it, and sign in at `/login`. Refresh a protected page to verify server authorization.
6. Separately run the commented deactivation UPDATE for that exact UUID, then reload the dashboard. Access must be denied even while the Auth session remains valid.
7. Reactivate the same UUID with the commented reactivation UPDATE using the trusted SQL Editor; sign in again or reload as appropriate. The browser cannot perform this step.

Membership administration remains a trusted database operation in this release. Never paste an application secret key into browser code or use account metadata to grant a role.

## Repeatable verification

`supabase/tests/admin_security.sql` is a self-contained assertion suite with no testing extension dependency. **Run it manually on an isolated Supabase test database** after schema installation, as postgres. Supply two distinct, already-provisioned Auth UUIDs; the script creates no accounts or credentials. It temporarily upserts their membership rows and creates a temporary policy probe, impersonates `anon` and `authenticated`, then rolls everything back. Do not remove the final ROLLBACK or run just the setup portion. If any assertion fails, immediately ROLLBACK the aborted transaction; closing the SQL connection also rolls it back.

The suite checks RLS, grants, own-row visibility, active access for all supported roles, inactive/non-member denial, INSERT/UPDATE/DELETE denial, helper privileges, identity binding, metadata self-promotion and a future content policy. It fails rather than claiming success on unexpected results, including recursive-policy errors. SQL-editor role impersonation is available only to the trusted administrator; it is not an application API.

After step 3, [media_security.sql](../tests/media_security.sql) is a separate manual suite for an isolated test database. It checks anonymous, ordinary-user, active-member and inactive-member access; the metadata-only column grants; forbidden ownership/key/status writes; timestamp handling; and privileged-write identity constraints. It needs two existing Auth UUIDs and ends with ROLLBACK. Neither SQL suite runs as part of `npm test`, and neither has been executed against your live database.

Also manually test real Auth and HTTP behavior with the configured application: invalid credentials, expired sessions, sign out, a non-member account, deactivation/reactivation, and loss of backend connectivity. SQL assertions do not validate the API gateway, key compatibility, cookies, or browser caching. These remain unverified until your backend and credentials are available.

After step 4 and **before 016**, [photography_security.sql](../tests/photography_security.sql) checks the original RLS, grants, edit and order RPCs. The current [Photography rehearsal](../tests/photography_library.py) runs this historical suite with two disposable Auth identities, upgrades a populated schema and tests the stricter access rules and new signatures.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [function security](https://supabase.com/docs/guides/database/functions#security-definer-vs-invoker), and [PostgreSQL privileges](https://www.postgresql.org/docs/current/ddl-priv.html).

## Photography upgrade

Run `python3 -B supabase/tests/photography_library.py` from the Admin checkout with PostgreSQL utilities on PATH. The rehearsal starts a new socket-only cluster under a temporary directory, creates role and Auth stubs, installs 001–004, populates 78 synthetic records and applies 016. It verifies order across pages, timestamps, attention filters, blank-only updates, stale writes in concurrent sessions, album changes during Trash, recovery and final deletion with a linked Media record. It uses no project credentials or remote SQL. Application tests cover mocked R2.

For a separately approved rollout, take a database backup and check independent recovery options for private files first. Pause Photography writes and drain existing workers, including storage copies. In the database with 004 installed, apply only [016](016_photography_library.sql) once as `postgres`. It uses one transaction and requests a PostgREST schema cache reload. Run the [read-only verifier](../tests/verify_016_photography_library.sql) and check all eight values are true before starting the matching Admin build. Verify authenticated reads, editor denial for Trash and the recovery view before resuming writes. No earlier file needs reapplying.

All five tables retain forced RLS. The migration removes direct browser grants and read policies. The verified server uses `service_role` for all Photography access. The old unversioned bulk signature is removed. Updates and deletion claims compare the exact database `updated_at`, including fractional seconds. Album membership and cover changes advance versions of affected ready items. A trashed item retains its fingerprint, tags and membership positions, with its cover cleared. Saving a new album order places the hidden memberships after current visible items. Restoring cannot replace a newer cover or recreate a deleted album.

If installation fails, roll back the failed transaction. After commit keep 016 and its recovery records intact, pause writes and repair forward with a compatible build. An older server cannot safely interpret Trash and may expose private recovery state. Follow [Photography setup](../../docs/photography-setup.md) for per-file verification and retries. Never truncate the pending queue or drop these columns to clear an error. Rolling back application code or database metadata cannot recover purged R2 files or invalidate external caches.


## Software Downloads

For an existing Admin membership installation, run **only** `supabase/schemas/005_software_downloads.sql` using the trusted SQL Editor. Next, run `supabase/seeds/software_studio_products.sql` to add the eight Studio products. A fresh database takes 001 through 005 in the numbered order above, then the optional seed. The seed uses each unique Studio scene ID to preserve edits across reruns. It leaves pricing and releases empty.

Run the following read-only preflight in Studio before applying 005. Check the Auth and membership tables and the three Supabase roles. The five software object names should return NULL on a fresh installation of this feature. Investigate existing names or a missing prerequisite before applying the schema.

```sql
select to_regclass('public.admin_users') as membership,
       to_regclass('auth.users') as auth_users,
       to_regrole('anon') as anonymous_role,
       to_regrole('authenticated') as session_role,
       to_regrole('service_role') as admin_service;
select to_regclass('public.software_products') as products,
       to_regclass('public.software_releases') as releases,
       to_regclass('public.software_release_files') as files,
       to_regprocedure('public.software_action(text,jsonb)') as public_rpc,
       to_regnamespace('software_private') as software_schema;
```

After installation, run these read-only checks. All three tables should have RLS enabled and forced. Anonymous and authenticated roles should have no SELECT privilege. The service role should have SELECT and RPC execution. New catalogues with the optional seed should show eight Studio products, zero releases, zero files and zero current versions.

```sql
select c.relname, c.relrowsecurity, c.relforcerowsecurity,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_reads,
       has_table_privilege('authenticated', c.oid, 'SELECT') as browser_reads,
       has_table_privilege('service_role', c.oid, 'SELECT') as service_reads
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('software_products','software_releases','software_release_files')
order by c.relname;
select role_name, has_function_privilege(role_name, 'public.software_action(text,jsonb)', 'EXECUTE') as can_write
from unnest(array['anon','authenticated','service_role']) as roles(role_name);
select (select count(*) from public.software_products where studio_scene_id is not null) as studio_products,
       (select count(*) from public.software_releases) as releases,
       (select count(*) from public.software_release_files) as files,
       (select count(current_stable_release_id) from public.software_products) as current_versions;
```

The trusted Admin server validates the session, current membership, MFA and mutation origin. Its secret client reads all three tables and calls the service-only `software_action` RPC for writes. The RPC locks each product, release and file in that order. It checks the caller's expected revision, current pointer or upload lease for the relevant action. Adding, verifying or detaching a file advances the draft revision. Removing a draft's primary file makes the earliest remaining attachment primary, preserving its verified bytes. Keep `software_private` outside the exposed Data API schemas. The public invoker delegates to the service-only function there.

Future customer entitlements can refer to product UUID → release UUID → file UUID. A customer delivery service can use that chain to select verified release bytes after checking entitlement. Archive and withdrawal retain the data at those identifiers. Only a draft attachment detached by the upload lifecycle can be cleaned up.

Run `python3 -B supabase/tests/software_downloads.py` on a machine with PostgreSQL utilities on PATH. It starts and stops its own socket-only cluster in a temporary directory and installs disposable role/Auth stubs. It exercises the actual schema, seed and RPCs, with simultaneous database sessions for lifecycle races. HTTP identity, deployed credentials and private R2 signatures require the separate app/storage checks.
