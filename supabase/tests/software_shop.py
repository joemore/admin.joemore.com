"""Exercise the real storefront projection and privileges in a disposable PostgreSQL cluster."""
import json

from software_downloads import AUTHOR, SCHEMAS, SERVICE, disposable_database, file, install, run, verify

COMMAND = "825d1e85-df61-4575-9d91-27c7be05e589"
MIGRATION = (SCHEMAS / "006_software_shop.sql").read_text()
BROWSE_MIGRATION = (SCHEMAS / "007_software_shop_coming_soon.sql").read_text()
SHOP = "public.software_shop_catalogue"
BROWSE = "public.software_shop_browse"
UPCOMING = {"gallery-of-you", "rocket-launch", "monitor-pile", "tiny-planet",
            "neon-arcade", "scary-corridor", "pink-memory-lane"}
FIELDS = {
    "id", "slug", "title", "summary", "product_type", "cover_url", "studio_url", "demo_url",
    "price_minor", "currency", "stable_version", "size_bytes", "compatibility",
}


def shop(db, where="true", role="anon", table=SHOP):
    return json.loads(db.sql(f"set role {role}; select coalesce(jsonb_agg(to_jsonb(p)), '[]') from {table} p where {where}"))


def browse(db, where="true", role="anon"):
    return shop(db, where, role, BROWSE)


def edit(db, pid, error=None, **values):
    if "expected_updated_at" not in values:
        values["expected_updated_at"] = db.sql(f"select updated_at from public.software_products where id='{pid}'")
    payload = json.dumps(dict(product_id=pid, **values)).replace("'", "''")
    result = db.sql(SERVICE + f"select public.software_edit_shop_product('{payload}')", error)
    return None if error else json.loads(result)


def stable(db, pid, size):
    rel = run(db, "create_release", product_id=pid, created_by=AUTHOR, version="1.0.0", channel="stable",
              compatibility="Internal test report and filesystem paths", source_ref="private branch")
    args = dict(product_id=pid, release_id=rel["id"])
    primary = file(db, rel["id"], size_bytes=size)
    verify(db, primary)
    run(db, "publish", **args)
    run(db, "make_current", expected_current_id=None, **args)
    return rel["id"]


def install_seed(db):
    install(db, (SCHEMAS / "001_admin_users.sql", SCHEMAS / "005_software_downloads.sql"))
    # The historical Studio seed uses random product IDs. Give this rehearsal the known production ID.
    db.sql(f"""with original as (
        delete from public.software_products where studio_scene_id='command-center' returning *
      ) insert into public.software_products(id,slug,title,summary,product_type,studio_scene_id,cover_url,studio_url,demo_url,internal_notes)
      select '{COMMAND}',studio_scene_id,'Command Center',summary,product_type,studio_scene_id,cover_url,studio_url,demo_url,'private notes'
      from original""")


