# Cut over Studio creation links and Storage folders

This is an operator-run production procedure. Studio, Viewer and Admin must use the same Supabase project. The target is `https://api-supabase.joemore.com` and the private bucket is `s2v__creation_media`. Existing test shares and their media are disposable. A new creation receives a 16-character code, a pinned scene edition and a 48-hour default deadline. Its first database reservation fixes the UTC Storage folder.

## 1. Identify the installation, record the rollback point, and pause

1. On the Docker host, identify the Viewer, Studio, Admin and ingress containers. Read the currently running image identities and save the output in the change record. Substitute the actual container names in these commands. Use the Supabase project SQL Editor as the role that owns the installed sharing functions, or set `PGSERVICE` to a matching libpq service and use `psql -X -v ON_ERROR_STOP=1` in the commands below. Keep credentials in your server secret store or protected pgpass file.

   ```sh
   docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
   for svc in "$VIEWER_CONTAINER" "$ADMIN_CONTAINER" "$STUDIO_CONTAINER"; do
     docker inspect --format '{{.Name}} {{.Config.Image}} {{.Image}}' "$svc"
     image_id=$(docker inspect --format '{{.Image}}' "$svc")
     docker image inspect --format '{{join .RepoDigests " "}}' "$image_id"
   done
   docker exec "$VIEWER_CONTAINER" node -e 'console.log(new URL(process.env.S2V_SUPABASE_URL).origin)'
   docker exec "$ADMIN_CONTAINER" node -e 'if(process.env.NEXT_PUBLIC_SUPABASE_URL) console.log(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin)'
   ```

   Admin can embed its public URL during the build. If the runtime variable is absent, check the production Actions build setting. In Supabase Studio, select the matching project, then run these read-only checks. Use the database owner shown as `sharing_owner` for the migration, or a database administrator able to alter its functions and tables. The disposable rehearsal used `supabase_admin`. Keep the counts for comparison with the post-clear counts.

   ```sql
   select current_database(), current_user;
   select pg_get_userbyid(p.proowner) as sharing_owner,
          obj_description(p.oid,'pg_proc') as reservation_version
   from pg_proc p where p.oid=to_regprocedure('public.s2v__creation_begin(jsonb,text,jsonb)');
   select obj_description(to_regprocedure('public.s2v__creation_resolve(text)'),'pg_proc') as resolver_version;
   select id, public, file_size_limit, allowed_mime_types,
          coalesce(to_jsonb(b)->>'versioning_status','DISABLED') as versioning
   from storage.buckets b where id='s2v__creation_media';
   select state,count(*) from s2v__private.s2v__creations group by state order by state;
   select count(*) as creations from s2v__private.s2v__creations;
   select count(*) as inventory_files from s2v__private.s2v__creation_files;
   select count(*) as actual_objects from storage.objects where bucket_id='s2v__creation_media';
   do $$
   declare grants bigint := 0;
   begin
     if to_regclass('s2v__private.s2v__admin_previews') is not null then
       execute 'select count(*) from s2v__private.s2v__admin_previews' into grants;
     end if;
     raise notice 'Admin preview grants before cutover: %', grants;
   end $$;
   ```

   Expect one private bucket with versioning disabled. The expected reservation marker is `s2v__ creation begin, capacity v2`. The expected resolver marker is `s2v__ creation resolver with admin previews, installation v3`. If 06 has never shipped, the resolver still has the v1 marker and the preview grant count is zero. Install the missing prerequisites in step 3. If the short-code v4 resolver marker already exists, stop here and use the read-only 07 verifier.

2. Record the three immutable image digests before clearing data. In Portainer, pin the existing images or temporarily suspend Watchtower updates for these services. Keep a reviewed database backup and the current bucket backup if restoration of old links is required. Restoring images alone cannot recover deleted files. Before the destructive step, cancelling the cutover only requires removing the temporary gates.

3. In **Nginx Proxy Manager → Proxy Hosts → 3d-scenes.joemore.com → Advanced**, preserve existing directives and add the following server-level rule. Save the host. Apply it at every ingress replica. Restrict direct access to the mapped Viewer port to the ingress and operators. In Admin, pause creation preview/expiry requests during the window by stopping the Admin container after outstanding edits finish.

   ```nginx
   if ($uri ~ ^/api/previews(/tickets)?/?$) { return 503; }
   ```

   From a public client, both commands must report 503. They send no ticket or upload bytes.

   ```sh
   for p in /api/previews/tickets /api/previews; do
     curl -sS -o /dev/null -w '%{http_code}\n' -X POST "https://3d-scenes.joemore.com$p"
   done
   ```

