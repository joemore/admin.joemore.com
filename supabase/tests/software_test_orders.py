"""Exercise schema 008 in a new socket-only PostgreSQL cluster; no external mail or storage."""
import hashlib
import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from software_downloads import AUTHOR, CUSTOMER, SCHEMAS, disposable_database, file, release, run, verify
from software_shop import BROWSE_MIGRATION, COMMAND, MIGRATION, edit, install_seed, stable

ORDERS = (SCHEMAS / "008_software_test_orders.sql").read_text()
BUYER = "test-recipient@example.invalid"
SESSION = str(uuid4())
OTHER = str(uuid4())
OTHER_SESSION = str(uuid4())


def install_auth(db):
    # Extend the smaller 005 auth fixture with the portions of GoTrue used for verified ownership.
    db.sql("""
      alter table auth.users add column email text, add column email_confirmed_at timestamptz,
        add column is_anonymous boolean, add column deleted_at timestamptz, add column banned_until timestamptz;
      create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
      create table auth.mfa_factors(user_id uuid,status text);
      create function auth.jwt() returns jsonb language sql stable as
        $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    """)
    db.sql(f"""
      update auth.users set email='{BUYER}',email_confirmed_at=now() where id='{CUSTOMER}';
      insert into auth.users(id,email,email_confirmed_at) values('{OTHER}','other@example.invalid',now());
      insert into auth.sessions values('{SESSION}','{CUSTOMER}',null),('{OTHER_SESSION}','{OTHER}',null);
    """)


def admin(db, action, sqlstate=None, **args):
    payload = json.dumps(args).replace("'", "''")
    raw = db.sql(f"set role service_role; select public.software_test_order_admin('{action}','{payload}')", sqlstate)
    return json.loads(raw) if raw else None