def check(db):
    install_seed(db)
    primary_release = stable(db, COMMAND, 175487466)
    rocket = db.sql("select id from public.software_products where studio_scene_id='rocket-launch'")
    stable(db, rocket, 2048)
    db.sql(MIGRATION)

    for role in ("anon", "authenticated"):
        rows = shop(db, role=role)
        assert len(rows) == 1
        [product] = rows
        assert set(product) == FIELDS and product["id"] == COMMAND
        assert product["stable_version"] == "1.0.0" and product["size_bytes"] == 175487466
        assert product["price_minor"] is None and product["currency"] is None
        assert "WebGL 2" in product["compatibility"] and "private" not in json.dumps(rows).lower()
        assert all(product[field] for field in ("cover_url","studio_url","demo_url"))
        for raw in ("software_products","software_releases","software_release_files"):
            db.sql(f"set role {role}; select * from public.{raw}", "42501")
        db.sql(f"set role {role}; select * from software_private.shop_catalogue", "42501")
        db.sql(f"set role {role}; select public.software_action('edit_product','{{}}')", "42501")
        db.sql(f"set role {role}; select public.software_edit_shop_product('{{}}')", "42501")
        assert db.sql(f"select has_table_privilege('{role}','{SHOP}','SELECT') and not "
                      f"has_table_privilege('{role}','{SHOP}','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')") == "t"
        assert db.sql(f"select has_schema_privilege('{role}','software_private','USAGE')") == "f"
    assert shop(db, "slug='rocket-launch'") == [] and shop(db, f"id='{rocket}'") == []
    assert db.sql("select count(*) from public.software_products where not included_in_shop") == "7"
    print("PASS exact anonymous/authenticated projections and grants, seven exclusions including an otherwise eligible stable")

    saved = edit(db, COMMAND, included_in_shop=False, slug="cart", title="Reviewed copy")
    assert saved["slug"] == "cart" and not saved["included_in_shop"]
    db.sql(MIGRATION)
    assert shop(db) == [] and db.sql(f"select slug from public.software_products where id='{COMMAND}'") == "cart"
    edit(db, COMMAND, error="23514", included_in_shop=True, title="Must roll back")
    assert db.sql(f"select title from public.software_products where id='{COMMAND}'") == "Reviewed copy"
    edit(db, COMMAND, error="40001", included_in_shop=True, expected_updated_at="2000-01-01")
    edit(db, COMMAND, error="22023", included_in_shop="yes")
    edit(db, COMMAND, included_in_shop=True, slug="command-center", price_minor=1200, currency="GBP",
         shop_compatibility="Public requirements", cover_url="https://cdn.joemore.com/u/abc.jpg?signed=fixture",
         demo_url="https://3d-scenes.joemore.com.evil.invalid/command-center/",
         studio_url="https://www.joemore.com/studio-tool?scene=command-center&token=fixture")
    [product] = shop(db, f"id='{COMMAND}' and slug='command-center'")
    assert product["price_minor"] == 1200 and product["currency"] == "GBP" and product["compatibility"] == "Public requirements"
    assert all(product[field] is None for field in ("cover_url","demo_url","studio_url"))
    edit(db, COMMAND, archived=True)
    assert shop(db) == []
    edit(db, COMMAND, archived=False)
    run(db, "withdraw", product_id=COMMAND, release_id=primary_release, expected_current_id=primary_release)
    assert shop(db) == []
    print("PASS price and availability refresh, signed/unapproved URL suppression, atomic conflict handling and idempotent editorial opt-out")

    new = run(db, "create_product", title="CAD editor", slug="cad-editor", product_type="desktop_app",
              created_by=AUTHOR, included_in_shop=True)
    assert new["included_in_shop"] is False
    edit(db, new["id"], included_in_shop=True, shop_compatibility="macOS")
    assert shop(db) == []
    stable(db, new["id"], 900)
    [other] = shop(db)
    assert other["id"] == new["id"] and other["product_type"] == "desktop_app"
    assert other["studio_url"] is None and other["compatibility"] == "macOS"
    print("PASS inclusion is independent of a stable release and supports a standalone next product")


    # Rehearse an older installation where two of the seven have already had editorial or release changes.
    db.sql("update public.software_products set archived=true where studio_scene_id='tiny-planet'")
    db.sql(BROWSE_MIGRATION)
    assert db.sql("select count(*) from public.software_products where included_in_shop "
                  "and studio_scene_id in ('rocket-launch','tiny-planet')") == "0"
    assert browse(db, f"id='{COMMAND}'") == []
    print("PASS bootstrap skips archived and previously released scenes, and never relists a withdrawn product")


