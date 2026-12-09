# Software Downloads

The Admin library lives at `/software`. A product can have multiple releases, and each release can have several private downloads. Publishing makes a release available inside Admin. Selecting its current stable version is a separate action.

## Local price-tier review

Open **Price tiers** from the Admin dashboard or Software Downloads. The one-time [price-tier SQL](../supabase/schemas/013_software_price_tiers.sql) seeds the ten GBP tiers and creates the tables for optional regional prices and dated ECB observations.

When Admin uses a shared sign-in project, point only the pricing tool at an isolated local Supabase project. In Admin’s untracked `.env.development.local`, set `PRICE_TIER_REVIEW_URL` to its `http://127.0.0.1:<port>` API origin and `PRICE_TIER_REVIEW_SERVICE_KEY` to that local project’s server-only key. Start Admin with `npm run dev -- --port 3001` and open `/software/price-tiers`. The ordinary Admin session and membership checks apply to every pricing request.

On a populated 013 database, apply [014_software_price_history.sql](../supabase/schemas/014_software_price_history.sql) once. Its opening entries record each GBP and saved regional amount observed during the upgrade, including archived tiers. Changes before that point are unknown. Each subsequent manual price decision carries an immutable UUID and the verified Admin user's ID. The **History** tab in the tier editor lists those decisions alongside tier activity and currency availability changes.

GBP is the permanent reference. Use the currency controls to show or hide planning currencies such as CNY. Saved amounts, FX baselines and history survive hiding a currency. JPY stores whole yen. The other initial currencies use two decimal places.

Run `python3 -B supabase/tests/software_price_history.py` to verify a populated 013 upgrade, atomic writes, history and access controls in a disposable database. Run `npm test` for decimal parsing, FX and margin calculations.

### Future order-line attribution

When product assignment is implemented, the server should resolve the assigned tier and currency inside the existing reservation transaction in `software_order_private.stripe_reserve`. Lock the tier using the same locking order as the pricing writer. Select the latest monetary history event for that tier and currency by descending `sequence`. A clear event or absent amount makes the price unavailable. Check the selected event’s `new_amount_minor` against the current price and validate the customer’s quoted amount, currency and price-version ID.

Store the tier UUID and immutable `software_price_history.id` on each reserved line in `stripe_attempts.lines` alongside its unit amount, currency and quantity. Carry those same identifiers and the reserved monetary snapshot into the paid order line on payment confirmation. Idempotent retries must reuse the reservation. An intervening price edit, currency change or archive must leave an existing reservation attributable to its original version. Retain both identifiers as nullable for earlier orders and continue to render their invoices from the recorded amounts. A matching price or timestamp cannot establish a historical assignment.

## Install the catalogue

