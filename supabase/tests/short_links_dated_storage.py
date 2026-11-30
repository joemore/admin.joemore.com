"""Native PostgreSQL acceptance for 07. Always uses a fresh socket-only cluster."""
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from creations_dashboard import (
    CREATIONS, FILES, LIST, MANIFEST, SCENES, digest, disposable_database, install, login,
)

ROLE = "set role service_role;"
CODES = "s2v__private.s2v__creation_codes"
RETIRED = "s2v__private.s2v__retired_attempts"
INVENTORY = "s2v__private.s2v__creation_files"
TEXT = json.loads(MANIFEST) | {"uploads": {}, "overrides": {"caption": "one caption"}}
ZIP = digest("zip-bytes")


def ticket(number):
    return [f"c{number:012d}{i:03d}" for i in range(8)]


def reservation(number, codes=None, *, manifest=MANIFEST, files=FILES, zip_hash=ZIP):
    hashes = ",".join(f"'{digest(c)}'" for c in (codes or ticket(number)))
    return (f"select public.s2v__creation_begin('{digest(str(number))}','{zip_hash}',"
            f"array[{hashes}],'{manifest}','{files}')")


def receipt(db, number, zip_hash=ZIP):
    query = f"select public.s2v__creation_receipt('{digest(str(number))}','{zip_hash}')"
    return json.loads(db.sql(ROLE + query))


def resolve(db, code):
    return json.loads(db.sql(ROLE + f"select public.s2v__creation_resolve('{digest(code)}')"))


def publish(db, creation):
    db.sql(f"insert into storage.objects select 's2v__creation_media',object_key,jsonb_build_object("
           f"'size',byte_size,'mimetype',mime_type) from {INVENTORY} where creation_id='{creation}'")
    return db.sql(ROLE + f"select public.s2v__creation_publish('{creation}')")


def routines(db):
    # pg_get_functiondef includes signatures, body, language, search path and
    # security mode. Compare privileges and version markers separately.
    return db.sql("""select jsonb_object_agg(n.nspname || '.' || p.proname, jsonb_build_array(
        pg_get_functiondef(p.oid), p.proacl::text, obj_description(p.oid,'pg_proc')))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('private','s2v__private','public') and left(p.proname,5) = 's2v__'""")


def install_07(db):
    existing = install(db)
    previous_routines = routines(db)
    old = f"select count(*) from {CREATIONS} where id='{existing}'"
    db.sql(login("editor") + f"select public.s2v__admin_open_preview('{existing}')")
    migration = (SCENES / "07_short_links_dated_storage.sql").read_text()
    db.sql(migration, "07 requires zero creations")
    assert db.sql(old) == "1"
    assert db.sql("select count(*) from s2v__private.s2v__admin_previews") == "1"
    # These are the test harness's synthetic catalog and rows in its own cluster.
    db.sql(f"delete from {CREATIONS}; insert into storage.objects values ('other','unrelated',null)")
    db.sql(migration, "07 requires zero creations")  # an orphan in this bucket alone blocks migration
    db.sql("delete from storage.objects where bucket_id='s2v__creation_media'")
    db.sql(migration)
    assert db.sql("select count(*) from storage.objects where bucket_id='other'") == "1"
    assert db.sql((SCENES / "07_verify.sql").read_text()).count("|PASS") == 9
    for role in ("anon","authenticated"):
        db.sql(f"set role {role};" + reservation(1), "42501")
        db.sql(f"set role {role}; select public.s2v__creation_receipt(null,null)", "42501")
        db.sql(f"set role {role}; select token_hash from {CODES}", "42501")
    print("PASS non-destructive migration guards, scoped bucket checks, migrated RPCs and grants")
    return previous_routines


