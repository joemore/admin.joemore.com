"""Run with python3. Uses a new socket-only PostgreSQL database with disposable Auth identities."""
import json
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from creations_dashboard import SCHEMAS, disposable_database


AUTHOR = str(uuid4())
CUSTOMER = str(uuid4())
SERVICE = "set role service_role;"
SEED = SCHEMAS.parent / "seeds/software_studio_products.sql"
FUTURE = "2099-01-01T00:00:00Z"
PAST = "2000-01-01T00:00:00Z"


def call(action, **data):
    payload = json.dumps(data).replace("'", "''")
    return f"select public.software_action('{action}', '{payload}'::jsonb)"


def revision(db, rid):
    return db.sql(f"select updated_at from public.software_releases where id='{rid}'")


def run(db, action, error=None, **data):
    if action == "publish" and "expected_updated_at" not in data:
        data["expected_updated_at"] = revision(db,data["release_id"])
    result = db.sql(SERVICE + call(action, **data), error)
    return None if error else json.loads(result)


def inventory(db, release_id):
    return json.loads(db.sql(
        "select coalesce(jsonb_agg(to_jsonb(f) order by f.id), '[]') from public.software_release_files f "
        f"where release_id='{release_id}' and upload_state not in ('cancelled','cleanup')"))


def release(db, product_id, version, channel):
    return run(db, "create_release", product_id=product_id, version=version, channel=channel, created_by=AUTHOR)["id"]


def file_params(release_id, name="customer.zip", **options):
    fid = str(uuid4())
    return dict(id=fid, release_id=release_id, format="zip", display_filename=name,
                expected_sha256="ab"*32, object_account_id="a"*32, object_bucket="rehearsal-software", object_key=f"releases/{release_id}/{fid}.zip", size_bytes=400, upload_mode="single",
                upload_expires_at=FUTURE, safe_after=PAST) | options


def file(db, release_id, **options):
    return run(db, "file_create", **file_params(release_id, **options))


def verify(db, f):
    completing = str(uuid4())
    run(db, "file_update", file_id=f["id"], expected_state="pending", expected_token=None,
        patch={"upload_state": "completing", "lease_token": completing, "lease_expires_at": FUTURE})
    run(db, "file_update", file_id=f["id"], expected_state="completing", expected_token=completing,
        patch={"upload_state": "uploaded", "etag": '"fixture-etag"', "lease_token": None, "lease_expires_at": None})
    token = str(uuid4())
    run(db, "file_update", file_id=f["id"], expected_state="uploaded", expected_token=None,
        patch={"upload_state": "verifying", "lease_token": token, "lease_expires_at": FUTURE})
    run(db, "file_update", error="40001", file_id=f["id"], expected_state="verifying", expected_token=token,
        patch={"lease_token": str(uuid4()), "lease_expires_at": FUTURE})
    patch = {"upload_state": "verified", "sha256": "ab" * 32, "etag": '"fixture-etag"',
             "lease_token": None, "lease_expires_at": None}
    run(db, "file_update", error="40001", file_id=f["id"], expected_state="verifying",
        expected_token=str(uuid4()), patch=patch)
    run(db, "file_update", error="23514", file_id=f["id"], expected_state="verifying",
        expected_token=token, patch=patch | {"sha256": "cd" * 32})
    return run(db, "file_update", file_id=f["id"], expected_state="verifying", expected_token=token, patch=patch)


def install(db, schema_files):
    db.sql("""
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated;
      -- Exercise legacy Supabase default grants on all new public objects.
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    """)
    for path in schema_files:
        db.sql(path.read_text())
    db.sql(f"insert into auth.users values('{AUTHOR}'),('{CUSTOMER}');"
           f"insert into public.admin_users(user_id,role) values('{AUTHOR}','admin')")
    db.sql(SEED.read_text())
    db.sql("update public.software_products set title='Joe’s edit',slug='custom-slug' where studio_scene_id='command-center'")
    db.sql(SEED.read_text())
    assert db.sql("select count(*) from public.software_products") == "8"
    assert db.sql("select count(*) from public.software_releases") == "0"
    assert db.sql("select count(*) from public.software_products where current_stable_release_id is not null "
                  "or price_minor is not null or currency is not null") == "0"
    assert db.sql("select title || '/' || slug from public.software_products where studio_scene_id='command-center'") == 'Joe’s edit/custom-slug'
    media = db.sql("select count(*) from public.software_products where cover_url like 'https://www.joemore.com/studio-tool/%' "
                   "and studio_url='https://www.joemore.com/studio-tool?scene=' || studio_scene_id "
                   "and demo_url='https://3d-scenes.joemore.com/' || studio_scene_id || '/'")
    assert media == '8'
    print("PASS schema installation, repeat-safe eight-scene seed, preserved edits and empty release catalogue")


