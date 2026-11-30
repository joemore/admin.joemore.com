"""Rehearse signup containment, Admin TOTP and a reversible Storage upgrade.

From the Admin checkout, run with Python 3, a local Docker daemon and the
reviewed Ubuntu repository's stacks/11-supabase-stacks/joemore.com directory:

    python3 supabase/tests/stack_rehearsal.py --stack-dir PATH --docker-context NAME

The template files are the only input from the infrastructure checkout.
Docker creates disposable resources on a fresh bridge with loopback-only published ports. All fixture
credentials are generated per run. No application .env files are loaded.
"""

import argparse
import base64
import hmac
import json
import os
import re
import secrets
import signal
import struct
import subprocess
import tarfile
import tempfile
import time
import uuid
from contextlib import ExitStack
from pathlib import Path
from urllib import error, parse, request

SCHEMAS = Path(__file__).resolve().parents[1] / "schemas"
REGISTRY = "public.ecr.aws/supabase/"
BUCKET = "s2v__creation_media"
MIME_TYPES = ["image/webp", "video/mp4", "video/webm"]


def wait_for(check, description):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except (RuntimeError, OSError):
            pass
        time.sleep(1)
    raise RuntimeError("Timed out waiting for " + description)


def base64url(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


class Fixture:
    def __init__(self, context, cleanup):
        self.context = context
        self.cleanup = cleanup
        self.project = "jm-security-fixture-" + uuid.uuid4().hex
        self.password = secrets.token_hex(24)
        self.jwt_key = secrets.token_hex(32)

    def docker(self, *args, env=None, stdin=None, check=True):
        result = subprocess.run(
            ["docker", "--context", self.context, *args], input=stdin,
            text=True, capture_output=True, env={**os.environ, **(env or {})},
        )
        if result.returncode and check:
            # Docker and psql may echo arguments, including test JWTs or passwords.
            raise RuntimeError(f"Docker {args[0]} failed (exit {result.returncode})")
        return result.stdout.strip()

    def name(self, label):
        return self.project + "-" + label

    def create_resources(self):
        endpoint = self.docker("context", "inspect", self.context, "--format", "{{.Endpoints.docker.Host}}")
        if not endpoint.startswith("unix://"):
            raise ValueError("A local Docker context using a Unix socket is required")
        self.docker("network", "create", self.project)
        self.cleanup.callback(self.docker, "network", "rm", self.project)
        for label in ("dbdata", "media", "dbdata-copy", "media-copy"):
            name = self.name(label)
            self.docker("volume", "create", name)
            self.cleanup.callback(self.docker, "volume", "rm", name)

    def start(self, label, image, env=None, port=None, mounts=(), command=()):
        env = env or {}
        name = self.name(label)
        args = ["run", "--detach", "--name", name, "--network", self.project, "--network-alias", label]
        if port:
            args += ["--publish", f"127.0.0.1::{port}"]
        for mount in mounts:
            args += ["--volume", mount]
        for key in env:
            args += ["--env", key]
        # Register before run: a partially created container may require removal.
        self.cleanup.callback(self.docker, "rm", "-fv", name, check=False)
        self.docker(*args, image, *command, env=env)
        if port:
            binding = self.docker("port", name, f"{port}/tcp").splitlines()[0]
            if not binding.startswith("127.0.0.1:"):
                raise RuntimeError("Expected a loopback-only published port")
            return "http://" + binding

    def stop(self, label):
        self.docker("rm", "-fv", self.name(label))

    def sql(self, query):
        return self.docker("exec", "-i", self.name("db"), "psql", "-XAtq", "-v",
                           "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", "postgres", stdin=query)

    def start_database(self, volume="dbdata"):
        self.start("db", REGISTRY + "postgres:17.6.1.136", {
            "POSTGRES_PASSWORD": self.password, "JWT_SECRET": self.jwt_key, "PGDATA": "/var/lib/postgresql/data",
        }, mounts=[self.name(volume) + ":/var/lib/postgresql/data"],
            command=["postgres", "-c", "config_file=/etc/postgresql/postgresql.conf"])
        wait_for(lambda: self.sql("select 1") == "1", "Postgres")

    def token(self, role):
        header = base64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
        claims = {"role": role, "aud": "authenticated", "exp": int(time.time()) + 3600}
        payload = base64url(json.dumps(claims).encode())
        signed = header + b"." + payload
        return (signed + b"." + base64url(hmac.digest(self.jwt_key.encode(), signed, "sha256"))).decode()


class LocalRequests(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise RuntimeError("Fixture services must not redirect HTTP requests")


# Ignore system proxy settings and disallow redirects. Validate the origin even
# when this file is imported by another acceptance harness.
http_client = request.build_opener(request.ProxyHandler({}), LocalRequests())


def http(base, path, method="GET", data=None, token=None, content_type="application/json", expected=(200,)):
    if not re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", base) or not path.startswith("/"):
        raise ValueError("Fixture requests require a loopback origin and absolute path")
    headers = {"Content-Type": content_type} if data is not None else {}
    if token:
        headers["Authorization"] = "Bearer " + token
    body = data if data is None or isinstance(data, bytes) else json.dumps(data).encode()
    req = request.Request(base + path, method=method, headers=headers, data=body)
    try:
        response = http_client.open(req, timeout=8)
    except error.HTTPError as exc:
        response = exc
    with response:
        if response.status not in expected:
            raise RuntimeError(f"{method} {path.split('?')[0]} returned HTTP {response.status}, expected {expected}")
        raw = response.read()
    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return raw


def claims(token):
    payload = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))