4. Let requests accepted before the ingress reload finish. On the Docker host, wait for the old ingress workers marked **shutting down** to exit. In the Viewer container, check the staged upload directories. The receiver creates a directory for each accepted upload and removes it after validation, Storage writes, and publication finish. Investigate any abandoned directory before treating it as idle.

   ```sh
   docker top "$INGRESS_CONTAINER" -eo pid,args | grep '[w]orker process is shutting down'
   docker exec "$VIEWER_CONTAINER" sh -c 'find "${PREVIEW_STORAGE_DIR:-/tmp/joemore-previews}" -maxdepth 1 -type d -name "upload-*" -print'
   ```

   Once ingress has drained and no active uploads remain, stop every old Viewer replica to stop its cleanup worker. Keep the outer write gate active across container replacements. Recheck the SQL counts. The absence of staging database rows by itself does not establish that uploads have finished.

## 2. Destructive step — remove only creation test data

Run from the reviewed Admin checkout with Node 22+ and the existing Viewer server variables `S2V_SUPABASE_URL` and `S2V_SUPABASE_SECRET_KEY` supplied through your secret manager. The first command is read-only. Compare its total with `actual_objects` from step 1. The helper fixes the bucket name, checks the target and private flag, recursively lists folders in sorted pages, and enumerates every key before it starts deleting. Orphaned objects are included.

```sh
node scripts/creations-bucket-cutover.mjs
node scripts/creations-bucket-cutover.mjs --delete
node scripts/creations-bucket-cutover.mjs
```

Continue only when both the Storage API and the SQL catalog report zero objects. A partial Storage deletion can be retried while writes remain paused. Never delete from `storage.objects` with SQL. In the project SQL Editor, run this transaction in full. It removes creation parents and their dependent inventory and preview grants. The bucket, policies, functions, and Admin memberships stay installed.

```sql
begin;
select pg_advisory_xact_lock(hashtext('s2v__creation_begin'));
lock table s2v__private.s2v__creations in access exclusive mode;
do $$
begin
  if not exists (select from storage.buckets b where b.id='s2v__creation_media' and not b.public
                 and coalesce(to_jsonb(b)->>'versioning_status','DISABLED') = 'DISABLED')
     or exists (select from storage.objects where bucket_id='s2v__creation_media') then
    raise exception 'Expected the empty private creations bucket';
  end if;
end $$;
delete from s2v__private.s2v__creations;
commit;
```

Repeat the preflight counts. Creation parents, delivery inventory, preview grants and actual objects must all read zero before migration. Record that result to distinguish the later smoke-test creation from the old fixtures.

## 3. Apply SQL and deploy the matching images

1. From the Admin checkout use the SQL Editor **Run** action on each whole file, or use the commands below. For fresh databases, first install Admin 001/002 and the original sharing 01–04 setup and private bucket. On an existing installation, run only the missing 05/06 prerequisites. Migration 07 checks their markers and refuses nonempty inventory or Storage.

   ```sh
   schemas=supabase/schemas/studio-to-viewer-3d-scenes
   # Only for an installation missing the respective upgrade:
   # psql -X -v ON_ERROR_STOP=1 -f "$schemas/05_capacity_rpc.sql"
   # psql -X -v ON_ERROR_STOP=1 -f "$schemas/06_creations_dashboard.sql"
   psql -X -v ON_ERROR_STOP=1 -f "$schemas/07_short_links_dated_storage.sql"
   psql -X -v ON_ERROR_STOP=1 -f "$schemas/07_verify.sql"
   ```

   Expect nine PASS rows. The migration reloads the PostgREST schema cache. Keep the private schema outside PostgREST's exposed schemas. No new secret or bucket is needed.

2. Promote the reviewed commits to the three `prod` branches in this order. Studio development used `local/s2v-release`; Viewer and Admin development used their regular `prod` checkouts. Review and commit the intended files before promotion, including the prior Admin dashboard and 05/06 if still uncommitted. Leave unrelated working-tree edits out of those commits.

   | Order | Regular checkout | Command from that checkout | GHCR image |
   | --- | --- | --- | --- |
   | 1 | `3d-scenes-demo-tool` | `git push origin HEAD:refs/heads/prod` | `ghcr.io/joemore/3d-scenes-demo-tool` |
   | 2 | `admin.joemore.com` | `git push origin HEAD:refs/heads/prod` | `ghcr.io/joemore/admin-joemore-com` |
   | 3 | `joemore.com` | `git push origin HEAD:refs/heads/prod` | `ghcr.io/joemore/joemore-com` |

   Finish each deployment before moving to the next. In **GitHub → Actions**, verify the production workflow succeeded for the SHA from `git rev-parse HEAD`. It publishes both a SHA tag and a moving `prod` tag. In Portainer's stack editor or container **Duplicate/Edit**, select the matching image with its full SHA tag, enable pulling the image, preserve the current mounts/network/environment, and redeploy. Verify the running image identity using step 1. GHCR publication and replacement of the running container are separate operations.