def test_reservations(db):
    # A partial reservation crosses a UTC midnight. Only the input default of the
    # disposable table changes; all migrated functions, triggers and folds are real.
    # A future boundary keeps the one-hour abandonment guard independent of test runtime.
    tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
    before = tomorrow.isoformat() + " 23:59:59+00"
    after = (tomorrow + timedelta(days=1)).isoformat() + " 00:00:01+00"
    db.sql(f"alter table {CREATIONS} alter column staged_at set default timestamptz '{before}'")
    original = json.loads(db.sql("set timezone='Pacific/Auckland';" + ROLE + reservation(1)))
    first_prefix = tomorrow.strftime("%Y%m%d") + "/" + original["creation_id"] + "/"
    assert original["files"] == [{"delivery_name": "photo.webp", "object_key": first_prefix + "photo.webp"}]
    db.sql(f"alter table {CREATIONS} alter column staged_at set default timestamptz '{after}'")
    assert json.loads(db.sql("set timezone='America/Los_Angeles';" + ROLE + reservation(1))) == original
    collision = [ticket(1)[0], *ticket(2)[1:]]
    second = json.loads(db.sql(ROLE + reservation(2, collision)))
    assert second["code_index"] == 1 and second["creation_id"] != original["creation_id"]
    assert second["files"][0]["object_key"].startswith((tomorrow + timedelta(days=1)).strftime("%Y%m%d") + "/")
    # Once an earlier candidate becomes free, the winner stays fixed.
    db.sql(f"delete from {CREATIONS} where id='{original['creation_id']}'")
    assert json.loads(db.sql(ROLE + reservation(2, collision))) == second
    db.sql(ROLE + reservation(2, collision, zip_hash=digest("another archive")), "22023")
    wrong = list(collision)
    wrong[1] = ticket(3)[1]
    db.sql(ROLE + reservation(2, wrong), "22023")
    db.sql(ROLE + reservation(3,[collision[1]] * 8), "PT409")
    assert db.sql(f"select count(*) from {CREATIONS}") == "1"
    assert resolve(db, ticket(1)[0])["status"] == 404
    db.sql(f"delete from {CREATIONS}; alter table {CREATIONS} alter column staged_at set default clock_timestamp()")
    print("PASS UTC-midnight reservation retry, dated file keys, cross-attempt collision, and atomic exhaustion")

    # Two concurrent submissions of one ticket share their reservation and quota.
    call = reservation(10)
    with ThreadPoolExecutor(1) as pool:
        with db.hold(ROLE + call):
            waiter = pool.submit(db.sql,"set application_name='creation-test-waiter';" + ROLE + call)
            db.wait_for_lock()
        retained = json.loads(waiter.result())
    assert json.loads(db.sql(ROLE + call)) == retained
    assert receipt(db, 10)["status"] == 404
    cid = retained["creation_id"]
    db.sql(ROLE + f"select public.s2v__creation_publish('{cid}')", "55000")
    published_deadline = publish(db, cid)
    assert db.sql(f"select expires_at - published_at = interval '48 hours' from {CREATIONS} where id='{cid}'") == "t"
    assert db.sql(ROLE + f"select public.s2v__creation_publish('{cid}')") == published_deadline
    got = receipt(db, 10)
    assert got["status"] == 200 and got["code_index"] == 0
    assert (got["scene_id"],got["template_revision"]) == ("gallery-of-you","test-revision")
    db.sql(ROLE + f"select public.s2v__creation_receipt('{digest('10')}','{digest('wrong')}')","22023")
    assert receipt(db, 11)["status"] == 404
    visitor = ticket(10)[0]
    assert resolve(db,visitor)["access_kind"] == "visitor"
    assert resolve(db,visitor)["files"][0]["object_key"] == retained["files"][0]["object_key"]
    assert resolve(db,"10")["status"] == 404  # an attempt digest never authorizes a public read
    print("PASS concurrent retry, lost publication response, stable personalized inventory and 48-hour default")
    return retained


