"""Rehearse 015 with pre-tier receipts and open sessions in a new socket-only Postgres cluster."""
import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from software_downloads import AUTHOR, SCHEMAS, disposable_database, run
from software_shop import COMMAND, browse, edit, install_seed, shop, stable
from software_stripe_checkout import activity, call
from software_test_orders import BUYER, admin, install_auth


def line(product, currency, amount, quantity=1):
    return dict(product_id=product, quantity=quantity, expected_version="1.0.0",
                expected_unit_price_minor=amount, expected_currency=currency)


def simulate(db, lines):
    return admin(db, "create", created_by=AUTHOR, recipient=BUYER, request_id=str(uuid4()), lines=lines)


def bind(db, reservation):
    return call(db, "bind", dict(mode="test", order_id=reservation["order_id"], session_id="cs_test_" + uuid4().hex,
                                 session_url="https://checkout.stripe.com/c/pay/fixture", expires_at="2099-01-01"))


def complete(db, session):
    payment = dict(mode="test", order_id=session["order_id"], attempt_id=session["attempt_id"],
                   session_id=session["session_id"], currency=session["currency"], amount_total=session["amount_total"],
                   recipient=BUYER, event_type="checkout.session.completed", event_id="evt_" + uuid4().hex,
                   payment_status="paid", payment_intent="pi_" + uuid4().hex)
    assert call(db, "event", payment) == call(db, "event", payment)
    return admin(db, "get", order_id=session["order_id"])


def jpy_edit(tier, amount):
    return f"""select public.software_price_write('{AUTHOR}', 'price', jsonb_build_object(
        'id','{tier}','currency','JPY','amount_minor',{amount},'expected_minor_units',0,
        'revision',a.revision,'updated_at',a.updated_at))
        from public.software_price_tier_amounts a where a.tier_id='{tier}' and a.currency='JPY'"""


