"""Verify 013 → 014 on a populated, disposable socket-only PostgreSQL database."""
import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from creations_dashboard import SCHEMAS, disposable_database

TIERS = "public.software_price_tiers"
AMOUNTS = "public.software_price_tier_amounts"
RATES = "public.software_price_fx_rates"
HISTORY = "public.software_price_history"
CURRENCIES = "public.software_price_currencies"
RPC = "public.software_price_write"
ACTOR, SECOND_ACTOR = str(uuid4()), str(uuid4())


def rpc(action, data, actor=ACTOR):
    payload = json.dumps(data).replace("'", "''")
    return f"select {RPC}('{actor}', '{action}', '{payload}'::jsonb)"


def snapshot(db):
    return tuple(db.sql(f"select {columns} from {table} order by {order}") for table, columns, order in [
        (TIERS, "id,label,gbp_minor,archived,revision,updated_at", "id"),
        (AMOUNTS, "tier_id,currency,amount_minor,reviewed_rate_on,revision,updated_at", "tier_id,currency"),
        (RATES, "currency,observed_on,units_per_gbp,fetched_at", "currency,observed_on"),
    ])


def upgrade(db):
    db.sql("""
        create role anon; create role authenticated; create role service_role bypassrls;
        alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
        alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    """)
    db.sql((SCHEMAS / "013_software_price_tiers.sql").read_text())
    db.sql(f"""
        insert into {TIERS}(label, gbp_minor, archived) values ('Archived 013 fixture', 1200, true);
        insert into {RATES}(currency,observed_on,units_per_gbp) values ('BRL','2026-12-07',7.50), ('BRL','2026-12-08',8.25);
        insert into {AMOUNTS}(tier_id,currency,amount_minor,reviewed_rate_on)
          select id, 'BRL', 7000, '2026-12-07' from {TIERS} where archived;
        update {AMOUNTS} set amount_minor=7500;
        update {TIERS} set label='Archived 013 price' where archived;
    """)
    before = snapshot(db)
    migration = (SCHEMAS / "014_software_price_history.sql").read_text()
    db.sql(migration)
    assert snapshot(db) == before
    assert db.sql(f"select array_agg(gbp_minor order by gbp_minor) from {TIERS} where not archived") == "{99,199,299,399,499,999,1499,1999,2499,2999}"
    assert db.sql(f"select string_agg(code,',' order by display_position) from {CURRENCIES} where enabled") == "GBP,USD,AUD,CAD,BRL,EUR,JPY,MXN,NZD"
    assert db.sql(f"select string_agg(code || minor_digits::text,',' order by code) from {CURRENCIES}") == "AUD2,BRL2,CAD2,CNY2,EUR2,GBP2,JPY0,MXN2,NZD2,USD2"
    assert db.sql(f"select count(*) from {AMOUNTS} where currency<>'BRL'") == "0"
    assert db.sql(f"""select count(*),count(distinct id) from {HISTORY}
        where event_type='opening' and actor_kind='migration' and actor_id is null and old_amount_minor is null""") == "12|12"
    assert db.sql(f"""with expected as (
        select id tier_id, 'GBP' currency, gbp_minor amount from {TIERS}
        union all select tier_id,currency,amount_minor from {AMOUNTS}
      ) select count(*) from (select * from expected except all
        select tier_id,currency,new_amount_minor from {HISTORY} where event_type='opening') missing""") == "0"
    assert db.sql(f"""select new_amount_minor from {HISTORY} join {TIERS} on tier_id={TIERS}.id
        where archived and currency='BRL'""") == "7500"
    print("PASS populated 013 upgrade, ten GBP seeds, archived price, revisions, dates, registry and opening versions")


def permissions(db):
    for table in [TIERS, AMOUNTS, CURRENCIES, RATES, HISTORY]:
        assert db.sql(f"select relrowsecurity from pg_class where oid='{table}'::regclass") == "t"
        for role in ["anon", "authenticated"]:
            db.sql(f"set role {role};select * from {table}", "42501")
            db.sql(f"set role {role};insert into {table} default values", "42501")
        if table != RATES:
            for operation in ["insert", "update"]:
                assert db.sql(f"select has_any_column_privilege('service_role','{table}','{operation}')") == "f"
            for operation in ["delete", "truncate"]:
                assert db.sql(f"select has_table_privilege('service_role','{table}','{operation}')") == "f"
    for role in ["anon", "authenticated"]:
        db.sql(f"set role {role};" + rpc("create", {"label": "denied", "gbp_minor": 1}), "42501")
    db.sql(f"set role service_role; select {RPC}(null,'create','{{}}')", "42501")
    for statement in [f"update {HISTORY} set old_label=old_label", f"delete from {HISTORY}", f"truncate {HISTORY}"]:
        db.sql(statement, "55000")
    print("PASS private registry and history, append-only version grants, mandatory actor and atomic-only price writes")