def check_browse(db):
    install_seed(db)
    command_release = run(db, "create_release", product_id=COMMAND, created_by=AUTHOR, version="1.0.0", channel="stable")
    command_args = dict(product_id=COMMAND, release_id=command_release["id"])
    command_file = file(db, command_release["id"], size_bytes=175487466)
    db.sql(MIGRATION)
    rocket = db.sql("select id from public.software_products where slug='rocket-launch'")
    edit(db, rocket, price_minor=2000, currency="GBP", shop_compatibility="Withheld until release")
    draft = run(db, "create_release", product_id=rocket, created_by=AUTHOR, version="9.8.7",
                channel="stable", compatibility="private draft", source_ref="private source")
    args = dict(product_id=rocket, release_id=draft["id"])
    primary = file(db, draft["id"], size_bytes=12345, display_filename="private-draft.zip")
    new = run(db, "create_product", title="Upcoming template", slug="future-template",
              product_type="nextjs_template", created_by=AUTHOR)
    db.sql(BROWSE_MIGRATION)
    initial = browse(db)
    assert {p["slug"] for p in initial} == UPCOMING | {"command-center"}
    assert all(p["availability"] == "coming_soon" and p["stable_version"] is None and p["size_bytes"] is None for p in initial)
    assert shop(db) == []
    verify(db, command_file)
    run(db, "publish", **command_args)
    assert len(browse(db, "availability='coming_soon'")) == 8 and shop(db) == []
    run(db, "make_current", expected_current_id=None, **command_args)
    print("PASS draft-only Command Center and first publication both yield eight previews until a stable becomes current")

    for role in ("anon", "authenticated"):
        rows = browse(db, role=role)
        previews = [row for row in rows if row["availability"] == "coming_soon"]
        [available] = [row for row in rows if row["availability"] == "available"]
        assert len(rows) == 8 and {p["slug"] for p in previews} == UPCOMING
        assert available == shop(db, role=role)[0] | {"availability": "available"}
        assert all(set(p) == FIELDS | {"availability"} for p in rows)
        for row in previews:
            assert all(row[key] is None for key in ("price_minor","currency","stable_version","size_bytes","compatibility"))
            assert all(row[key] for key in ("id","title","product_type","summary","cover_url","studio_url","demo_url"))
        assert "9.8.7" not in json.dumps(rows) and "private" not in json.dumps(rows)
        assert shop(db, f"id='{rocket}'", role) == []
        assert browse(db, "slug='future-template'", role) == []
        assert db.sql(f"select has_table_privilege('{role}','{BROWSE}','SELECT') and not "
                      f"has_table_privilege('{role}','{BROWSE}','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')") == "t"
        db.sql(f"set role {role}; select * from software_private.shop_browse", "42501")
        for raw in ("software_products", "software_releases", "software_release_files"):
            db.sql(f"set role {role}; select * from public.{raw}", "42501")
        db.sql(f"set role {role}; select public.software_edit_shop_product('{{}}')", "42501")
    print("PASS one available release plus seven safe direct-link previews, hidden draft details, exact fields and effective grants")

    edit(db, rocket, included_in_shop=False)
    db.sql(BROWSE_MIGRATION)
    assert browse(db, f"id='{rocket}'") == []
    edit(db, rocket, included_in_shop=True, cover_url="https://cdn.joemore.com/u/image.jpg?sig=private",
         studio_url="https://www.joemore.com/studio-tool?scene=rocket-launch&key=private",
         demo_url="https://example.invalid/rocket-launch")
    [preview] = browse(db, f"id='{rocket}'")
    assert all(preview[field] is None for field in ("cover_url","studio_url","demo_url"))
    edit(db, rocket, archived=True)
    assert browse(db, f"id='{rocket}'") == []
    edit(db, rocket, archived=False)
    verify(db, primary)
    run(db, "publish", **args)
    [awaiting_current] = browse(db, f"id='{rocket}'")
    assert awaiting_current["availability"] == "coming_soon" and awaiting_current["stable_version"] is None
    assert shop(db, f"id='{rocket}'") == []
    run(db, "make_current", expected_current_id=None, **args)
    [available] = browse(db, f"id='{rocket}'")
    assert available == shop(db, f"id='{rocket}'")[0] | {"availability": "available"}
    assert available["price_minor"] == 2000 and available["stable_version"] == "9.8.7"
    run(db, "withdraw", expected_current_id=draft["id"], **args)
    assert browse(db, f"id='{rocket}'") == [] and shop(db, f"id='{rocket}'") == []
    edit(db, new["id"], included_in_shop=True)
    [generic] = browse(db, "slug='future-template'")
    assert generic["availability"] == "coming_soon" and generic["product_type"] == "nextjs_template"
    assert shop(db, f"id='{new['id']}'") == []
    print("PASS first-install opt-ins, preserved later edits, URL allowlist, archive, first publication awaiting current, promotion and withdrawal")


if __name__ == "__main__":
    with disposable_database() as database:
        check(database)
    with disposable_database() as database:
        check_browse(database)
