"""SEC-002/003. No connection argument; every scenario gets a fresh local socket-only cluster."""
import json

from creations_dashboard import FILES, MANIFEST, SCENES, SCHEMAS, VISITOR, digest, disposable_database
from short_links_dated_storage import reservation, ticket

OPS = SCHEMAS.parent / "operations"
PREPARE = (SCHEMAS / "005_admin_boundary.sql").read_text()
CUTOVER = (SCHEMAS / "006_admin_boundary_cutover.sql").read_text()
MEMBERS = ("editor", "admin", "super_admin", "inactive", "ordinary_a", "ordinary_b")
FIXTURES = {name: tuple(f"00000000-0000-4000-800{n}-{i:012d}" for n in range(3))
            for i, name in enumerate(MEMBERS, 1)}


def setup(db, version):
    db.sql("""create role anon; create role authenticated; create role service_role bypassrls;
        create role authenticator noinherit; create role vendor_fixture;
        create schema auth; create table auth.users (id uuid primary key);
        create function auth.jwt() returns jsonb language sql stable as
          $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
        create function auth.uid() returns uuid language sql stable as
          $$ select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid $$;
        grant usage on schema auth to authenticated;
        create table auth.sessions(id uuid primary key,user_id uuid,aal text,factor_id uuid,not_after timestamptz);
        create table auth.mfa_factors(id uuid primary key,user_id uuid,factor_type text,status text);
        create schema storage;
        create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
        create table storage.objects(bucket_id text,name text,metadata jsonb);
        alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
        grant usage on schema storage to service_role; grant select on all tables in schema storage to service_role;
        insert into storage.buckets values ('s2v__creation_media','s2v__creation_media',false,33554432,array['image/webp','video/webm','video/mp4']);
        alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
        alter default privileges in schema public grant all on functions to anon,authenticated,service_role,vendor_fixture""")
    for path in sorted(SCHEMAS.glob("00[1-4]_*.sql")):
        db.sql(path.read_text())
    for name in ("01_schema", "02_lifecycle", "03_storage_guard", "05_capacity_rpc",
                 "06_creations_dashboard", "07_short_links_dated_storage"):
        if int(name[:2]) > version and name != "03_storage_guard":
            break
        db.sql((SCENES / (name + ".sql")).read_text())
    for name, (uid, sid, fid) in FIXTURES.items():
        db.sql(f"insert into auth.users values ('{uid}'); insert into auth.sessions values ('{sid}','{uid}','aal1',null,null);"
               f"insert into auth.mfa_factors values ('{fid}','{uid}','totp','verified')")
        if not name.startswith("ordinary"):
            role = name if name != "inactive" else "admin"
            db.sql(f"insert into public.admin_users(user_id,role,is_active) values ('{uid}','{role}',{name!='inactive'})")
    if version == 6:
        for path in sorted((SCHEMAS.parent / "tests").glob("*_security.sql")):
            suite = path.read_text().replace("<EXISTING_AUTH_USER_UUID_1>",FIXTURES["admin"][0])
            suite = suite.replace("<EXISTING_AUTH_USER_UUID_2>",FIXTURES["ordinary_b"][0])
            db.sql(suite)
            print(f"PASS historical schema contract {path.name}", flush=True)
    db.sql("begin; alter function public.s2v__creation_resolve(text) rename to unknown_resolver;" + PREPARE,
           "Unknown Viewer resolver")
    db.sql((OPS / "admin_boundary_catalog.sql").read_text())
    db.sql("alter default privileges in schema private grant all on functions to vendor_fixture;"
           "alter default privileges in schema private grant all on tables to vendor_fixture")
    db.sql(PREPARE)
    assert db.sql("select has_function_privilege('vendor_fixture','public.admin_session_context(uuid,uuid,text)','execute')") == "f"
    assert db.sql("select has_function_privilege('vendor_fixture','private.admin_scene_version()','execute')") == "f"
    assert db.sql("select has_table_privilege('vendor_fixture','private.admin_access_bindings','select')") == "f"
    # Protect even an unbound member against deletion by a future customer feature.
    db.sql(f"delete from auth.users where id='{FIXTURES['inactive'][0]}'", "23503")



