"""Test migration 010 and its concurrency guarantees on a fresh socket-only PostgreSQL cluster."""
import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from software_downloads import AUTHOR, SCHEMAS, disposable_database
from software_shop import BROWSE_MIGRATION, COMMAND, MIGRATION, edit, install_seed, stable
from software_test_orders import BUYER, LINES, ORDERS, admin, digest, identity, install_auth


def call(db, action, data, error=None):
    payload = json.dumps(data).replace("'", "''")
    result = db.sql(f"set role service_role; select public.software_stripe_order('{action}','{payload}')", error)
    return json.loads(result) if result else None


def activity(db, view):
    return json.loads(db.sql(f"set role service_role; select public.software_order_activity('{view}')"))


def check_activity_filter(db, live, sandbox, simulation):
    # Deliberately interleave both payment statuses and modes.
    db.sql("""
      insert into software_order_private.stripe_attempts
        (attempt_id,reference,mode,status,quote,lines,currency,amount_total,created_at)
      select gen_random_uuid(),'fixture-' || m || '-' || s,m,s,'[]','[]','USD',2500,now()-interval '2 days'
      from unnest(array['test','live']) m cross join unnest(array['pending','expired']) s
    """)
    for view, references, modes in [
        ("live", {live}, {"live"}), ("test", {sandbox,simulation}, {"test"}), ("all", {live,sandbox,simulation}, {"live","test"})
    ]:
        result = activity(db, view)
        assert {o["reference"] for o in result["orders"]} == references
        assert {(a["mode"],a["status"]) for a in result["checkouts"]} == {
            (mode,status) for mode in modes for status in ("pending","expired")}
    db.sql("""
      insert into software_order_private.stripe_attempts(attempt_id,mode,quote,lines,currency,amount_total)
      select gen_random_uuid(),'test','[]','[]','USD',2500 from generate_series(1,101)
    """)
    assert len(activity(db, "all")["checkouts"]) == 100
    assert {a["reference"] for a in activity(db, "live")["checkouts"]} == {"fixture-live-pending","fixture-live-expired"}
    assert activity(db, "invalid") == activity(db, "live")
    # Both unfiltered functions still serve the already deployed Admin after 011.
    assert {o["reference"] for o in admin(db, "list")} == {live,sandbox,simulation}
    assert len(call(db, "unfulfilled", {})) == 100
    print("PASS Live, Test activity, All, historical simulation, older live unpaid rows beyond 100 sandbox attempts, legacy callers")