def test_admin_and_cleanup(db, retained):
    cid = retained["creation_id"]
    public_code = ticket(10)[0]
    preview = f"select public.s2v__admin_open_preview('{cid}')"
    for role in ("inactive","outsider","anonymous"):
        db.sql(login(role) + preview,"42501")
    tokens = [json.loads(db.sql(login("editor") + preview))["token"] for _ in range(10)]
    assert len(set(tokens)) == 10 and all(re.fullmatch(r"[a-z0-9]{16}", t) for t in tokens)
    assert db.sql(f"select count(*) from {CODES} where access_kind='admin_preview'") == "8"
    assert resolve(db,tokens[0])["status"] == 404 and resolve(db,public_code)["status"] == 200
    assert resolve(db,tokens[-1])["access_kind"] == "admin_preview"
    # A collision between the Admin and visitor namespaces must allocate a new candidate.
    neighbor_codes = [tokens[-1], *ticket(11)[1:]]
    neighbor = json.loads(db.sql(ROLE + reservation(11,neighbor_codes)))
    assert neighbor["code_index"] == 1
    second_id = neighbor["creation_id"]
    publish(db,second_id)
    # Force every Admin attempt to collide. Transactional rollback preserves existing valid grants.
    db.sql("begin; create or replace function s2v__private.s2v__random_code() returns text language sql "
           f"volatile set search_path='' as $$ select '{public_code}'::text $$;" + login("editor") + preview,"40001")
    assert resolve(db,public_code)["status"] == 200 and resolve(db,tokens[-1])["access_kind"] == "admin_preview"
    assert db.sql(f"select count(*) from {CODES} where access_kind='admin_preview'") == "8"
    db.sql(f"update {CODES} set issued_at=now()-interval '16 min',expires_at=now()-interval '1 sec' "
           f"where token_hash='{digest(tokens[-2])}'")
    assert resolve(db,tokens[-2])["status"] == 410 and resolve(db,public_code)["status"] == 200

    def edit(actor, creation, deadline, error=None):
        old = db.sql(f"select expires_at from {CREATIONS} where id='{creation}'")
        return db.sql(login(actor) + f"select public.s2v__admin_edit_expiry('{creation}','{old}',{deadline})",error)

    edit("editor",cid,"clock_timestamp()", "42501")
    edit("super_admin",second_id,"clock_timestamp()+interval '5 days'")
    edit("admin",cid,"clock_timestamp()+interval '6 days'")
    assert resolve(db,tokens[-1])["expires_at"] < resolve(db,public_code)["expires_at"]
    edit("admin",cid,"clock_timestamp()")
    assert resolve(db,tokens[-1])["status"] == resolve(db,public_code)["status"] == receipt(db,10)["status"] == 410
    assert json.loads(db.sql(login("editor") + LIST))["summary"]["reserved_delivery_bytes"] == 38
    claims = json.loads(db.sql(ROLE + "select jsonb_agg(to_jsonb(c)) from public.s2v__creation_claim_cleanup(10) c"))
    assert len(claims)==1 and claims[0]["creation_id"] == cid
    assert claims[0]["object_keys"] == [retained["files"][0]["object_key"]]
    finish = ROLE + f"select public.s2v__creation_finish_cleanup('{cid}','{claims[0]['lease_id']}')"
    assert db.sql(finish) == "f"
    prefix = retained["files"][0]["object_key"].rsplit("/",1)[0] + "/"
    db.sql(f"delete from storage.objects where name='{prefix}photo.webp'; "
           f"insert into storage.objects values('s2v__creation_media','{prefix}orphan.webp',null)")
    assert db.sql(finish) == "f"
    assert "09 · Actual Storage keys match the inventory and published files exist|CHECK SETUP" in db.sql(
        (SCENES / "07_verify.sql").read_text())
    db.sql(f"delete from storage.objects where name='{prefix}orphan.webp'")
    assert db.sql(finish) == "t"
    assert db.sql(f"select count(*) from {CODES} where creation_id='{cid}'") == "0"
    assert resolve(db,public_code)["status"] == resolve(db,tokens[-1])["status"] == 404
    assert receipt(db,10)["status"] == 410
    db.sql(ROLE + reservation(10),"55000")
    assert db.sql(f"select count(*) from {CREATIONS}") == "1"
    assert resolve(db,neighbor_codes[1])["status"] == 200
    assert db.sql("select count(*) from storage.objects where bucket_id='s2v__creation_media'") == "1"
    db.sql(f"update {RETIRED} set discard_after=now()-interval '1 sec'")
    db.sql(ROLE + "select * from public.s2v__creation_claim_cleanup(10)")
    assert db.sql(f"select count(*) from {RETIRED}") == "0"
    print("PASS role-checked Admin codes, namespace collisions, independent TTL, exact cleanup prefix and retired-ticket replay")