def permissions(db):
    for role, uid in [("anon", CUSTOMER), ("authenticated", CUSTOMER), ("authenticated", AUTHOR)]:
        session = f"set role {role};set request.jwt.claim.sub='{uid}';"
        for table in ("software_products", "software_releases", "software_release_files"):
            db.sql(session + f"select * from public.{table}", "42501")
        db.sql(session + call("create_product"), "42501")
        db.sql(session + "select software_private.software_action('create_product','{}')", "42501")
        assert db.sql(f"select has_schema_privilege('{role}','software_private','USAGE') "
                      f"or has_schema_privilege('{role}','software_private','CREATE')") == "f"
    assert db.sql("select has_schema_privilege('service_role','software_private','USAGE') "
                  "and not has_schema_privilege('service_role','software_private','CREATE')") == "t"
    for name in ("software_products","software_releases","software_release_files"):
        assert db.sql(f"select relrowsecurity and relforcerowsecurity from pg_class where oid='public.{name}'::regclass") == "t"
        db.sql(SERVICE + f"delete from public.{name}", "42501")
    assert db.sql(SERVICE + "select count(*) from public.software_products") == "8"
    print("PASS anonymous, customer and browser-administrator denials, forced RLS and restricted service grants")


def check(db):
    command = db.sql("select id from public.software_products where studio_scene_id='command-center'")
    pre = release(db, command, "0.0.1", "prerelease")
    args = dict(product_id=command,release_id=pre)
    run(db, "publish", error="23514", **args)
    run(db, "create_release", product_id=command, version="0.0.1", channel="stable", created_by=AUTHOR, error="23505")
    for version in ["01.0.0", "1.00.0", "1.0", "v1.0.0", "1.0.0-01", "1.0.0-"]:
        run(db, "create_release", product_id=command, version=version, channel="prerelease", created_by=AUTHOR, error="23514")
    run(db, "create_release", product_id=command, version="1.0.0-beta.1", channel="stable", created_by=AUTHOR, error="23514")
    release(db, command, "1.0.0-beta.1", "prerelease")
    for forbidden in ("joemore-com-cdn","joemore-com-photography-originals","bad name"):
        run(db,"file_create",error="23514",**file_params(pre,object_bucket=forbidden))
    run(db,"file_create",error="23514",**file_params(pre,expected_sha256="short"))
    run(db,"file_create",error="23502",**file_params(pre,expected_sha256=None))
    src = file(db,pre)
    db.sql(f"update public.software_release_files set expected_sha256=repeat('c',64) where id='{src['id']}'", "23514")
    assert src["object_account_id"] == "a"*32 and src["object_bucket"] == "rehearsal-software"
    db.sql(f"update public.software_release_files set object_account_id=repeat('b',32) where id='{src['id']}'", "23514")
    db.sql(f"update public.software_release_files set object_bucket='another-private-bucket' where id='{src['id']}'", "23514")
    assert src["is_primary"]
    run(db, "publish", error="23514", **args)
    run(db, "file_create", error="23505", **file_params(pre,is_primary=True))
    run(db, "file_update", file_id=src["id"], expected_state="pending", patch={"upload_state":"verified"}, error="23514")
    verify(db, src)
    run(db, "publish", **args)
    run(db, "make_current", expected_current_id=None, error="23514", **args)
    assert db.sql(f"select current_stable_release_id is null from public.software_products where id='{command}'") == "t"

    birthday = run(db, "create_product", title="Birthday Blender Template",slug="blender-birthday",
                   product_type="blender_project",created_by=AUTHOR)
    assert birthday["studio_scene_id"] is None and birthday["price_minor"] is None
    product_id = birthday["id"]
    edit = dict(product_id=product_id,expected_updated_at=birthday["updated_at"])
    run(db,"edit_product",**edit,price_minor=2300,error="23514")
    priced = run(db,"edit_product",**edit,price_minor=2300,currency="BRL")
    assert priced["price_minor"] == 2300
    run(db,"edit_product",**edit,title="Stale edit",error="40001")
    standalone = release(db,product_id,"1.0.0","stable")
    a, b = file(db,standalone), file(db,standalone,name="manual.zip",variant="Documentation")
    assert a["is_primary"] and not b["is_primary"]
    verify(db,a)
    run(db,"publish",product_id=product_id,release_id=standalone,error="23514")
    verify(db,b)
    removed = file(db,standalone,name="discard.zip",safe_after=FUTURE)
    run(db,"file_update",file_id=removed["id"],expected_state="pending",patch={"upload_state":"cancelled","safe_after":PAST})
    run(db,"publish",product_id=product_id,release_id=standalone)
    run(db,"file_update",file_id=removed["id"],expected_state="cancelled",patch={"upload_state":"pending"},error="23514")
    run(db,"file_update",file_id=removed["id"],expected_state="cancelled",patch={"upload_state":"cleanup"})
    run(db,"file_remove",file_id=removed["id"],expected_state="cleanup")
    assert len(inventory(db,standalone)) == 2
    run(db,"make_current",product_id=command,release_id=standalone,expected_current_id=None,error="P0002")
    db.sql(f"update public.software_products set current_stable_release_id='{standalone}' where id='{command}'", "23514")
    print("PASS SemVer, channel, price, duplicate and cross-product checks, standalone multi-file and detached cleanup")

    current = release(db,command,"1.0.0","stable")
    future = release(db,command,"2.0.0","stable")
    first = verify(db,file(db,current))
    verify(db,file(db,future))
    run(db,"publish",product_id=command,release_id=current)
    run(db,"make_current",product_id=command,release_id=current,expected_current_id=None)
    run(db,"make_current",product_id=command,release_id=future,expected_current_id=current,error="23514")
    run(db,"publish",product_id=command,release_id=future)
    run(db,"make_current",product_id=command,release_id=future,expected_current_id=current)
    run(db,"make_current",product_id=command,release_id=current,expected_current_id=future)
    run(db,"withdraw",product_id=command,release_id=current,expected_current_id=current)
    assert db.sql(f"select current_stable_release_id is null from public.software_products where id='{command}'") == "t"
    assert inventory(db,current)[0]["sha256"] == first["sha256"]
    run(db,"make_current",product_id=command,release_id=current,expected_current_id=None,error="23514")
    run(db,"file_update",file_id=first["id"],expected_state="verified",patch={"upload_state":"cancelled"},error="23514")
    db.sql(f"update public.software_release_files set size_bytes=401 where id='{first['id']}'", "23514")
    db.sql(f"delete from public.software_release_files where id='{first['id']}'", "23514")
    db.sql(f"update public.software_releases set version='1.0.2' where id='{current}'", "23514")
    run(db,"edit_product",product_id=product_id,expected_updated_at=priced["updated_at"],archived=True)
    assert len(inventory(db,standalone)) == 2
    print("PASS explicit stable selection, rollback, atomic withdrawal, retained immutable files and archive history")
    races(db,command,future)