For production, open [JoeMore Supabase Studio](https://studio-supabase.joemore.com), choose **SQL Editor**, and use the `postgres` role. Check that the address bar shows `studio-supabase.joemore.com`. This is the Studio for the Admin API at `api-supabase.joemore.com`. On an existing Admin installation, run these files in order.

1. Run `supabase/schemas/005_software_downloads.sql` **once**. It creates its own restricted `software_private` schema. The catalogue can be installed independently of Media, Photography and the shared `private` schema. For a fresh installation of the full Admin app, follow the [numbered installation order](../supabase/schemas/README.md).
2. Run `supabase/seeds/software_studio_products.sql` to add the eight public Studio products. This optional seed can run again. Matching the stable scene ID preserves edited titles, slugs, covers and prices. The seed creates catalogue metadata only.

Before step 1, run this read-only check. An existing Admin project should have the membership and Auth tables. The five software entries should be null before the first successful install. If membership is missing, confirm you selected the project used by Admin before setting up its membership foundation.

```sql
select to_regclass('public.admin_users') as membership,
       to_regclass('auth.users') as auth_users,
       to_regnamespace('software_private') as software_schema,
       to_regclass('public.software_products') as products,
       to_regclass('public.software_releases') as releases,
       to_regclass('public.software_release_files') as files,
       to_regprocedure('public.software_action(text,jsonb)') as action;
```

If an earlier copy of 005 reported `3F000: schema "private" does not exist`, the error aborted the transaction. If the SQL session still reports an aborted transaction, issue `ROLLBACK;` in that session. After the preflight confirms the software objects are absent, open the updated file and run it in full, then run the seed. If 005 previously succeeded, keep that installation and its existing routines.

If 005 reports `42P06` for `software_private`, check the Studio hostname first. The 3D Names Studio at `studio-supabase.3dnames.co` serves a separate database. Run the preflight above in JoeMore Studio. With both prerequisites present and all five software entries null, run 005. If the catalogue tables and RPC already exist, verify their grants and RLS with the checks below before running the seed. If only some objects exist, preserve them and review the preflight results before continuing.

After both steps, run these read-only checks. A fresh seed yields eight Studio products, zero releases and zero files. RLS should be enabled on all three tables. The browser grants below should be false and the service grant true. Keep `software_private` outside the Data API exposed schemas. If the Data API has a stale schema cache, use its normal schema reload procedure.

```sql
select count(*) filter (where studio_scene_id is not null) as studio_products,
       (select count(*) from public.software_releases) as releases,
       (select count(*) from public.software_release_files) as files
from public.software_products;
select relname, relrowsecurity from pg_class
where oid in ('public.software_products'::regclass,'public.software_releases'::regclass,
              'public.software_release_files'::regclass);
select has_table_privilege('anon','public.software_products','select') as anonymous_read,
       has_table_privilege('authenticated','public.software_release_files','select') as browser_file_read,
       has_function_privilege('authenticated','public.software_action(text,jsonb)','execute') as browser_write,
       has_function_privilege('service_role','public.software_action(text,jsonb)','execute') as service_write;
```

## Enable the unlisted software shop

Use the `postgres` role in JoeMore Supabase Studio. On an existing catalogue with 006 installed, run only **[supabase/schemas/007_software_shop_coming_soon.sql](../supabase/schemas/007_software_shop_coming_soon.sql)**. If only 005 is installed, run [006_software_shop.sql](../supabase/schemas/006_software_shop.sql) followed by 007. On a fresh catalogue, install 005, run the optional Studio product seed, then run 006 and 007. Apply the SQL before deploying the updated public site and Admin.

006 includes the production Command Center UUID, `825d1e85-df61-4575-9d91-27c7be05e589`. The Studio seed generates fresh UUIDs on other installations. On its first run, 007 opts in the seven remaining known Studio scene IDs that are unarchived, have an eligible slug and have never published a stable release. Each file preserves later editorial choices on rerun and requests a PostgREST schema cache reload.

In **Software → Details**, select **Include in software shop** and save. The shop is accessible by direct link. A listed upcoming product can show its public description, cover and approved demo or Studio link. Its price, version, file size and compatibility remain private during this stage. Creating a draft or publishing a first stable release leaves the product marked **Coming soon**. Selecting **Make current stable** makes the product available with its verified primary download details. Clearing its price and currency shows pricing as pending. Archiving, unlisting, or withdrawing the current stable release removes the product from public browsing and cart refresh. A later published stable can return an included product to the shop when selected as current.

Review customer-facing compatibility when changing the current stable release. Listed products require a unique slug other than `cart` or `checkout`. The projections serve Studio artwork and Viewer/Studio links from their JoeMore origins, plus public image assets under `https://cdn.joemore.com/u/`. Unsupported URLs are omitted.

The public site uses the JoeMore publishable key. `public.software_shop_browse` serves available products and previews. `public.software_shop_catalogue` serves cart and order review and contains only included, unarchived products with their own published current stable and a verified primary file. Keep `software_private` outside the exposed API schemas. The service-only Details editor saves listing choices alongside metadata under the product's expected revision.

In the SQL Editor, verify the two public results.

```sql
begin;
set local role anon;
select slug, availability, stable_version, size_bytes from public.software_shop_browse order by slug;
select slug, price_minor, currency, stable_version, size_bytes from public.software_shop_catalogue order by slug;
rollback;
```

With all eight Studio products included, unarchived and the other seven still upcoming, a draft-only Command Center yields eight Coming soon listings and an empty purchase catalogue. If its verified version `1.0.0` is current, the browse result contains one available Command Center (175,487,466 bytes) and seven Coming soon listings. Check the query results for the state in this installation. Run `python3 -B supabase/tests/software_shop.py` to exercise both projections and grants, listing and removal, draft preparation, first publication, promotion to current stable and withdrawal against disposable PostgreSQL clusters.

## Configure private R2

1. Create `joemore-com-software-downloads` in the Cloudflare R2 account used by Admin. Disable the public r2.dev URL and leave Custom Domains empty. Release bytes belong only in this bucket. Cover artwork can use a public Studio or CDN image URL.
2. Create a separate R2 **Object Read & Write** API credential restricted to this single bucket. Supply these runtime values to the Admin server: `R2_ACCOUNT_ID`, `R2_SOFTWARE_BUCKET=joemore-com-software-downloads`, `R2_SOFTWARE_ACCESS_KEY_ID`, and `R2_SOFTWARE_SECRET_ACCESS_KEY`. The Media and Photography bucket names, including their configured overrides, are rejected. Keep Media/Photography credentials separate. Existing file records are bound to their original account, bucket and object key. If configuration changes accidentally, restore the original account and bucket to download or clean up their files.
3. Retain the current public Supabase URL/publishable key and server-only `SUPABASE_SECRET_KEY`. The server checks the session, live membership, Cloudflare Access and the existing MFA policy before servicing catalogue requests. No private setting needs a `NEXT_PUBLIC_` prefix.
4. Apply the CORS policy below to the **software** bucket. The example uses the deployed Admin origin. For development, add the exact loopback origin and port you actually use to a disposable bucket’s rule. CORS authorizes browser transport. Objects still require a signed request. [Cloudflare R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)
5. Restart Admin after changing runtime secrets. Open Software Downloads. The catalogue identifies missing storage settings, so metadata editing can proceed separately from upload setup.

```json
[{
  "AllowedOrigins": ["https://admin-jg.joemore.com"],
  "AllowedMethods": ["PUT","GET","HEAD"],
  "AllowedHeaders": ["content-type","content-disposition","cache-control","if-none-match","x-amz-meta-asset-id","range"],
  "ExposeHeaders": ["ETag","Content-Length","Content-Range","Accept-Ranges","Content-Disposition"],
  "MaxAgeSeconds": 600
}]
```

## First private rehearsal

1. Open `/software`, select **Command Center**, then **Add release**. Choose a small valid customer ZIP prepared for version `0.0.1`. Leave **Pre-release** selected and choose **Save draft**. Advanced file options allow a second variant or platform download.
2. Wait for **Verified**. The browser hashes your selected ZIP in bounded chunks. Admin independently streams the stored ZIP through SHA-256 and marks it verified only when the two full-file digests match. Choose **Test download** and compare `shasum -a 256` on the original and downloaded files. Verify the browser’s filename. An interrupted completion or verification can be retried from the draft. A failed part can be retried while the source file is selected.
3. Choose **Publish** to record the pre-release for internal testing. The current stable version stays empty. For a deliberately prepared stable package, add its own version, select **Stable**, verify the files, publish, then choose **Make current stable**. Exactly one file must be primary. Restoring an older published stable uses the same action. Withdrawing the current release clears the pointer.
4. A signed download is a bearer URL valid for five minutes. Admin signs it on demand with the customer filename and private cache settings. Published file memberships, versions and bytes are immutable. Upload a new version when replacing a binary. Archive a product in Details to retain its history.
5. For Command Center’s recorded candidate, use the filename `command-center-v0.0.2-product.zip` and version **0.0.2**. The release matrix records 175,928,131 bytes and SHA-256 `d82c1fc9c4b7458d0d49d51dd38ce73bb4a5ead54bed15e8ef9a1bf3a94e25e9`. Use this candidate only for a private rehearsal. Its sample assets and redistribution terms await owner review.

The transfer limit is 2 GiB per ZIP. Above 64 MiB the browser sends 16 MiB parts directly to R2. ZIP is the initial allowed file format for every product type, including desktop apps. Future installer formats require an explicit allowlist and verifier change. The catalogue cleanup action aborts stale multipart sessions and removes expired, ownership-checked draft objects after their signed write permissions expire. Retain the bucket’s abort-incomplete-multipart lifecycle rule for interrupted provider operations.

## Author a customer ZIP

Copy [the offline start page](start-here.html) to the root of a new bundle as `start-here.html`. Replace the example name, version, first successful action and links with the actual product’s values. Extract and open the finished ZIP offline to test the relative links.

| Path | Contents |
| --- | --- |
| `blender-files/` | Editable .blend, linked scripts, textures and dependencies with relative paths preserved |
| `website-nextjs/` | Runnable source, lockfile, setup example and dev/build/start instructions |
| `docs/` | Setup, personalisation, compatibility, licences and attribution. Place supplied prompts in `docs/ai-prompts/`. |
| `tools/` | Optional offline helpers such as a photo organiser with sample images |

Include only what the product needs. A birthday template might include replacement-photo instructions and an organiser. A 3DNames style might contain a single editable scene and its textures. A Next.js template can ship the site and prompts. Customer ZIPs with an existing layout remain valid and uploads preserve every byte. Studio personalisation exports contain the user’s edits and serve a different purpose from native customer bundles.

## Local and live verification

Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. Run `python3 supabase/tests/software_downloads.py` for the SQL integration suite. It creates a fresh PostgreSQL database with local Auth-role fixtures. Run `npm run test:software-smoke` against a configured local Admin server to check anonymous denial. Set `SOFTWARE_SMOKE_BASE_URL` if the port differs from 3000. For the optional private Command Center fixture, set `SOFTWARE_REHEARSAL_ZIP` to the exact candidate’s absolute path when running `npm test`. After live setup, check a signed-in upload, actual R2 CORS and multipart retry, checksum and attachment filename, denied access with a non-member account, and the absence of any public bucket domain. Use an authorised session on the deployed Admin origin to confirm Access and MFA.

**Local rehearsal, 7 December 2026.** The SQL suite ran against disposable PostgreSQL 16.15. A desktop and mobile Chrome rehearsal used real PostgREST 16.7 and the Admin pages, with simulated Auth and private object storage. It verified the actual browser attachment filename and downloaded bytes, stable publication and withdrawal, and a standalone Blender product with two files. The storage suite exercised a failed multipart part, interrupted completion, independent verification retry, and the 175,928,131-byte Command Center candidate. All rehearsal artefacts stayed local.

## Guest test orders

After the shop migrations through 007, apply [008_software_test_orders.sql](../supabase/schemas/008_software_test_orders.sql) once in JoeMore Studio. Open **Software Downloads → Orders → Create test order** to send a guest the current priced, verified software release. Each test line pins the product, release and file UUIDs. Order details show delivery, account claim and access status, with actions to resend or revoke.

Use **Local email capture** to inspect a message in Mailpit. For your own inbox, select the Resend transport in Admin's server environment and enter your email in the order form. The complete localhost setup, manual send steps and test results are in the public checkout's `docs/software-shop/guest-orders.md`.

## Install multi-product test orders

Apply [009_software_test_order_lines.sql](../supabase/schemas/009_software_test_order_lines.sql) once in the JoeMore Studio SQL Editor as `postgres` after 008. The migration uses one transaction. It moves the entitlement’s foreign key to the order header and adds permanent IDs and ordering to the existing line snapshots. Each order retains its entitlement, delivery history and guest sessions. The public and Admin RPC names and their one-line fields remain available to running 008 clients.

Check the installed revision without selecting customer records.

```sql
select to_regprocedure('software_order_private.order_payload(uuid,boolean)') is not null as migration_009_installed,
  exists (select from information_schema.columns where table_schema='software_order_private'
          and table_name='test_order_lines' and column_name='line_id') as stable_line_ids,
  has_function_privilege('anon','public.software_test_order_admin(text,jsonb)','execute') as anonymous_can_manage;
```

Expect `true, true, false`. The migration requests a PostgREST schema reload. Verify an existing one-line order, then deploy the public site followed by Admin and confirm each running application serves the updated flow. If deployment fails, keep using single-line orders until both sites are current. Keep the installed 009 schema in place.

In **Orders → Create test order**, choose the first product and quantity, then use **Add item** for another product. The form displays each subtotal, totals by currency, and zero charged. One submission creates one order and one email. Quantity counts project licences and each product has one download. **Resend email** rotates the guest link for the whole order. **Revoke test access** stops further downloads for all lines.