3. Keep the existing Viewer Supabase settings, retry secret, and production origin `https://3d-scenes.joemore.com`. Admin defaults to that Viewer origin; an existing `PREVIEW_PUBLIC_BASE_URL` must agree. Confirm Studio's public preview endpoint resolves to `https://3d-scenes.joemore.com/api/previews`. At Cloudflare bypass caching for root creation queries, personalized scene documents, and `/api/previews/*`. At ingress and any request analytics, omit query strings and referrers and redact private media/descriptor paths. The Viewer image applies these rules to its own Nginx logs. Verify this with a synthetic code before distributing links.

## 4. Smoke-test, then reopen

1. Keep the public gate closed. Give the operator an exception at the ingress using their verified source IP. In Proxy Manager's temporary rule, replace the unconditional gate with the following, substituting the operator's actual address. Use this only when the ingress reconstructs client addresses from trusted upstreams. Confirm an unapproved client still gets 503. If that facility is unavailable, use a private operator ingress restricted by firewall with the same Viewer hostname.

   ```nginx
   set $s2v_gated_uri $uri;
   if ($remote_addr = 192.0.2.1) { set $s2v_gated_uri ""; }
   if ($s2v_gated_uri ~ ^/api/previews(/tickets)?/?$) { return 503; }
   ```

2. In Studio, personalize a Gallery frame with a sample photo and caption. Select **Create 48-hour link** and **Copy link**. The clipboard must contain only the Viewer root and `?c=` followed by 16 lowercase letters/digits. Open it in a second browser profile and check the photograph and caption in the 3D scene. In Admin, open the matching new row with **Open preview** and check the same content. The Admin code should differ. Keep codes out of screenshots, tickets and logs.
3. In the SQL Editor, verify that the new reservation date agrees with the objects actually stored. The query returns paths and no credentials.

   ```sql
   select c.id, c.staged_at at time zone 'UTC' as staged_utc, c.expires_at,
          f.object_key, o.id is not null as stored,
          f.object_key = to_char(c.staged_at at time zone 'UTC','YYYYMMDD')
              || '/' || c.id::text || '/' || f.delivery_name as correct_key
   from s2v__private.s2v__creations c
   join s2v__private.s2v__creation_files f on f.creation_id=c.id
   left join storage.objects o on o.bucket_id='s2v__creation_media' and o.name=f.object_key
   order by c.staged_at desc,f.delivery_name;
   ```

4. Confirm the earlier zero counts are in the change record, the new Gallery files are present with `stored` and `correct_key` true, and all nine 07 verification rows pass. Remove the temporary ingress rule and operator exception, restore the intended image-update policy and confirm Studio can issue a normal ticket. The folder's date is for organization. Cleanup still uses each creation's actual expiry and lease.

## Rollback

If 07 aborts, its transaction restores the prior schema automatically. Keep the write gate active and correct the reported prerequisite or inventory issue. Files already removed in step 2 remain deleted.

After 07 commits, a return to 06 requires the old application images **and** the old database contract. Gate and drain as in step 1. Rolling back after anyone has created a short link discards that creation and invalidates its visitor and Admin links. Preserve any required data separately before choosing that rollback. On version 07, count grants with `select access_kind, count(*) from s2v__private.s2v__creation_codes group by access_kind;`. Empty the private bucket and clear creation parents as in step 2. Confirm the grant count query returns zero rows. Check `select max(discard_after) from s2v__private.s2v__retired_attempts;` and allow any live replay-protection window to finish. Apply the rollback and verify the previous schema.

```sh
schemas=supabase/schemas/studio-to-viewer-3d-scenes
psql -X -v ON_ERROR_STOP=1 -f "$schemas/rollback/07_to_06.sql"
psql -X -v ON_ERROR_STOP=1 -f "$schemas/04_verify.sql"
```

In Portainer restore the three recorded image digests. To prevent old encrypted tickets from republishing cleared data, allow the full 40-minute issuance window to elapse after closing the gate, or rotate the Viewer retry secret across all replicas before reopening. Verify the previous Studio/Viewer publication flow through the operator exception, then reopen. Restoring previously deleted assets and their original hashes would require the corresponding pre-clear backup.