def exercise(db):
    install_seed(db)
    stable(db, COMMAND, 400)
    db.sql(MIGRATION)
    db.sql(BROWSE_MIGRATION)
    install_auth(db)
    db.sql(ORDERS)
    db.sql(LINES)
    gallery = db.sql("select id from public.software_products where studio_scene_id='gallery-of-you'")
    stable(db, gallery, 800)
    for pid in (COMMAND, gallery):
        edit(db, pid, price_minor=2500, currency="USD")
    command = dict(product_id=COMMAND,quantity=1,expected_version="1.0.0",expected_unit_price_minor=2500,expected_currency="USD")
    second = command | dict(product_id=gallery, quantity=2)
    legacy = admin(db, "create", created_by=AUTHOR,recipient=BUYER,request_id=str(uuid4()),lines=[command])
    db.sql((SCHEMAS / "010_software_stripe_checkout.sql").read_text())
    check = SCHEMAS.parent / "tests/verify_010_software_stripe_checkout.sql"
    assert db.sql(check.read_text()).split("|") == ["t"] * 10
    migrated = admin(db, "get", order_id=legacy["id"])
    assert migrated["order_kind"] == "simulation" and migrated["paid_at"] is None
    assert migrated["transaction_minor"] == migrated["amount_charged_minor"] == 0
    assert all(migrated[key] == value for key, value in legacy.items() if key != "lines")
    for role in ("anon", "authenticated"):
        db.sql(f"set role {role}; select public.software_stripe_order('reserve','{{}}')", "42501")
        db.sql(f"set role {role}; select * from software_order_private.stripe_attempts", "42501")
    print("PASS migration, verification, simulation compatibility and restricted RPC/table grants")

    db.sql((SCHEMAS / "011_software_order_activity.sql").read_text())
    verify_activity = SCHEMAS.parent / "tests/verify_011_software_order_activity.sql"
    assert db.sql(verify_activity.read_text()).split("|") == ["t"] * 6
    for role in ("anon", "authenticated"):
        db.sql(f"set role {role}; select public.software_order_activity('all')", "42501")
    assert activity(db, "live") == {"orders": [], "checkouts": []}

    attempt = dict(attempt_id=str(uuid4()), mode="test", lines=[command, second])
    stale = call(db, "reserve", attempt | {"attempt_id":str(uuid4())})
    db.sql(f"update software_order_private.stripe_attempts set created_at=now()-interval '25 hours' where order_id='{stale['order_id']}'")
    call(db,"reserve",attempt | {"attempt_id":stale["attempt_id"]},"40001")
    for value in (0,1000,1.5,"2"):
        call(db, "reserve", attempt | {"lines":[command | {"quantity":value}]}, "22023")
    call(db, "reserve", attempt | {"lines":[command,command]}, "22023")
    call(db, "reserve", attempt | {"lines":[command | {"expected_unit_price_minor":1}]}, "40001")
    for currency in ("ISK","UGX","AFN","KWD","ZZZ"):
        edit(db, gallery, currency=currency)
        call(db,"reserve",attempt | {"lines":[second | {"expected_currency":currency}]},"23514")
    edit(db, gallery, currency="JPY")
    call(db, "reserve", attempt | {"lines":[command,second | {"expected_currency":"JPY"}]}, "22023")
    yen = call(db,"reserve",attempt | {"attempt_id":str(uuid4()),"lines":[second | {"expected_currency":"JPY"}]})
    assert yen["amount_total"]==5000 and yen["currency"]=="JPY"
    edit(db, gallery, currency="USD")
    with ThreadPoolExecutor(max_workers=3) as pool:
        a,b,c = list(pool.map(lambda _: call(db, "reserve", attempt), range(3)))
    assert a==b==c and a["status"]=="pending" and a["amount_total"]==7500 and a["reference"].startswith("PAY-")
    assert call(db, "reserve", attempt | {"lines":[second,command]}) == a
    call(db, "reserve", attempt | {"lines":[command]}, "23505")
    oid = a["order_id"]
    sid = "cs_test_checkout010"
    binding = dict(mode="test",order_id=oid,session_id=sid,session_url="https://checkout.stripe.com/c/pay/fixture",
                   expires_at="2099-01-01T00:00:00Z")
    call(db, "bind", binding | {"session_id":"cs_live_wrong"}, "22023")
    assert call(db, "status", {"mode":"test","session_id":sid}) is None
    bound = call(db, "bind", binding)
    assert bound == call(db, "bind", binding)
    call(db, "bind", binding | {"session_id":"cs_test_different"}, "23505")
    assert call(db, "status", {"mode":"test","session_id":sid}) == {"status":"pending"}
    edit(db, COMMAND, included_in_shop=False)
    call(db, "reserve", attempt, "40001")
    edit(db, COMMAND, included_in_shop=True)
    print("PASS authoritative quote, mixed currency, quantity, concurrent reservation, bind and stale retry")

    event = dict(mode="test",order_id=oid,attempt_id=a["attempt_id"],session_id=sid,currency="usd",amount_total=7500,
                 recipient=BUYER,event_type="checkout.session.completed",event_id="evt_paying",payment_status="paid",
                 payment_intent="pi_fixture010",paid_at="2026-12-01T12:00:00Z")
    for name,value in (("amount_total",1),("currency","JPY"),("mode","live"),("session_id","cs_test_other"),("attempt_id",str(uuid4()))):
        call(db,"event",event | {name:value},"40001")
    unpaid = call(db, "event", event | {"event_id":"evt_unpaid","payment_status":"unpaid"})
    assert unpaid["status"]=="pending" and unpaid["delivery_id"] is None and not admin(db,"get",order_id=oid)
    expired = event | dict(event_type="checkout.session.expired",payment_status="unpaid",event_id="evt_expired",recipient=None)
    assert call(db,"event",expired)["status"]=="expired"
    assert not admin(db,"get",order_id=oid) and any(x["reference"]==a["reference"] for x in call(db,"unfulfilled",{}))
    edit(db, COMMAND, price_minor=9999)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda eid: call(db, "event", event | {"event_id":eid}),
                                ["evt_paying","evt_paying","evt_paying_again","evt_paying_third"]))
    assert all(r==results[0] and r["status"]=="paid" for r in results)
    assert call(db,"event",expired | {"event_id":"evt_late_expiry"}) == results[0]
    paid = admin(db,"get",order_id=oid)
    assert paid["reference"]==a["reference"] and paid["paid_at"].startswith("2026-12-01T12:00:00")
    assert paid["order_kind"]=="stripe_test" and [l["transaction_minor"] for l in paid["lines"]]==[2500,5000]
    assert all(l["amount_charged_minor"]==0 and "object_key" not in l for l in paid["lines"])
    for table,num in (("test_entitlements",1),("test_deliveries",1),("test_order_lines",2),("stripe_events",6)):
        assert db.sql(f"select count(*) from software_order_private.{table} where order_id='{oid}'") == str(num)
    assert call(db,"reserve",attempt)["status"]=="paid"
    assert call(db,"status",dict(mode="live",session_id=sid)) is None
    assert json.loads(db.sql(identity() + "select public.software_my_test_orders()"))==[]
    assert not db.sql(f"set role anon; select public.software_test_order('{a['reference']}',null)")
    print("PASS paid-only transition, immutable money, same/different event replay, stale expiry and grantless access denial")

    delivery = dict(order_id=oid,delivery_id=paid["delivery_id"])
    work = delivery | {"delivery_status":"pending"}
    assert call(db,"due",{})==[work]
    assert call(db,"due",{"mode":"test"})==[work] and call(db,"due",{"mode":"live"})==[]
    for bad_mode in ("off",None,True):
        call(db,"due",{"mode":bad_mode},"22023")
    for malformed in (None,"test",[]):
        call(db,"due",malformed,"22023")
    token = "a"*43
    start = delivery | {"token_digest":digest(token)}
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: admin(db, "begin_delivery", **start), range(2)))==[False,True]
    assert call(db,"due",{})==[]
    admin(db,"finish_delivery",**delivery,success=False,error="Capture temporarily unavailable")
    assert call(db,"due",{})==[]
    assert not call(db,"retry",delivery | {"automatic":True})
    db.sql(f"update software_order_private.test_deliveries set started_at=now()-interval '3 minutes' where order_id='{oid}'")
    assert call(db,"due",{}) == [delivery | {"delivery_status":"failed"}]
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: call(db,"retry",delivery | {"automatic":True}), range(2)))==[False,True]
    assert not admin(db,"begin_delivery",**(start | {"token_digest":digest("b"*43)}))
    assert admin(db,"begin_delivery",**start)
    admin(db,"finish_delivery",**delivery,success=False,unknown=True,error="Acceptance unknown")
    assert call(db,"retry",delivery)
    db.sql(f"update software_order_private.test_deliveries set first_started_at=now()-interval '25 hours' where order_id='{oid}'")
    assert not call(db,"retry",delivery) and call(db,"due",{})==[] and not admin(db,"begin_delivery",**start)
    assert admin(db,"get",order_id=oid)["delivery_status"]=="unknown"
    print("PASS one leased delivery, backoff, same-ID recovery and provider uncertainty cutoff")

    live_args = attempt | {"attempt_id":str(uuid4()),"mode":"live","lines":[second]}
    live = call(db,"reserve",live_args)
    live_bind = binding | {"mode":"live","order_id":live["order_id"],"session_id":"cs_live_sqlfixture"}
    call(db,"bind",live_bind)
    live_event = event | dict(mode="live",attempt_id=live["attempt_id"],order_id=live["order_id"],
        session_id=live_bind["session_id"],amount_total=5000,payment_intent="pi_local_fixture_live_mode")
    call(db,"event",live_event)
    details = admin(db,"get",order_id=live["order_id"])
    assert details["order_kind"]=="stripe_live" and details["amount_charged_minor"]==details["transaction_minor"]==5000
    print("PASS isolated SQL fixture accounting for live mode (no Stripe API operation)")
    check_activity_filter(db, details["reference"], paid["reference"], migrated["reference"])


if __name__ == "__main__":
    with disposable_database() as database:
        exercise(database)