def exercise(db):
    def admin(sql, error=None):
        return db.sql("set role service_role;" + sql, error)

    tier = admin(rpc("create", {"label": "014 test", "gbp_minor": 1000}))
    where = f"tier_id='{tier}'"

    def version(currency):
        row = admin(f"select json_build_object('revision',revision,'updated_at',updated_at) from {AMOUNTS} where {where} and currency='{currency}'")
        return json.loads(row) if row else {"revision": None, "updated_at": None}

    def price(currency, amount, *, digits=2, actor=ACTOR, expected=None, error=None, **more):
        fields = version(currency) if expected is None else expected
        return admin(rpc("price", dict(id=tier, currency=currency, expected_minor_units=digits,
                                       amount_minor=amount, **fields, **more), actor), error)

    def tier_edit(**changes):
        revision = int(admin(f"select revision from {TIERS} where id='{tier}'"))
        admin(rpc("tier", dict(id=tier, revision=revision, **changes)))

    def events(currency):
        return json.loads(admin(f"""select coalesce(json_agg(
            json_build_array(event_type,old_amount_minor,new_amount_minor,actor_id,id,occurred_at) order by sequence
            ),'[]') from {HISTORY} where {where} and currency='{currency}'"""))

    price("EUR", 1299)
    stale = version("EUR")
    price("EUR", 1399, actor=SECOND_ACTOR)
    admin(rpc("clear", dict(id=tier, currency="EUR", **version("EUR"))))
    price("EUR", 1299)
    price("EUR", 1299)
    price("EUR", 1950, expected=stale, error="40001")
    euros = events("EUR")
    assert [e[:4] for e in euros] == [
        ["initial", None, 1299, ACTOR], ["change", 1299, 1399, SECOND_ACTOR],
        ["clear", 1399, None, ACTOR], ["readd", None, 1299, ACTOR],
    ]
    assert len({e[4] for e in euros}) == 4 and all(e[5] for e in euros)

    # Two separate database sessions submit the same current stamp and revision.
    current = version("EUR")
    def compete(amount):
        try:
            price("EUR", amount, expected=current)
            return "saved"
        except RuntimeError as exc:
            if "40001" not in str(exc):
                raise
            return "conflict"
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(compete, [1400, 1500])) == ["conflict", "saved"]
    assert len(events("EUR")) == 5
    admin(f"insert into {RATES}(currency,observed_on,units_per_gbp) values ('EUR','2026-12-08',1.2)")
    admin(rpc("review", dict(id=tier, currency="EUR", reviewed_rate_on="2026-12-08", **version("EUR"))))
    assert len(events("EUR")) == 5
    print("PASS EUR 12.99 → 13.99 → clear → 12.99, distinct immutable IDs, verified actor attribution, no-op, conflict and FX review")

    tier_edit(label="Renamed test", gbp_minor=1100)
    tier_edit(archived=True)
    tier_edit(archived=False)
    assert [e[:3] for e in events("GBP")] == [["initial", None, 1000], ["change", 1000, 1100]]
    assert admin(f"select string_agg(event_type,',' order by sequence) from {HISTORY} where {where} and currency is null") == "rename,archive,restore"
    price("JPY", 1500, digits=0)
    price("JPY", 150050, digits=2, error="40001")
    price("MXN", 24050)
    price("NZD", 1900)
    price("CNY", 7990, error="22023")

    def visibility(enabled):
        revision = int(admin(f"select revision from {CURRENCIES} where code='CNY'"))
        admin(rpc("currency", dict(currency="CNY", enabled=enabled, revision=revision)))
    visibility(True)
    price("CNY", 7990)
    visibility(False)
    assert admin(f"select amount_minor from {AMOUNTS} where {where} and currency='CNY'") == "7990"
    assert len(events("CNY")) == 1
    assert admin(f"""select string_agg(event_type,',' order by sequence) from {HISTORY}
                     where tier_id is null and currency='CNY'""") == "enable,disable"
    assert admin(f"select amount_minor from {AMOUNTS} where {where} and currency='JPY'") == "1500"
    db.sql(f"update {CURRENCIES} set minor_digits=2 where code='JPY'", "23514")
    admin(rpc("clear", dict(id=tier, currency="JPY", **version("JPY"))))
    db.sql(f"update {CURRENCIES} set minor_digits=2 where code='JPY'", "23514")
    db.sql(f"update {CURRENCIES} set enabled=false where code='GBP'", "23514")
    db.sql(f"insert into {RATES}(currency,observed_on,units_per_gbp) values ('GBP',current_date,1)", "23514")
    db.sql(f"insert into {AMOUNTS}(tier_id,currency,amount_minor) values ('{tier}','GBP',1)", "23514")
    print("PASS JPY storage, MXN/NZD editing, CNY visibility/retention, frozen historical precision, GBP and tier activity")


if __name__ == "__main__":
    with disposable_database() as database:
        upgrade(database)
        permissions(database)
        exercise(database)