def check(db):
    install_seed(db)
    install_auth(db)
    for number in range(6, 15):
        db.sql(next(SCHEMAS.glob(f"{number:03}_*.sql")).read_text())
    gallery = db.sql("select id from public.software_products where studio_scene_id='gallery-of-you'")
    for product in (COMMAND, gallery):
        stable(db, product, 400)
        edit(db, product, included_in_shop=True, currency="USD", price_minor=2500)
    legacy_line = line(COMMAND, "USD", 2500)
    legacy_receipt = simulate(db, [legacy_line])
    legacy_session = bind(db, call(db, "reserve", dict(attempt_id=str(uuid4()), mode="test", lines=[legacy_line])))

    migration = (SCHEMAS / "015_software_product_price_tiers.sql").read_text()
    db.sql(migration, "Verify active Tier 8")
    assert db.sql("select count(*) from information_schema.columns where table_name='software_products' and column_name='price_tier_id'") == "0"
    tier = db.sql("select id from public.software_price_tiers where label='Tier 8'")
    for code, amount, digits in [("USD", 2599, 2), ("JPY", 4204, 0)]:
        db.sql(f"""select public.software_price_write('{AUTHOR}','price',jsonb_build_object(
            'id','{tier}','currency','{code}','amount_minor',{amount},'expected_minor_units',{digits},
            'revision',null,'updated_at',null))""")
    db.sql(migration)
    assert db.sql(f"select count(*) from public.software_products where price_tier_id='{tier}'") == "2"
    for role in ("anon", "authenticated"):
        assert db.sql(f"set role {role}; select count(*) from public.software_shop_currencies") == "9"
        db.sql(f"set role {role}; select * from public.software_price_history", "42501")
        db.sql(f"set role {role}; select public.software_save_tier_product('edit_product','{{}}')", "42501")
    assert all(p["prices"] == [] and p["price_tier_id"] is None for p in browse(db) if p["availability"] == "coming_soon")
    assert admin(db, "get", order_id=legacy_receipt["id"]) == legacy_receipt
    assert complete(db, legacy_session)["lines"][0]["unit_price_minor"] == 2500
    assert db.sql("select count(*) from software_order_private.test_order_lines where price_history_id is null") == "2"
    run(db, "create_product", "22023", slug="no-tier", title="Test", product_type="other", created_by=AUTHOR)
    made = run(db, "create_product", slug="with-tier", title="Test", product_type="other", created_by=AUTHOR, price_tier_id=tier)
    assert made["price_tier_id"] == tier
    edit(db, made["id"], "22023", price_minor=1, currency="GBP")
    assert edit(db, made["id"], price_tier_id=tier)["price_tier_id"] == tier
    print("PASS missing price rolls back, two assigned products, six unassigned previews, grants, pre-tier receipt and open session")

    products = shop(db)
    assert len(products) == 2
    for code, amount in [("GBP", 1999), ("USD", 2599), ("JPY", 4204)]:
        lines = []
        for row in sorted(products, key=lambda p: p["slug"]):
            price = next(p for p in row["prices"] if p["currency"] == code)
            assert price["amount_minor"] == amount and row["price_tier_id"] == tier
            lines.append(line(row["id"], code, amount, 1 if row["id"] == COMMAND else 2) |
                         dict(expected_price_tier_id=tier, expected_price_history_id=price["price_history_id"]))
        request = dict(attempt_id=str(uuid4()), mode="test", lines=lines)
        reserved = call(db, "reserve", request)
        assert reserved["currency"] == code and reserved["amount_total"] == amount * 3
        assert reserved == call(db, "reserve", request | dict(lines=list(reversed(lines))))
    for change in [dict(expected_price_tier_id=str(uuid4())), dict(expected_price_history_id=str(uuid4())),
                   dict(expected_unit_price_minor=1), dict(expected_currency="BRL")]:
        call(db, "reserve", dict(mode="test", attempt_id=str(uuid4()), lines=[lines[0] | change]), "40001")
    unbound_attempt = request | dict(attempt_id=str(uuid4()))
    call(db, "reserve", unbound_attempt)
    session = bind(db, reserved)
    simulated = simulate(db, [line(COMMAND, "GBP", 1999)])
    assert db.sql(f"select price_history_id is not null from software_order_private.test_order_lines where order_id='{simulated['id']}'") == "t"
    # Hold the tier lock across the start of another reservation. Once the edit commits,
    # the waiting checkout must re-read the foreign price and its monetary history together.
    racing = json.dumps(request | dict(attempt_id=str(uuid4())))
    with ThreadPoolExecutor(max_workers=1) as workers:
        with db.hold(jpy_edit(tier, 4300)):
            pending = workers.submit(db.sql, "set application_name='creation-test-waiter'; set role service_role; "
                                     f"select public.software_stripe_order('reserve','{racing}')", "40001")
            db.wait_for_lock()
        pending.result()
    assert call(db, "reserve", request) == session
    call(db, "reserve", unbound_attempt, "40001")
    call(db, "reserve", request | dict(attempt_id=str(uuid4())), "40001")
    receipt = complete(db, session)
    assert len(receipt["lines"]) == 2 and sum(l["transaction_minor"] for l in receipt["lines"]) == 12612
    assert {l["quantity"] for l in receipt["lines"]} == {1, 2}
    assert db.sql(f"""select count(*) from software_order_private.test_order_lines l join public.software_price_history h
      on l.price_history_id=h.id and l.price_tier_id=h.tier_id and l.currency=h.currency
      where l.order_id='{session["order_id"]}' and l.unit_price_minor=4204 and h.new_amount_minor=4204""") == "2"
    db.sql(jpy_edit(tier, 4400))
    assert all(next(p["amount_minor"] for p in row["prices"] if p["currency"]=="JPY")==4400 for row in shop(db))
    assert admin(db, "get", order_id=session["order_id"]) == receipt
    assert session["reference"] in {o["reference"] for o in activity(db, "test")["orders"]}
    db.sql(f"select public.software_price_write('{AUTHOR}','currency',jsonb_build_object('currency','JPY','enabled',false,'revision',revision)) from public.software_price_currencies where code='JPY'")
    assert all(all(p["currency"] != "JPY" for p in row["prices"]) for row in shop(db))
    db.sql("update public.software_price_currencies set minor_digits=3 where code='CNY'")
    db.sql(f"select public.software_price_write('{AUTHOR}','currency',jsonb_build_object('currency','CNY','enabled',true,'revision',revision)) from public.software_price_currencies where code='CNY'")
    db.sql(f"""select public.software_price_write('{AUTHOR}','price',jsonb_build_object(
        'id','{tier}','currency','CNY','amount_minor',2599,'expected_minor_units',3,'revision',null,'updated_at',null))""")
    version = db.sql(f"select id from public.software_price_history where currency='CNY' and tier_id='{tier}'")
    mismatched = line(COMMAND, "CNY", 2599) | dict(expected_price_tier_id=tier, expected_price_history_id=version)
    call(db, "reserve", dict(mode="test", attempt_id=str(uuid4()), lines=[mismatched]), "23514")
    db.sql(f"select public.software_price_write('{AUTHOR}','tier',jsonb_build_object('id','{tier}','archived',true,'revision',revision)) from public.software_price_tiers where id='{tier}'")
    assert all(row["prices"] == [] and row["price_minor"] is None for row in shop(db))
    run(db, "create_product", "22023", slug="archived-tier", title="Test", product_type="other", created_by=AUTHOR, price_tier_id=tier)
    print("PASS GBP 5997, USD 7797, JPY 12612, stale quotes, duplicate fulfilment, price edits before and after payment, disable and archive")


if __name__ == "__main__":
    with disposable_database() as database:
        check(database)
