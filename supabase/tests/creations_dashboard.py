"""Run with python3. Uses pg_config, initdb, pg_ctl and psql to start a fresh socket-only PostgreSQL cluster."""
import hashlib
import json
import os
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import tempfile
import time

SCHEMAS = Path(__file__).resolve().parents[1] / "schemas"
SCENES = SCHEMAS / "studio-to-viewer-3d-scenes"
BIN = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
ENV = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
ROLES = ("editor", "admin", "super_admin", "inactive", "outsider", "anonymous")
IDS = {role: f"00000000-0000-4000-8000-{n:012d}" for n, role in enumerate(ROLES, 1)}
LIST = "select public.s2v__admin_creations()"
CREATIONS = "s2v__private.s2v__creations"
PREVIEWS = "s2v__private.s2v__admin_previews"
MANIFEST = '{"kind":"joemore.creation","formatVersion":1,"sceneId":"gallery-of-you","templateRevision":"test-revision","overrides":{"caption":"personal","frame":{"uploadId":"photo"}},"uploads":{"photo":"media/one.jpg"}}'
FILES = '[{"upload_id":"photo","variant":"full","delivery_name":"photo.webp","mime_type":"image/webp","byte_size":19,"width":3,"height":3}]'
VISITOR = "a" * 64


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def login(role):
    claims = {"sub": IDS[role], "is_anonymous": role == "anonymous"}
    return f"""set role authenticated; set request.jwt.claims to '{json.dumps(claims)}';"""


class Database:
    def __init__(self, socket):
        self.psql = [BIN / "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
                     "-h", socket, "-p", "5432", "-U", "postgres", "-d", "postgres"]

    def sql(self, sql, error=None):
        run = subprocess.run(self.psql, input=sql + ";\n", capture_output=True, text=True, env=ENV, timeout=20)
        if error:
            assert run.returncode and error in run.stderr, run.stderr
        elif run.returncode:
            raise RuntimeError(run.stderr)
        return run.stdout.strip()

    @contextmanager
    def hold(self, setup):
        # Keep transaction 1 open while a second connection exercises the race.
        proc = subprocess.Popen(self.psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, env=ENV)
        try:
            proc.stdin.write(f"begin; {setup}; select 'LOCKED';\n")
            proc.stdin.flush()
            while True:
                line = proc.stdout.readline()
                if not line:
                    raise RuntimeError(proc.stderr.read())
                if line.strip() == "LOCKED":
                    break
            yield
            _, err = proc.communicate("commit;\n", timeout=10)
            assert proc.returncode == 0, err
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()

    def wait_for_lock(self):
        for _ in range(100):
            if self.sql("select count(*) from pg_stat_activity where application_name='creation-test-waiter' and wait_event_type='Lock'") == '1':
                return
            time.sleep(.025)
        raise RuntimeError("Expected the concurrent request to wait for the row lock")


def install(db):
    # Only these portions of Supabase Auth and Storage are used by the SQL.
    db.sql("""
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth; create table auth.users (id uuid primary key);
        create function auth.jwt() returns jsonb language sql stable as
          $$ select nullif(current_setting('request.jwt.claims', true),'')::jsonb $$;
        create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
        grant usage on schema auth to authenticated;
        create schema storage;
        create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
        create table storage.objects (bucket_id text, name text, metadata jsonb);
        alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
        grant usage on schema storage to service_role;
        grant select on all tables in schema storage to service_role;
        insert into storage.buckets values ('s2v__creation_media','s2v__creation_media',false,33554432,array['image/webp','video/webm','video/mp4'])
    """)
    for path in (SCHEMAS / "001_admin_users.sql", SCHEMAS / "002_admin_access.sql",
                 SCENES / "01_schema.sql", SCENES / "02_lifecycle.sql", SCENES / "03_storage_guard.sql"):
        db.sql(path.read_text())
    migration = (SCENES / "06_creations_dashboard.sql").read_text()
    db.sql(migration, "Install Viewer 05_capacity_rpc")
    db.sql((SCENES / "05_capacity_rpc.sql").read_text())

    # Publish under the original schema. Both credentials must later see this exact inventory.
    creation = db.sql(f"set role service_role; select public.s2v__creation_begin('{MANIFEST}','{digest(VISITOR)}','{FILES}')")
    db.sql(f"insert into storage.objects select 's2v__creation_media', object_key, jsonb_build_object('size',byte_size,'mimetype',mime_type) from s2v__private.s2v__creation_files where creation_id='{creation}'")
    db.sql(f"set role service_role; select public.s2v__creation_publish('{creation}')")
    assert db.sql(f"select expires_at-published_at = interval '48 hours' from {CREATIONS} where id='{creation}'") == 't'
    db.sql(migration)
    assert db.sql((SCENES / "04_verify.sql").read_text()).count("|PASS") == 9
    text_only = json.loads(MANIFEST)
    text_only.update(uploads={}, overrides={"caption": "after migration"})
    new_id = db.sql(f"set role service_role; select public.s2v__creation_begin('{json.dumps(text_only)}',repeat('0',64),'[]')")
    db.sql(f"set role service_role; select public.s2v__creation_publish('{new_id}')")
    assert db.sql(f"select expires_at-published_at = interval '48 hours' from {CREATIONS} where id='{new_id}'") == 't'
    db.sql(f"delete from {CREATIONS} where id='{new_id}'")
    for role, uid in IDS.items():
        db.sql(f"insert into auth.users values ('{uid}')")
        if role != 'outsider':
            member_role = role if role in ("editor", "admin", "super_admin") else "admin"
            db.sql(f"insert into public.admin_users(user_id,role,is_active) values ('{uid}','{member_role}',{str(role != 'inactive').lower()})")
    return creation