def identity(uid=CUSTOMER, sid=SESSION, **more):
    claims = {"sub": uid, "role": "authenticated", "session_id": sid, "aal": "aal1", "amr": [{"method": "password"}]} | more
    return f"set role authenticated;set request.jwt.claim.sub='{uid}';set request.jwt.claims='{json.dumps(claims)}';"


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def test(db):
    install_seed(db)
    rid = stable(db, COMMAND, 400)
    db.sql(MIGRATION)
    db.sql(BROWSE_MIGRATION)
    install_auth(db)
    db.sql(ORDERS)
    assert not admin(db, "eligible")
    edit(db, COMMAND, price_minor=2500, currency="USD")
    [eligible] = admin(db, "eligible")
    assert eligible["product_id"] == COMMAND and eligible["version"] == "1.0.0"
    for role in ("anon", "authenticated"):
        for action in ("eligible", "list", "create", "begin_delivery", "resend", "revoke"):
            db.sql(f"set role {role};select public.software_test_order_admin('{action}','{{}}')", "42501")
        db.sql(f"set role {role};select * from software_order_private.test_orders", "42501")
        db.sql(f"set role {role};select software_order_private.admin_order('list','{{}}')", "42501")
    db.sql("set role anon;select public.software_claim_test_order('','')", "42501")
    db.sql("set role anon;select public.software_my_test_orders()", "42501")
    print("PASS isolated installation, restricted Admin RPC and tables, verified stable priced eligibility")

    args = dict(created_by=AUTHOR, request_id=str(uuid4()), recipient=BUYER, product_id=COMMAND, quantity=2,
                expected_version="1.0.0", expected_unit_price_minor=2500, expected_currency="USD")
    admin(db, "create", sqlstate="40001", **(args | {"expected_unit_price_minor": 1}))
    admin(db, "create", sqlstate="23514", **(args | {"quantity": 0}))
    admin(db, "create", sqlstate="23514", **(args | {"quantity": 9007199254740991}))
    with ThreadPoolExecutor(max_workers=2) as executor:
        a, b = list(executor.map(lambda _: admin(db, "create", **args), range(2)))
    assert a == b and a["total_minor"] == 5000 and a["delivery_status"] == "pending" and a["reference"].startswith("TEST-")
    admin(db, "create", sqlstate="23505", **(args | {"recipient": "wrong@example.invalid"}))
    assert len(admin(db, "list")) == 1
    oid = a["id"]
    ref = a["reference"]
    first = a["delivery_id"]
    raw, session = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    second = admin(db, "create", **(args | {"request_id": str(uuid4()), "quantity": 100}))
    assert second["total_minor"] == 250000
    print("PASS concurrent idempotent creation, atomic preview mismatch, quantity and reference totals")

    def begin(delivery, token):
        return admin(db, "begin_delivery", order_id=oid, delivery_id=delivery, token_digest=digest(token))

    def exchange(token, cookie, login="set role anon;"):
        return db.sql(login + f"select public.software_exchange_test_order('{ref}','{token}','{digest(cookie)}')") == "t"

    def detail(cookie=None, reference=ref, login="set role anon;"):
        value = f"'{cookie}'" if cookie else "null"
        row = db.sql(login + f"select public.software_test_order('{reference}',{value})")
        return json.loads(row) if row else None

    def claim(cookie, login=identity()):
        return db.sql(login + f"select public.software_claim_test_order('{ref}','{cookie}')") == "t"

    assert begin(first, raw)
    assert not begin(first, raw)
    # Simulate lost provider acknowledgement. A stale lease retains the same provider key & exact token.
    db.sql(f"update software_order_private.test_deliveries set started_at=now()-interval '3 minutes' where id='{first}'")
    assert not begin(first, secrets.token_urlsafe(32)) and begin(first, raw)
    assert admin(db, "finish_delivery", order_id=oid, delivery_id=first, success=False, error="Rejected")
    assert not exchange(raw, session)
    assert not begin(first, raw)
    resend_request = str(uuid4())
    renewed = admin(db, "resend", order_id=oid, request_id=resend_request)
    assert renewed == admin(db, "resend", order_id=oid, request_id=resend_request)
    new_id = renewed["delivery_id"]
    raw = secrets.token_urlsafe(32)
    assert new_id != first and begin(new_id, raw) and not begin(first, raw)
    assert admin(db, "finish_delivery", order_id=oid, delivery_id=new_id, success=False, unknown=True, error="Unconfirmed")
    assert admin(db, "get", order_id=oid)["delivery_status"] == "unknown"
    assert not begin(new_id, raw)
    assert admin(db, "finish_delivery", order_id=oid, delivery_id=new_id, success=True, provider_id="test-receipt")
    assert not begin(new_id, raw)
    assert admin(db, "create", **args)["delivery_id"] == first
    assert exchange(raw, session)
    assert not detail(raw) and not detail(reference=second["reference"], cookie=session)
    row = detail(session)
    assert row["amount_charged_minor"] == 0 and row["total_minor"] == 5000 and row["sha256"] == "ab"*32
    edit(db, COMMAND, price_minor=9500)
    newer = release(db, COMMAND, "2.0.0", "stable")
    verify(db, file(db, newer, name="new-release.zip"))
    run(db, "publish", product_id=COMMAND, release_id=newer)
    run(db, "make_current", product_id=COMMAND, release_id=newer, expected_current_id=rid)
    assert detail(session) == row
    print("PASS delivery recovery and deduplication, failure and resend, receipt, per-order sessions and immutable snapshot/file")

    db.sql(f"update software_order_private.test_deliveries set grant_expires_at=now()-interval '1 second' where id='{new_id}'")
    assert not exchange(raw, session) and not detail(session)
    renewed = admin(db, "resend", order_id=oid, request_id=str(uuid4()))
    raw = secrets.token_urlsafe(32)
    cookie = secrets.token_urlsafe(32)
    assert begin(renewed["delivery_id"], raw)
    assert admin(db, "finish_delivery", order_id=oid, delivery_id=renewed["delivery_id"], success=True, provider_id="renewed")
    assert not detail(session) and exchange(raw, cookie) and detail(cookie)
    wrong = identity(OTHER, OTHER_SESSION)
    assert not claim(cookie, wrong) and not detail(cookie, login=wrong) and not detail(login=wrong)
    assert not exchange(raw, secrets.token_urlsafe(32), wrong)
    assert json.loads(db.sql(wrong + "select public.software_my_test_orders()")) == []
    for invalid in (identity(amr=[{"method":"recovery"}]), identity(sid=str(uuid4()))):
        assert not claim(cookie, invalid) and not detail(cookie, login=invalid)
    db.sql(f"update auth.users set email_confirmed_at=null where id='{CUSTOMER}'")
    assert not claim(cookie)
    db.sql(f"update auth.users set email_confirmed_at=now() where id='{CUSTOMER}';"
           f"insert into auth.mfa_factors values('{CUSTOMER}','verified')")
    assert not claim(cookie)
    signed = identity(aal="aal2")
    assert claim(cookie, signed) and claim(cookie, signed)
    assert detail(login=signed)["reference"] == ref and detail(cookie)
    [owned] = json.loads(db.sql(signed+"select public.software_my_test_orders()"))
    assert owned["id"] == oid and "object_key" not in owned
    # A reassigned address can never rebind an order already claimed by a different account.
    db.sql(f"update auth.users set email='first-holder@example.invalid' where id='{CUSTOMER}';"
           f"update auth.users set email='{BUYER}' where id='{OTHER}'")
    assert not claim(cookie, wrong)
    assert not detail(cookie, login=wrong) and detail(login=signed)
    admin(db, "revoke", order_id=oid)
    assert not claim(cookie, signed) and not detail(login=signed) and not detail(cookie) and not exchange(raw, session)
    assert json.loads(db.sql(signed+"select public.software_my_test_orders()")) == []
    admin(db, "resend", order_id=oid, sqlstate="23514", request_id=str(uuid4()))
    print("PASS expiry and renewal, verified account and MFA, recovery/wrong-account denials, claim replay and revocation")


if __name__ == "__main__":
    with disposable_database() as database:
        test(database)