def totp(secret):
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.digest(key, struct.pack(">Q", int(time.time()) // 30), "sha1")
    offset = digest[-1] & 15
    return str((int.from_bytes(digest[offset:offset + 4], "big") & 0x7fffffff) % 10**6).zfill(6)


def verify_factor(auth, token, factor):
    if int(time.time()) % 30 > 27:
        time.sleep(3)
    route = "/factors/" + factor["id"]
    challenge = http(auth, route + "/challenge", "POST", {}, token, expected=(200, 201))
    result = http(auth, route + "/verify", "POST", {
        "challenge_id": challenge["id"], "code": totp(factor["totp"]["secret"]),
    }, token)
    return result["access_token"]


def read_email(mail):
    wait_for(lambda: http(mail, "/api/v1/messages")["total"] > 0, "fixture mail delivery")
    message_id = http(mail, "/api/v1/messages")["messages"][0]["ID"]
    message = http(mail, "/api/v1/message/" + message_id)
    link = re.search(r'[?&]token=([^&\s"<>]+)', message["Text"] + message["HTML"])
    code = re.search(r">\s*([0-9]{6})\s*<", message["HTML"])
    assert link and code, "Expected the rendered verification link and six-digit code"
    http(mail, "/api/v1/messages", "DELETE", {"IDs": [message_id]}, expected=(200, 204))
    return parse.unquote(link[1]), code[1]


def start_auth(fixture, templates):
    mail = fixture.start("mail", "axllent/mailpit", port=8025)
    serve = """
const fs = require('node:fs');
require('node:http').createServer((req, res) => {
  const name = { '/magic': 'magic_link', '/recovery': 'recovery' }[req.url];
  if (!name) { res.writeHead(404).end(); return; }
  res.end(fs.readFileSync('/tmp/' + name + '.html'));
}).listen(8080);
"""
    fixture.start("templates", "node:24-alpine", command=["node", "-e", serve])
    for file in ("magic_link.html", "recovery.html"):
        fixture.docker("cp", str(templates / file), fixture.name("templates") + ":/tmp/" + file)
    auth = fixture.start("auth", REGISTRY + "gotrue:v2.197.0", {
        "API_EXTERNAL_URL": "http://auth:9999",
        "GOTRUE_API_HOST": "0.0.0.0", "GOTRUE_API_PORT": "9999",
        "GOTRUE_DB_DRIVER": "postgres",
        "GOTRUE_DB_DATABASE_URL": f"postgres://supabase_auth_admin:{fixture.password}@db:5432/postgres",
        "GOTRUE_SITE_URL": "http://localhost", "GOTRUE_DISABLE_SIGNUP": "true",
        "GOTRUE_JWT_SECRET": fixture.jwt_key, "GOTRUE_JWT_AUD": "authenticated",
        "GOTRUE_JWT_ADMIN_ROLES": "service_role", "GOTRUE_EXTERNAL_EMAIL_ENABLED": "true",
        "GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED": "false",
        "GOTRUE_MFA_TOTP_ENROLL_ENABLED": "true", "GOTRUE_MFA_TOTP_VERIFY_ENABLED": "true",
        "GOTRUE_SMTP_HOST": "mail", "GOTRUE_SMTP_PORT": "1025",
        "GOTRUE_SMTP_ADMIN_EMAIL": "auth@example.invalid", "GOTRUE_SMTP_MAX_FREQUENCY": "1s",
        "GOTRUE_MAILER_TEMPLATES_MAGIC_LINK": "http://templates:8080/magic",
        "GOTRUE_MAILER_TEMPLATES_RECOVERY": "http://templates:8080/recovery",
    }, 9999)
    wait_for(lambda: http(auth, "/health"), "GoTrue")
    return auth, mail


def prepare_boundary(fixture, user, factor, token, scene_version=2):
    for name in ("001_admin_users", "002_admin_access", "003_media_assets", "004_photography"):
        fixture.sql((SCHEMAS / (name + ".sql")).read_text())
    scenes = SCHEMAS / "studio-to-viewer-3d-scenes"
    for name in ("01_schema", "02_lifecycle", "03_storage_guard", "05_capacity_rpc",
                 "06_creations_dashboard", "07_short_links_dated_storage"):
        if int(name[:2]) <= scene_version:
            fixture.sql((scenes / (name + ".sql")).read_text())
    fixture.sql((SCHEMAS / "005_admin_boundary.sql").read_text())
    uid, fid = uuid.UUID(user), uuid.UUID(factor["id"])
    fixture.sql(f"insert into public.admin_users(user_id,role) values ('{uid}','admin');"
                "insert into private.admin_access_bindings(user_id,access_subject,pinned_factor_id)"
                f" values ('{uid}','fixture-sub','{fid}');")
    assert session_context(fixture, user, token)["verified_session_factor"]
    fixture.sql((SCHEMAS / "006_admin_boundary_cutover.sql").read_text())


def session_context(fixture, user, token):
    uid, sid = uuid.UUID(user), uuid.UUID(claims(token)["session_id"])
    return json.loads(fixture.sql(f"select public.admin_session_context('{uid}','{sid}','fixture-sub');"))


def provision_admin(fixture, auth):
    email = "operator@example.invalid"
    account = http(auth, "/admin/users", "POST", {
        "email": email, "password": fixture.password, "email_confirm": True,
    }, fixture.token("service_role"))
    login = http(auth, "/token?grant_type=password", "POST", {"email": email, "password": fixture.password})
    factor = http(auth, "/factors", "POST", {"factor_type": "totp"}, login["access_token"])
    verified = verify_factor(auth, login["access_token"], factor)
    assert http(auth, "/user", token=verified)["factors"][0]["status"] == "verified"
    return account["id"], email, factor, verified


def auth_checks(fixture, templates):
    auth, mail = start_auth(fixture, templates)
    assert http(auth, "/settings")["disable_signup"] is True
    for endpoint, data in [
        ("/signup", {"email": "new@example.invalid", "password": fixture.password}),
        ("/otp", {"email": "new@example.invalid", "create_user": True}),
        ("/signup", {}),
    ]:
        http(auth, endpoint, "POST", data, expected=(400, 403, 422))
    assert fixture.sql("select count(*) from auth.users") == "0"
    user, email, factor, verified = provision_admin(fixture, auth)
    prepare_boundary(fixture, user, factor, verified)
    print("PASS closed signup, administrative provisioning, existing login, TOTP, operator pin and SQL cutover", flush=True)
    for kind, endpoint in (("recovery", "/recover"), ("email", "/otp")):
        http(auth, endpoint, "POST", {"email": email, "create_user": False})
        link, code = read_email(mail)
        data = {"type": kind, "email": email, "token": code} if kind == "email" else {"type": kind, "token_hash": link}
        session = http(auth, "/verify", "POST", data)
        token = session["access_token"]
        assert claims(token)["aal"] == "aal1" and session["user"]["id"] == user
        assert session_context(fixture, user, token)["verified_session_factor"] is False
        http(auth, "/factors/" + factor["id"], "DELETE", token=token, expected=(400, 401, 403, 422))
        if kind == "recovery":
            password = secrets.token_hex(24)
            http(auth, "/user", "PUT", {"password": password}, token, expected=(401, 403))
            # Use the next TOTP interval to avoid replaying the enrollment code.
            time.sleep(31)
            upgraded = verify_factor(auth, token, factor)
            assert session_context(fixture, user, upgraded)["verified_session_factor"]
            assert http(auth, "/user", "PUT", {"password": password}, upgraded)["id"] == user
            login = http(auth, "/token?grant_type=password", "POST", {"email": email, "password": password})
            assert login["user"]["id"] == user and any(
                row["id"] == factor["id"] and row["status"] == "verified" for row in login["user"]["factors"]
            )
            print("PASS recovery password change refused at AAL1, accepted after TOTP with UUID and factor preserved", flush=True)
        print(f"PASS {kind} mail delivery, verification, AAL1 Admin denial and factor removal denial", flush=True)


def start_storage(fixture, version, volume="media"):
    url = fixture.start("storage", REGISTRY + "storage-api:v" + version, {
        "ANON_KEY": fixture.token("anon"), "SERVICE_KEY": fixture.token("service_role"),
        "AUTH_JWT_SECRET": fixture.jwt_key, "PGRST_JWT_SECRET": fixture.jwt_key,
        "DATABASE_URL": f"postgres://supabase_storage_admin:{fixture.password}@db:5432/postgres",
        "POSTGREST_URL": "http://rest:3000", "STORAGE_BACKEND": "file",
        "FILE_STORAGE_BACKEND_PATH": "/var/lib/storage", "GLOBAL_S3_BUCKET": "fixture",
        "REGION": "local", "TENANT_ID": "fixture", "FILE_SIZE_LIMIT": "52428800",
        "ENABLE_IMAGE_TRANSFORMATION": "false", "STORAGE_PUBLIC_URL": "http://storage:5000",
    }, 5000, [fixture.name(volume) + ":/var/lib/storage"])
    wait_for(lambda: http(url, "/status") is not None, "Storage " + version)
    return url


def create_bucket(fixture, url):
    http(url, "/bucket", "POST", {
        "id": BUCKET, "name": BUCKET, "public": False,
        "file_size_limit": 33554432, "allowed_mime_types": MIME_TYPES,
    }, fixture.token("service_role"))


def storage_checks(fixture):
    service = fixture.token("service_role")
    obj = "/object/" + BUCKET + "/2026/11/fixture.webp"
    data = b"RIFF" + bytes(4) + b"WEBPfixture"
    for phase, version in (("seed", "1.81.0"), ("upgrade", "1.98.7"), ("restore", "1.81.0")):
        url = start_storage(fixture, version, "media-copy" if phase == "restore" else "media")
        if phase == "seed":
            create_bucket(fixture, url)
            http(url, obj, "POST", data, service, "image/webp")
        bucket = http(url, "/bucket/" + BUCKET, token=service)
        assert bucket["public"] is False and bucket["file_size_limit"] == 33554432
        assert set(bucket["allowed_mime_types"]) == set(MIME_TYPES)
        assert http(url, obj, token=service) == data
        http(url, obj, token=fixture.token("anon"), expected=(400, 401, 403, 404))
        if phase == "upgrade":
            http(url, obj + "2", "POST", data, service, "image/webp")
            assert http(url, obj + "2", token=service) == data
            http(url, obj + "2", "DELETE", token=service)
            http(url, obj + "3", "POST", b"fixture", service, "text/plain", expected=(400, 403, 415))
        print(f"PASS Storage {phase} on {version}, private bytes and bucket restrictions", flush=True)
        fixture.stop("storage")
        if phase == "seed":
            fixture.docker("stop", fixture.name("db"))
            for label in ("dbdata", "media"):
                fixture.docker("run", "--rm", "--network", "none",
                               "-v", fixture.name(label) + ":/source:ro",
                               "-v", fixture.name(label + "-copy") + ":/backup", "node:24-alpine",
                               "cp", "-a", "/source/.", "/backup/")
            fixture.docker("start", fixture.name("db"))
            wait_for(lambda: fixture.sql("select 1") == "1", "restarted database")
        if phase == "upgrade":
            fixture.stop("db")
            fixture.start_database("dbdata-copy")
    print("PASS matched cold database and object-volume backup restored on previous release", flush=True)


def viewer_checks(fixture, templates, viewer, version):
    auth, _mail = start_auth(fixture, templates)
    user, _email, factor, verified = provision_admin(fixture, auth)
    storage_url = start_storage(fixture, "1.81.0")
    create_bucket(fixture, storage_url)
    prepare_boundary(fixture, user, factor, verified, version)
    rest = fixture.start("rest", REGISTRY + "postgrest:v14.18", {
        "PGRST_DB_URI": f"postgres://authenticator:{fixture.password}@db:5432/postgres",
        "PGRST_DB_SCHEMAS": "public", "PGRST_DB_ANON_ROLE": "anon", "PGRST_JWT_SECRET": fixture.jwt_key,
    }, 3000)
    wait_for(lambda: http(rest, "/", token=fixture.token("service_role")), "PostgREST")
    with tempfile.TemporaryDirectory(prefix="jm-viewer-fixture-") as directory:
        source = viewer / "apps/preview-api"
        if version == 6:
            # Schema 06 needs the receiver that produced the historical links.
            revision = "6c7264dfe75012f7d38212468358f4adf86188ca"
            archive = Path(directory) / "historical.tar"
            subprocess.run(["git", "-C", str(viewer), "archive", "--output", str(archive), revision,
                            "apps/preview-api/src", "apps/preview-api/test/fixtures.mjs"], check=True)
            with tarfile.open(archive) as tar:
                tar.extractall(directory, filter="data")
            source = Path(directory) / "apps/preview-api"
            (source / "node_modules").symlink_to(viewer / "apps/preview-api/node_modules")
        actor = {"p_user_id": user, "p_session_id": claims(verified)["session_id"], "p_access_subject": "fixture-sub"}
        env = {"PATH": os.environ["PATH"], "VIEWER_SOURCE": str(source), "REST_URL": rest,
               "SERVICE_JWT": fixture.token("service_role"), "ADMIN_JWT": fixture.token("joemore_admin_backend"),
               "VERIFIED_ACTOR": json.dumps(actor), "FIXTURE_DIRECTORY": directory, "SCENE_SCHEMA": str(version)}
        command = ["node", str(Path(__file__).with_name("viewer_stack_fixture.mjs"))]
        for phase in ("before", "after"):
            subprocess.run(command, check=True, env={**env, "PHASE": phase, "STORAGE_URL": storage_url})
            assert fixture.sql("select count(*) from storage.objects where bucket_id='s2v__creation_media'") == "3"
            if phase == "before":
                fixture.stop("storage")
                storage_url = start_storage(fixture, "1.98.7")
        print("PASS historical private WebP bytes, new publishing, preview, expiry, cleanup and surviving inventory", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--docker-context", required=True, help="Named local Docker context with a Unix socket")
    parser.add_argument("--stack-dir", required=True, type=Path, help="Reviewed joemore.com Supabase stack directory")
    parser.add_argument("--viewer-dir", type=Path, help="Viewer checkout with receiver dependencies installed")
    parser.add_argument("--viewer-schema", type=int, choices=(6, 7), help="Run the full Viewer publishing upgrade scenario")
    args = parser.parse_args()
    if bool(args.viewer_dir) != bool(args.viewer_schema):
        parser.error("Supply --viewer-dir together with --viewer-schema")
    if args.viewer_dir and not (args.viewer_dir / "apps/preview-api/node_modules/sharp").is_dir():
        parser.error("Install the Viewer receiver dependencies first")
    if not __debug__:
        parser.error("Python assertions must be enabled")
    templates = args.stack_dir.resolve() / "auth-email-templates"
    if not all((templates / name).is_file() for name in ("magic_link.html", "recovery.html")):
        parser.error("The stack directory must contain both reviewed auth-email-templates files")

    def interrupted(_signum, _frame):
        raise KeyboardInterrupt()

    signal.signal(signal.SIGTERM, interrupted)
    with ExitStack() as cleanup:
        fixture = Fixture(args.docker_context, cleanup)
        fixture.create_resources()
        fixture.start_database()
        for role in ("supabase_auth_admin", "supabase_storage_admin", "authenticator"):
            fixture.sql(f"alter role {role} password '{fixture.password}'")
        if args.viewer_schema:
            viewer_checks(fixture, templates, args.viewer_dir.resolve(), args.viewer_schema)
        else:
            storage_checks(fixture)
            auth_checks(fixture, templates)


if __name__ == "__main__":
    main()