def check(db, creation):
    preview = f"select public.s2v__admin_open_preview('{creation}')"

    def listing(role="admin"):
        return json.loads(db.sql(login(role) + LIST))

    def resolve(token):
        return json.loads(db.sql(f"set role service_role; select public.s2v__creation_resolve('{digest(token)}')"))

    def edit(expected, deadline):
        return f"select public.s2v__admin_edit_expiry('{creation}','{expected}',{deadline})"

    row = listing("editor")["rows"][0]
    old = row["expires_at"]
    future = "'2039-08-11 05:15:00-03'::timestamptz"
    for request in (LIST, preview, edit(old, future)):
        db.sql("set role anon;" + request, "42501")
        for role in ("inactive", "outsider", "anonymous"):
            db.sql(login(role) + request, "42501")
    db.sql(login("editor") + edit(old, future), "42501")
    for invalid in ("'infinity'", "'-infinity'", "'10000-01-01 00:00:00Z'", "'1990-01-01 00:00:00Z'", "null"):
        db.sql(login("admin") + edit(old, invalid), "22023")
    for role in ("editor", "admin", "super_admin"):
        assert listing(role)["summary"]["tracked_creations"] == 1
        db.sql(login(role) + f"select * from {PREVIEWS}", "42501")
        db.sql(login(role) + "select public.s2v__creation_resolve(null)", "42501")
    db.sql(login("editor") + "select public.s2v__admin_creations(now(),null)", "22023")
    print("PASS direct RPC authorization, role restrictions and private table grants")

    # Eight newest credentials survive repeated opens and never persist as raw tokens.
    tokens = [json.loads(db.sql(login("editor") + preview))['token'] for _ in range(10)]
    assert len(set(tokens)) == 10 and all(len(token) == 64 for token in tokens)
    assert db.sql(f"select count(*) from {PREVIEWS}") == "8"
    assert db.sql(f"select count(*) from {PREVIEWS} where token_hash='{tokens[-1]}'") == "0"
    assert resolve(tokens[0])["status"] == 404
    visitor, alternate = resolve(VISITOR), resolve(tokens[-1])
    assert visitor["status"] == alternate["status"] == 200
    assert visitor["access_kind"] == "visitor" and alternate["access_kind"] == "admin_preview"
    assert visitor["manifest"] == alternate["manifest"] == json.loads(MANIFEST)
    assert visitor["files"] == alternate["files"] and alternate["files"][0]["object_key"] == creation + "/photo.webp"
    db.sql(f"update {PREVIEWS} set issued_at=now()-interval '16 minutes',expires_at=now()-interval '1 second' where token_hash='{digest(tokens[-2])}'")
    assert resolve(tokens[-2])["status"] == 410 and resolve(VISITOR)["status"] == 200

    # Both sessions submit the same original timestamp. Start request 2 while request 1 holds its row.
    with ThreadPoolExecutor(1) as pool:
        with db.hold(login("admin") + edit(old, future)):
            waiting = pool.submit(db.sql, "set application_name='creation-test-waiter';" + login("super_admin") + edit(old, "now()+interval '4 days'"), "40001")
            db.wait_for_lock()
        waiting.result()
    extended = resolve(VISITOR)["expires_at"]
    assert extended.startswith("2039-08-11T08:15:00") and resolve(tokens[-1])["status"] == 200
    assert resolve(tokens[-1])["expires_at"] == alternate["expires_at"]  # alias lifetime is independent
    print("PASS pre-upgrade publication, revision and file inventory, bounded aliases, extension, exact timezone and simultaneous stale edit")

    # The current deadline can pass during a blocked edit. Re-check after acquiring the lock.
    with ThreadPoolExecutor(1) as pool:
        soon = json.loads(db.sql(login("super_admin") + edit(extended, "clock_timestamp()+interval '1 second'")))["expires_at"]
        with db.hold(f"select id from {CREATIONS} where id='{creation}' for update"):
            waiting = pool.submit(db.sql, "set application_name='creation-test-waiter';" + login("admin") + edit(soon, future), "55000")
            db.wait_for_lock()
            db.sql("select pg_sleep(1.05)")
        waiting.result()
    assert resolve(VISITOR)["status"] == resolve(tokens[-1])["status"] == 410
    db.sql(login("admin") + preview, "55000")

    # Cleanup wins the actual claim while another transaction tries to edit that same row.
    with ThreadPoolExecutor(1) as pool:
        with db.hold("set role service_role; select * from public.s2v__creation_claim_cleanup(1)"):
            waiting = pool.submit(db.sql, "set application_name='creation-test-waiter';" + login("admin") + edit(soon, future), "55000")
            db.wait_for_lock()
        waiting.result()
    cleanup = listing()
    assert cleanup["rows"][0]["state"] == "deleting"
    assert cleanup["summary"] == {"active_creations": 0, "tracked_creations": 1, "creation_limit": 100,
                                  "reserved_delivery_bytes": 19, "delivery_byte_limit": 1073741824}
    db.sql("delete from storage.objects")
    assert db.sql(f"set role service_role; select public.s2v__creation_finish_cleanup(id, cleanup_lease_id) from {CREATIONS} where id='{creation}'") == 't'
    assert db.sql(f"select count(*) from {PREVIEWS}") == "0"
    assert resolve(VISITOR)["status"] == resolve(tokens[-1])["status"] == 404
    db.sql(login("admin") + edit(soon, future), "P0002")
    assert listing()["rows"] == []
    print("PASS early expiry, blocked edit at deadline, cleanup race, cascade and post-deletion rejection")

    # Generate a separate immediate-expiry fixture. Cleanup skips locked, newly extended rows.
    cid = db.sql(f"insert into {CREATIONS}(token_hash,manifest,state,staged_at,published_at,expires_at) values (repeat('1',64),'{MANIFEST}','ready',now()-interval '3 days',now()-interval '3 days',now()+interval '1 second') returning id")
    previous = db.sql(f"select expires_at from {CREATIONS} where id='{cid}'")
    with db.hold(login("admin") + f"select public.s2v__admin_edit_expiry('{cid}','{previous}',{future})"):
        db.sql("select pg_sleep(1.05)")
        assert db.sql("set role service_role; select * from public.s2v__creation_claim_cleanup(5)") == ""
    assert db.sql("set role service_role; select * from public.s2v__creation_claim_cleanup(5)") == ""
    actual = json.loads(db.sql(login("super_admin") + f"select public.s2v__admin_edit_expiry('{cid}',{future},clock_timestamp())"))
    assert actual["server_now"] >= actual["expires_at"]
    db.sql(login("admin") + f"select public.s2v__admin_edit_expiry('{cid}','{actual['expires_at']}',{future})", "55000")
    db.sql(f"insert into {CREATIONS}(token_hash,manifest,staged_at) select repeat(md5(i::text),2),'{MANIFEST}','2020-01-01T01:02:03.456789Z' from generate_series(1,60)i")
    first = listing()
    seen = []
    page = first
    while True:
        assert len(page["rows"]) <= 25
        for row in page["rows"]:
            assert set(row) == {"id","scene_id","template_revision","state","staged_at","published_at","expires_at"}
            seen.append(row["id"])
        if not page["has_more"]:
            break
        cursor = page["rows"][-1]
        page = json.loads(db.sql(login("editor") + f"select public.s2v__admin_creations('{cursor['staged_at']}','{cursor['id']}')"))
    expected = db.sql(f"select id from {CREATIONS} order by staged_at desc,id desc").splitlines()
    assert seen == expected and len(set(seen)) == 61
    assert first["rows"][0]["id"] == cid
    staging_id = seen[-1]
    db.sql(login("admin") + f"select public.s2v__admin_open_preview('{staging_id}')", "55000")
    db.sql(login("admin") + f"select public.s2v__admin_edit_expiry('{staging_id}',now(),{future})", "55000")
    print("PASS cleanup during live extension, immediate expiry, staging, newest-first cursor pages and list field allowlist")


@contextmanager
def disposable_database():
    with tempfile.TemporaryDirectory(prefix="creation-pg-", dir="/tmp") as temp:
        data = Path(temp) / "data"
        subprocess.run([BIN / "initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale"],
                       check=True, env=ENV, stdout=subprocess.DEVNULL)
        subprocess.run([BIN / "pg_ctl", "-D", data, "-l", Path(temp) / "postgres.log",
                        "-o", f"-k {temp} -p 5432 -c listen_addresses='' -c timezone=UTC",
                        "-w", "start"], check=True, env=ENV)
        try:
            yield Database(temp)
        finally:
            subprocess.run([BIN / "pg_ctl", "-D", data, "-m", "fast", "-w", "stop"], check=True, env=ENV)


if __name__ == "__main__":
    with disposable_database() as database:
        check(database, install(database))
