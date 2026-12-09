"""Exercise schema 013 in the repository's disposable socket-only PostgreSQL cluster."""
from concurrent.futures import ThreadPoolExecutor

from creations_dashboard import SCHEMAS, disposable_database

MIGRATION = (SCHEMAS / "013_software_price_tiers.sql").read_text()
TIERS = "public.software_price_tiers"
AMOUNTS = "public.software_price_tier_amounts"
RATES = "public.software_price_fx_rates"


def test(db):
    def admin(statement, error=None):
        return db.sql("set role service_role;" + statement, error)

    db.sql("""
      create role anon; create role authenticated; create role service_role bypassrls;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    """)
    db.sql(MIGRATION)
    seeds = [99, 199, 299, 399, 499, 999, 1499, 1999, 2499, 2999]
    assert admin(f"select label,gbp_minor,revision,archived from {TIERS} order by gbp_minor").splitlines() == [
        f"Tier {index}|{price}|1|f" for index, price in enumerate(seeds, 1)
    ]
    assert admin(f"select (select count(*) from {AMOUNTS}), (select count(*) from {RATES})") == "0|0"
    for table in (TIERS, AMOUNTS, RATES):
        assert db.sql(f"select relrowsecurity from pg_class where oid='{table}'::regclass") == "t"
        for role in ("anon", "authenticated"):
            for query in (f"select * from {table}", f"insert into {table} default values", f"delete from {table}"):
                db.sql(f"set role {role};" + query, "42501")
    for table, column in [(TIERS, "label"), (AMOUNTS, "amount_minor"), (RATES, "units_per_gbp")]:
        for role in ("anon", "authenticated"):
            db.sql(f"set role {role};update {table} set {column}={column}", "42501")
    admin(f"delete from {TIERS}", "42501")
    admin(f"delete from {RATES}", "42501")
    admin(f"update {RATES} set units_per_gbp=9", "42501")
    admin(f"update {TIERS} set revision=5", "42501")
    print("PASS ten GBP-only seeds, RLS, restricted client access and immutable FX history")

    for price in (0, -1):
        admin(f"insert into {TIERS}(label,gbp_minor) values ('test', {price})", "23514")
    admin(f"insert into {TIERS}(label,gbp_minor) values ('test',2147483648)", "22003")
    admin(f"insert into {TIERS}(label,gbp_minor) values (' tier 6 ',50)", "23505")
    admin(f"insert into {TIERS}(label,gbp_minor) values ('   ',50)", "23514")
    tier = admin(f"insert into {TIERS}(label,gbp_minor) values ('Fixture',1000) returning id")
    tier_where = f"id='{tier}'"
    # Two independent connections save the same loaded revision. Only one can change the tier.
    edit = f"update {TIERS} set label='Revised',gbp_minor=1050 where {tier_where} and revision=1 returning revision"
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(admin, [edit, edit])) == ["", "2"]
    assert admin(f"update {TIERS} set archived=true where {tier_where} and revision=2 returning revision,archived") == "3|t"
    assert admin(f"update {TIERS} set archived=false where {tier_where} and revision=3 returning revision,archived") == "4|f"
    # Make an edit to an actual seed to catch a re-run that restores its original value.
    assert admin(f"update {TIERS} set gbp_minor=1001 where label='Tier 6' and revision=1 returning revision") == "2"
    db.sql(MIGRATION, "42P07")
    assert admin(f"select gbp_minor,revision from {TIERS} where label='Tier 6'") == "1001|2"
    assert admin(f"select label,gbp_minor,revision from {TIERS} where {tier_where}") == "Revised|1050|4"
    assert admin(f"select count(*) from {TIERS}") == "11"
    print("PASS price and label constraints, concurrent edit, archive/restore and migration re-run rollback")

    first = "2026-12-07"
    latest = "2026-12-08"
    admin(f"insert into {RATES}(currency,observed_on,units_per_gbp) values ('BRL','{first}',7.5),('USD','{first}',1.25)")
    other = admin(f"select id from {TIERS} where label='Tier 6'")
    fields = "(tier_id,currency,amount_minor,reviewed_rate_on)"
    admin(f"""insert into {AMOUNTS}{fields} values
      ('{tier}','BRL',7500,'{first}'), ('{tier}','USD',1200,'{first}'), ('{other}','BRL',5000,'{first}')""")
    selected = f"tier_id='{tier}' and currency='BRL'"
    stamp = admin(f"select updated_at from {AMOUNTS} where {selected}")
    admin(f"insert into {AMOUNTS}{fields} values ('{tier}','CAD',10,'{first}')", "23503")
    admin(f"insert into {AMOUNTS}{fields} values ('{tier}','CAD',0,null)", "23514")
    admin(f"insert into {AMOUNTS}{fields} values ('{tier}','EUR',10,null)", "23514")
    refresh = f"""insert into {RATES}(currency,observed_on,units_per_gbp) values
      ('BRL','{latest}',8.25), ('USD','{latest}',1.26), ('BRL','{first}',8.99)
      on conflict (currency,observed_on) do nothing returning currency"""
    assert sorted(admin(refresh).splitlines()) == ["BRL", "USD"]
    assert not admin(refresh)
    assert admin(f"select count(*) from {RATES}") == "4"
    assert admin(f"select units_per_gbp=7.50 from {RATES} where currency='BRL' and observed_on='{first}'") == "t"
    assert admin(f"select count(*) from {AMOUNTS} where reviewed_rate_on='{first}' and revision=1") == "3"
    assert admin(f"select amount_minor from {AMOUNTS} where {selected}") == "7500"
    expected = f"{selected} and revision=1 and updated_at='{stamp}'"
    assert admin(f"update {AMOUNTS} set reviewed_rate_on='{latest}' where {expected} returning amount_minor,revision") == "7500|2"
    assert admin(f"select count(*) from {AMOUNTS} where reviewed_rate_on='{first}' and revision=1") == "2"
    assert not admin(f"delete from {AMOUNTS} where {expected} returning tier_id")
    assert admin(f"delete from {AMOUNTS} where {selected} and revision=2 returning tier_id") == tier
    assert admin(f"insert into {AMOUNTS}{fields} values ('{tier}','BRL',8000,null) returning revision") == "1"
    # A clear and re-create can restore revision 1. The old timestamp must still reject this stale edit.
    assert not admin(f"update {AMOUNTS} set amount_minor=500 where {expected} returning tier_id")
    assert admin(f"select amount_minor,reviewed_rate_on is null from {AMOUNTS} where {selected}") == "8000|t"
    print("PASS per-currency FX history, duplicate refresh, scoped review, clear and stale revision/timestamp rejection")


if __name__ == "__main__":
    with disposable_database() as database:
        test(database)