def wait_for_lock(db):
    for _ in range(100):
        if db.sql("select count(*) from pg_stat_activity where application_name='software-test-waiter' "
                  "and wait_event_type='Lock'") == "1":
            return
        time.sleep(.025)
    raise AssertionError("Expected the second transaction to wait")


def races(db,product_id,earlier):
    rid = release(db,product_id,"3.0.0","stable")
    primary = verify(db,file(db,rid))
    reviewed_one_file = revision(db,rid)
    secondary = file(db,rid)
    reviewed_pending_secondary = revision(db,rid)
    verify(db,secondary)
    base = dict(product_id=product_id,release_id=rid)
    run(db,"publish",**base,expected_updated_at=reviewed_one_file,error="40001")
    run(db,"publish",**base,expected_updated_at=reviewed_pending_secondary,error="40001")
    db.sql(SERVICE + call("publish",**base),"40001")
    with ThreadPoolExecutor(1) as pool:
        # Both files were verified when this administrator reviewed the product.
        reviewed_two_files = revision(db,rid)
        with db.hold(SERVICE + call("file_update",file_id=primary["id"],expected_state="verified",patch={"upload_state":"cancelled"})):
            request = pool.submit(db.sql,"set application_name='software-test-waiter';" + SERVICE +
                                  call("publish",expected_updated_at=reviewed_two_files,**base),"40001")
            wait_for_lock(db)
        request.result()
        retained = inventory(db,rid)
        assert len(retained) == 1 and retained[0]["id"] == secondary["id"] and retained[0]["is_primary"]
        assert retained[0]["sha256"] == primary["sha256"] and retained[0]["upload_state"] == "verified"
        with db.hold(SERVICE + call("publish",expected_updated_at=revision(db,rid),**base)):
            request = pool.submit(db.sql, "set application_name='software-test-waiter';" + SERVICE +
                                  call("file_create",**file_params(rid)), "23514")
            wait_for_lock(db)
        request.result()
        assert len(inventory(db,rid)) == 1
        with db.hold(SERVICE + call("make_current",expected_current_id=None,**base)):
            request = pool.submit(db.sql,"set application_name='software-test-waiter';" + SERVICE +
                                  call("make_current",product_id=product_id,release_id=earlier,expected_current_id=None),"40001")
            wait_for_lock(db)
        request.result()
    print("PASS inventory revision, automatic primary replacement, detach/publish, attach/publish and stale stable selection under actual locks")


if __name__ == "__main__":
    with disposable_database() as database:
        install(database, (SCHEMAS / "001_admin_users.sql", SCHEMAS / "005_software_downloads.sql"))
        assert database.sql("select to_regnamespace('private') is null "
                            "and to_regclass('public.media_assets') is null "
                            "and to_regclass('public.photography_items') is null") == "t"
        permissions(database)
        command = database.sql(SERVICE + "select id from public.software_products where studio_scene_id='command-center'")
        release(database, command, "0.0.1", "prerelease")
        assert database.sql(SERVICE + "select state from public.software_releases") == "draft"
        database.sql((SCHEMAS / "002_admin_access.sql").read_text())
        assert database.sql("select to_regprocedure('private.is_admin()') is not null") == "t"
        print("PASS membership-only installation, service RPC, and independent subsequent Admin access installation")
    with disposable_database() as database:
        install(database, sorted(SCHEMAS.glob("[0-9][0-9][0-9]_*.sql")))
        permissions(database)
        check(database)