def identity(name):
    uid, sid, _ = FIXTURES[name]
    args = f"'{uid}','{sid}','operator-{name}'"
    headers = json.dumps({"x-admin-user-id": uid, "x-admin-session-id": sid, "x-admin-access-subject": "operator-" + name})
    return args, f"set role joemore_admin_backend; set request.headers='{headers}';"


def check(db, version):
    setup(db, version)
    db.sql(CUTOVER, "Complete the protected Admin canary")
    for name in MEMBERS[:3]:
        uid, sid, fid = FIXTURES[name]
        bind = (OPS / "admin_bind_identity.sql").read_text().replace("<EXISTING_AUTH_USER_UUID>",uid)
        bind = bind.replace("<VERIFIED_ACCESS_SUB>", "operator-" + name)
        db.sql(bind)
        ctx_args, scoped = identity(name)
        context = f"select public.admin_session_context({ctx_args})"
        assert json.loads(db.sql(scoped+context))["pinned_factor_id"] is None
        db.sql((OPS / "admin_pin_factor.sql").read_text().replace("<EXISTING_AUTH_USER_UUID>",uid).replace("<VERIFIED_TOTP_FACTOR_UUID>",fid))
        assert json.loads(db.sql(scoped+context))["verified_session_factor"] is False
        db.sql(f"update auth.sessions set aal='aal2',factor_id='{fid}' where id='{sid}'")
        assert json.loads(db.sql(scoped+context))["verified_session_factor"] is True
    db.sql(CUTOVER)
    db.sql(CUTOVER)  # safe after a separately coordinated scene upgrade
    db.sql((OPS / "admin_boundary_suspend.sql").read_text())
    assert db.sql("select pg_has_role('authenticator','joemore_admin_backend','MEMBER')") == "f"
    db.sql((OPS / "admin_boundary_resume.sql").read_text())
    assert db.sql((OPS / "admin_boundary_verify.sql").read_text()).count("|PASS") == 7
    for name in MEMBERS:
        args, scoped = identity(name)
        subject = FIXTURES[name][0]
        member = db.sql(f"set role authenticated; set request.jwt.claims='{json.dumps({'sub': subject})}'; select count(*) from public.admin_users")
        assert member == ("0" if name.startswith("ordinary") else "1")
        for caller in ("authenticated","anon","service_role"):
            db.sql(f"set role {caller}; select public.admin_session_context({args})","42501")
            db.sql(f"set role {caller}; select latitude,original_key from public.photography_items","42501")
            db.sql(f"set role {caller}; update public.media_assets set display_name='synthetic'","42501")
            if version >= 6:
                db.sql(f"set role {caller}; select public.s2v__admin_creations()","42501")
        if name in MEMBERS[3:]:
            assert db.sql(scoped + f"select public.admin_session_context({args})") == ""
    args, scoped = identity("editor")
    uid, sid, fid = FIXTURES["editor"]
    for replace, original in (("other-subject","operator-editor"),(FIXTURES["ordinary_a"][1],sid)):
        assert db.sql(scoped+f"select public.admin_session_context({args.replace(original,replace)})") == ""
    # Missing pin, wrong factor, expired and revoked sessions fail even if another
    # verified factor belongs to this account. Changes below roll back on disconnect.
    for update in (f"update auth.sessions set not_after=now()-interval '1 second' where id='{sid}'",
                   f"delete from auth.sessions where id='{sid}'",
                   f"update auth.sessions set aal='aal1' where id='{sid}'",
                   f"update auth.sessions set factor_id=gen_random_uuid() where id='{sid}'",
                   f"update auth.mfa_factors set status='unverified' where id='{fid}'",
                   f"update public.admin_users set is_active=false where user_id='{uid}'",
                   f"delete from public.admin_users where user_id='{uid}'"):
        assert db.sql("begin;"+update+";"+scoped+"select private.admin_request_actor()") == ""
    assert db.sql(scoped+"select private.admin_request_actor()") == uid
    db.sql("set role joemore_admin_backend; insert into public.photography_tags(name,slug) values('test','test')","42501")
    tag = db.sql(scoped+"insert into public.photography_tags(name,slug) values('test','test') returning id")
    assert db.sql(scoped+f"update public.photography_tags set name='new' where id='{tag}' returning name") == "new"
    assert db.sql("set role joemore_admin_backend; select count(*) from public.photography_tags") == "0"
    assert json.loads(db.sql(scoped+"select public.photography_list('{}')"))["count"] == 0
    album = db.sql(scoped+"insert into public.photography_albums(title,slug) values('test','test') returning id")
    photo = db.sql(scoped+f"""insert into public.photography_items(id,media_type,original_filename,original_key,
      original_mime_type,original_size,fingerprint,preview_key,preview_mime_type,preview_size,thumbnail_key,thumbnail_size,
      storage_status,uploaded_by,upload_expires_at) select id,'photo','fixture.jpg','originals/'||id||'/original.jpg',
      'image/jpeg',100,repeat('a',64),'staging/'||id||'/preview.webp','image/webp',80,'staging/'||id||'/thumbnail.webp',
      40,'ready','{uid}',now()+interval '1 day' from gen_random_uuid() id returning id""")
    assert db.sql(scoped+f"select title from public.photography_edit_items(array['{photo}'::uuid],"
                  f"""'{{"title":"Updated"}}',array['{tag}'::uuid],array['{album}'::uuid])""") == "Updated"
    db.sql(scoped+f"select public.photography_order_album('{album}',array['{photo}'::uuid]);"
           f"delete from public.photography_albums where id='{album}'")
    assert json.loads(db.sql(scoped+"select public.photography_list('{}')"))["count"] == 1
    asset = ("insert into public.media_assets(storage_key,original_filename,display_name,mime_type,media_type,size_bytes,"
             "uploaded_by,upload_expires_at) values('u/abcdefghijkl.png','x','x','image/png','image',1,'"+uid+"',now()) returning id")
    db.sql(scoped+asset.replace(uid,FIXTURES["admin"][0]),"42501")
    db.sql(scoped+asset)
    db.sql(scoped+"select * from auth.sessions","42501")
    db.sql(scoped+"select * from private.admin_access_bindings","42501")
    db.sql(scoped+"select public.s2v__creation_resolve(null)","42501")

    viewer = "set role service_role;"
    if version == 7:
        cid = json.loads(db.sql(viewer+reservation(90)))["creation_id"]
        key = ticket(90)[0]
    else:
        cid = db.sql(viewer+f"select public.s2v__creation_begin('{MANIFEST}','{digest(VISITOR)}','{FILES}')")
        key = VISITOR
    db.sql(f"insert into storage.objects select 's2v__creation_media',object_key,jsonb_build_object('size',byte_size,'mimetype',mime_type) "
           f"from s2v__private.s2v__creation_files where creation_id='{cid}'")
    db.sql(viewer+f"select public.s2v__creation_publish('{cid}')")
    resolve = lambda key: json.loads(db.sql(viewer+f"select public.s2v__creation_resolve('{digest(key)}')"))
    assert resolve(key)["status"] == 200
    if version >= 6:
        assert json.loads(db.sql(scoped+f"select public.admin_creation_list({args})"))["rows"][0]["id"] == cid
        preview = json.loads(db.sql(scoped+f"select public.admin_creation_preview({args},'{cid}')"))["token"]
        assert resolve(preview)["access_kind"] == "admin_preview"
        for name in ("editor","admin","super_admin"):
            op_args, cli = identity(name)
            expiry = resolve(key)["expires_at"]
            query = f"select public.admin_creation_edit_expiry({op_args},'{cid}','{expiry}',now()+interval '5 days')"
            db.sql(cli+query,"42501" if name == "editor" else None)
    else:
        db.sql(scoped+f"select public.admin_creation_list({args})","0A000")
    assert db.sql(viewer+"select count(*) from public.s2v__creation_claim_cleanup(2)") == "0"
    suspend = (OPS / "admin_suspend_factor.sql").read_text().replace("<EXISTING_AUTH_USER_UUID>",uid).replace("<LOST_FACTOR_UUID>",fid)
    db.sql(suspend)
    assert db.sql(scoped+"select private.admin_request_actor()") == ""
    print(f"PASS Viewer {version:02d} preparation, cutover, 7 catalog checks, identity and content ACLs, MFA, scoped RPCs, Viewer publishing/delivery and factor suspension", flush=True)


if __name__ == "__main__":
    for version in (2, 5, 6, 7):
        with disposable_database() as db:
            check(db, version)