def test_capacity(db):
    text_manifest = json.dumps(TEXT)
    empty = json.loads(db.sql(ROLE + reservation(12,manifest=text_manifest,files="[]")))
    assert empty["files"] == []
    publish(db,empty["creation_id"])
    assert resolve(db,ticket(12)[0])["files"] == []
    too_large = [json.loads(FILES)[0] | {"variant":f"v{i}","delivery_name":f"v{i}.webp","byte_size":33554432}
                 for i in range(33)]
    db.sql(ROLE + reservation(13,files=json.dumps(too_large)), "PT507")
    assert db.sql(f"select count(*) from {CREATIONS}") == "2"
    # Fill all but one slot. Two previously unseen tickets then compete for the last.
    db.sql(ROLE + ";".join(reservation(i,manifest=text_manifest,files="[]") for i in range(100,197)))
    with ThreadPoolExecutor(1) as pool:
        with db.hold(ROLE + reservation(197,manifest=text_manifest,files="[]")):
            waiter = pool.submit(db.sql,"set application_name='creation-test-waiter';" + ROLE
                                 + reservation(198,manifest=text_manifest,files="[]"),"PT507")
            db.wait_for_lock()
        waiter.result()
    assert db.sql(f"select count(*) from {CREATIONS}") == "100"
    assert db.sql((SCENES / "07_verify.sql").read_text()).count("|PASS") == 9
    print("PASS text-only shares, 1 GiB byte cap, concurrent 100-slot cap and final schema checks")


def test_rollback(db, previous_routines):
    rollback = (SCENES / "rollback/07_to_06.sql").read_text()
    db.sql(rollback, "Rollback requires an empty")
    db.sql(f"delete from {CREATIONS}")
    db.sql(rollback, "Rollback requires an empty")  # orphaned object remains
    db.sql("delete from storage.objects where bucket_id='s2v__creation_media'")
    db.sql(f"insert into {RETIRED} values('{digest('retired')}', now()+interval '5 minutes')")
    db.sql(rollback, "Unexpired replay markers remain")
    db.sql(f"update {RETIRED} set discard_after=now()-interval '1 second'")
    db.sql(rollback)
    assert routines(db) == previous_routines
    assert db.sql((SCENES / "04_verify.sql").read_text()).count("|PASS") == 9
    assert db.sql("select count(*) from storage.objects where bucket_id='other' and name='unrelated'") == "1"
    assert db.sql("select count(*) from public.admin_users") == "5"
    assert db.sql("select has_table_privilege('service_role','s2v__private.s2v__admin_previews','INSERT')") == "f"
    token = "a" * 64
    cid = db.sql(ROLE + f"select public.s2v__creation_begin('{MANIFEST}','{digest(token)}','{FILES}')")
    assert db.sql(f"select object_key from {INVENTORY} where creation_id='{cid}'") == cid + "/photo.webp"
    publish(db,cid)
    alias = json.loads(db.sql(login("editor") + f"select public.s2v__admin_open_preview('{cid}')"))["token"]
    assert re.fullmatch(r"[0-9a-f]{64}", alias)
    assert resolve(db,token)["access_kind"] == "visitor" and resolve(db,alias)["access_kind"] == "admin_preview"
    assert json.loads(db.sql(login("admin") + LIST))["summary"]["tracked_creations"] == 1
    # Restored 06 can be upgraded again from its documented empty cutover point.
    db.sql(f"delete from storage.objects where bucket_id='s2v__creation_media'; delete from {CREATIONS}")
    db.sql((SCENES / "07_short_links_dated_storage.sql").read_text())
    assert db.sql((SCENES / "07_verify.sql").read_text()).count("|PASS") == 9
    print("PASS rollback guards, exact 06 routines and grants, retained membership/bucket policies, legacy publication and re-upgrade")


if __name__ == "__main__":
    with disposable_database() as db:
        previous = install_07(db)
        retained = test_reservations(db)
        test_admin_and_cleanup(db, retained)
        test_capacity(db)
        test_rollback(db, previous)
