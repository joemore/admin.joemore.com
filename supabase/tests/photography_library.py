"""Exercise 004 -> 016 in a disposable socket-only PostgreSQL cluster. No app credentials or R2."""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

from creations_dashboard import SCHEMAS, disposable_database

TESTS = Path(__file__).resolve().parent
AUTHOR = str(uuid4())
OTHER = str(uuid4())
SERVICE = "set role service_role;"
TABLE = "public.photography_items"


def install(db):
    db.sql("""
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth; create table auth.users(id uuid primary key);
        create function auth.uid() returns uuid language sql stable as
          $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
        grant usage on schema auth to authenticated;
        alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    """)
    for number in range(1, 5):
        db.sql(next(SCHEMAS.glob(f"{number:03}_*.sql")).read_text())
    db.sql(f"insert into auth.users values('{AUTHOR}'),('{OTHER}')")
    db.sql((TESTS / 'photography_security.sql').read_text().replace(
        '<EXISTING_AUTH_USER_UUID_1>', AUTHOR).replace('<EXISTING_AUTH_USER_UUID_2>', OTHER))
    db.sql(f"insert into public.admin_users(user_id,role) values('{AUTHOR}','admin'),('{OTHER}','editor')")
    # Upgrade a non-empty schema. Include ties straddling page boundaries,
    # missing dates, disagreeing source fields, offset instants and hidden (0,0).
    db.sql(f"""
      insert into {TABLE} (id,media_type,original_filename,original_key,original_mime_type,original_size,
        fingerprint,preview_key,preview_mime_type,preview_size,thumbnail_key,thumbnail_size,
        storage_status,uploaded_by,upload_expires_at,capture_local,date_taken,latitude,longitude,
        alt_text,description,camera_model,lens_model,camera_settings,title,display_order,created_at)
      select id,'photo','DSC_'||lpad((n+250)::text,4,'0')||'.jpg',
        'originals/'||id||'/original.jpg','image/jpeg',100,encode(sha256(id::text::bytea),'hex'),
        'staging/'||id||'/preview.webp','image/webp',80,'staging/'||id||'/thumbnail.webp',40,
        'ready','{AUTHOR}',now()-interval '1 day',
        case when n<=38 then timestamp '2024-08-01 14:30'
             when n<=65 then timestamp '2023-01-01' + make_interval(days=>n) end,
        case when n=1 then timestamptz '2030-01-01 04:00+02'
             when n=66 then timestamptz '2024-12-31 23:30-03'
             when n=67 then timestamptz '2023-01-01 01:00+03' end,
        case when n<=5 then 0 end, case when n<=5 then 0 end,
        case when n=3 then E' \t\n' when n>4 then 'Original' end,
        case when n>7 then 'A description' end,case when n>11 then 'Model' end,
        case when n>23 then 'Lens' end,
        '{{"CaptureDate":"2012-01-01","ExposureMode":2}}','Test '||n,n,
        timestamp '2025-01-01' - make_interval(days=>n)
      from (select n,gen_random_uuid() id from generate_series(1,78) n) fixture;
    """)
    original = db.sql(f"select id,updated_at from {TABLE} order by id")
    migration = (SCHEMAS / '016_photography_library.sql').read_text()
    db.sql(migration)
    assert db.sql(f"select id,updated_at from {TABLE} order by id") == original
    assert db.sql((TESTS / 'verify_016_photography_library.sql').read_text()) == "|".join(["t"]*8)
    db.sql(migration, '42701')  # Refuse to re-apply.
    for role,user in [('anon',''), ('authenticated',AUTHOR), ('authenticated',OTHER)]:
        session = f"set role {role}; set request.jwt.claim.sub='{user}';"
        db.sql(session + f"select deletion_state,original_key from {TABLE}", "42501")
        db.sql(session + f"update {TABLE} set trashed_at=now()", "42501")
        db.sql(session + "select public.photography_list('{}')", "42501")
        db.sql(session + "select public.photography_edit_items('{}')", "42501")
        db.sql(session + "select public.photography_order_album(null,'{}')", "42501")
    print("PASS schema 004 security suite, populated upgrade, eight verification checks and browser denials")


def listing(db, **filters):
    return json.loads(db.sql(SERVICE + "set timezone='Pacific/Honolulu';"
                             f"select public.photography_list('{json.dumps(filters)}')"))


def dates(db):
    for sort, direction in (('taken', 'desc'), ('taken_oldest', 'asc')):
        pages = [listing(db, sort=sort, page=page, tag="", album="") for page in (1, 2, 3)]
        assert [len(page['items']) for page in pages] == [36, 36, 6]
        assert all(page['count'] == 78 for page in pages)
        rows = sum([page['items'] for page in pages], [])
        expected = db.sql(f"""select id from {TABLE} order by
            coalesce(capture_local,date_taken at time zone 'UTC') {direction} nulls last,id""").splitlines()
        assert [r['id'] for r in rows] == expected
        assert [r['display_order'] for r in rows][0] == (66 if sort=='taken' else 67)
        assert all(not r['date_taken'] and not r['capture_local'] for r in rows[-11:])
    assert listing(db)['items'] == listing(db, sort="date_taken")['items']
    assert listing(db, year="2025")['items'][0]['display_order']==66
    assert listing(db, year="2022")['items'][0]['display_order']==67
    assert listing(db, year="2030")['count']==0
    assert listing(db, year="2024", sort="taken", camera="Model", q="0287")['count']==1
    assert listing(db, q="0287", attention="camera")['count']==0
    for key,total in [('capture',11), ('gps',73), ('alt',4), ('description',7), ('camera',11), ('lens',23)]:
        page = listing(db, attention=key, pageSize=1)
        assert page['count']==total and len(page['items'])==1
    for sort,first in [('newest',1), ('oldest',78), ('title',1)]:
        assert listing(db,sort=sort)['items'][0]['display_order']==first
    print("PASS 78 fixtures, both capture orders, wall/UTC year, partial filename and six issue counts")


def uuids(values):
    return "'{" + ",".join(values) + "}'::uuid[]"


def version(db, item):
    return db.sql(f"select to_jsonb(updated_at)#>>'{{}}' from {TABLE} where id='{item}'")


def bulk(ids, patch, versions, tags=None, albums=None, overwrite=False, review=False):
    return f"""select count(*) from public.photography_edit_items({uuids(ids)},'{json.dumps(patch, ensure_ascii=False)}',
        {uuids(tags) if tags is not None else "null"},{uuids(albums) if albums is not None else "null"},
        null,{review},'add','{json.dumps(versions)}',{overwrite})"""


def single(item, patch, expected, options=""):
    return f"""select updated_at from public.photography_edit_items(
       array['{item}']::uuid[],'{json.dumps(patch)}',p_expected_updated_at=>'{expected}'{options})"""


def review(db, a, b):
    # Page one's last missing pin is saved. Previous page two's first ID
    # occupies that position, not the one after it.
    last = listing(db, attention='gps')['items'][-1]
    successor = listing(db, attention='gps', page=2)['items'][0]
    edit = single(last['id'], dict(latitude=0, longitude=0), last['updated_at'])
    db.sql(SERVICE + edit)
    db.sql(SERVICE + edit, '40001')
    page = listing(db, attention='gps')
    assert page['count']==72 and page['items'][-1]['id']==successor['id']
    assert listing(db, attention='gps', page=3)['items']==[]

    tag, extra_tag, album, extra_album = (str(uuid4()) for _ in range(4))
    db.sql(SERVICE + f"""
      insert into public.photography_tags(id,name,slug) values
        ('{tag}','First','first'), ('{extra_tag}','Second','second');
      insert into public.photography_albums(id,title,slug) values
        ('{album}','First','first'), ('{extra_album}','Second','second');
    """)
    db.sql(SERVICE + single(a, dict(country='Spain', allow_original_download=True), version(db,a),
        f",p_tag_ids=>{uuids([tag])},p_album_ids=>{uuids([album])},p_gps_reviewed=>true"))
    db.sql(SERVICE + f"update {TABLE} set country=E' \t\n' where id='{b}'")
    ids = [a,b]
    versions = {x:version(db,x) for x in ids}
    patch = dict(country='Brazil', region='São Paulo', location_name='City', camera_make='Fuji',
                 camera_model='X', lens_model='50', featured=True, location_visibility='approximate')
    edit = bulk(ids,patch,versions,tags=[extra_tag],albums=[extra_album])
    assert db.sql(SERVICE + edit) == '2'
    db.sql(SERVICE + edit,'40001')
    rows = listing(db, album=extra_album,tag=extra_tag)
    assert rows['count']==2
    for row in rows['items']:
        assert row['camera_settings']==dict(CaptureDate="2012-01-01", ExposureMode=2)
        assert row['allow_original_download']==(row['id']==a)
        assert all(row[key]==('Spain' if key=='country' and row['id']==a else value) for key,value in patch.items())
    assert listing(db, album=album,tag=tag)['count']==1

    versions = {x:version(db,x) for x in ids}
    db.sql(SERVICE + bulk(ids,dict(country="Skipped",featured=True),versions,tags=[extra_tag],albums=[extra_album]))
    assert {x:version(db,x) for x in ids} == versions
    missing = str(uuid4())
    db.sql(SERVICE + bulk([a,missing],patch,{a:versions[a],missing:versions[b]}),'40001')
    db.sql(SERVICE + bulk(ids,dict(country="Portugal"),versions,overwrite=True))
    assert db.sql(f"select count(*) from {TABLE} where id=any({uuids(ids)}) and country='Portugal'")=='2'
    versions = {x:version(db,x) for x in ids}
    for bad in [dict(allow_original_download=True),dict(status='published'),dict(camera_settings={}),
                dict(iso=100),dict(camera_model=' '),dict(latitude=30,longitude=0),dict(featured='false')]:
        db.sql(SERVICE + bulk([a],bad,{a:versions[a]}),'22023')
    for bad in [bulk(ids,{},versions,review=True),bulk([a,a],{},versions),bulk(ids,{},{}),
                bulk(ids,{},versions | {str(uuid4()):versions[a]}),
                bulk([str(uuid4()) for _ in range(101)],{},versions)]:
        db.sql(SERVICE + bad,'22023')
    db.sql(SERVICE + bulk(ids,dict(country="Oops"),versions,tags=[str(uuid4())],overwrite=True),'22023')
    assert {x:version(db,x) for x in ids} == versions

    # The API read two versions. A concurrent writer wins one row while a batch
    # is waiting. Neither the other row nor any assignment may be changed.
    with ThreadPoolExecutor(max_workers=1) as workers:
        with db.hold(SERVICE + single(b,dict(country='Canada'),versions[b])):
            pending=workers.submit(db.sql, "set application_name='creation-test-waiter';" + SERVICE +
                bulk(ids,dict(country='Italy'),versions,tags=[tag],overwrite=True), '40001')
            db.wait_for_lock()
        pending.result()
    assert db.sql(f"select country from {TABLE} where id='{b}'")=='Canada'
    assert version(db,a)==versions[a] and listing(db,tag=tag)['count']==1
    db.sql(SERVICE + f"update {TABLE} set storage_status='publishing' where id='{b}'")
    db.sql(SERVICE + bulk(ids,dict(featured=False),{x:version(db,x) for x in ids}), '40001')
    db.sql(SERVICE + f"update {TABLE} set storage_status='ready' where id='{b}'")
    print("PASS page boundary after edit, additive tags/albums, blanks/overwrite, field cap, transactional rollback and writer race")
    return tag,album,extra_album


def claim(item, expected, pending=None):
    state = json.dumps(dict(purging=False, leaseUntil=None, pending=pending or []))
    return f"""update {TABLE} set trashed_at=clock_timestamp(),deletion_state='{state}',status='draft',
        allow_original_download=false,published_at=null where id='{item}' and trashed_at is null and
        storage_status='ready' and updated_at='{expected}' returning to_jsonb(updated_at)#>>'{{}}'"""


def restore(item):
    return f"update {TABLE} set trashed_at=null,deletion_state='{{}}' where id='{item}'"


def trash(db, a, b, c, tag, album, extra_album):
    media = str(uuid4())
    db.sql(SERVICE + f"""insert into public.media_assets(id,storage_key,original_filename,display_name,
      mime_type,media_type,size_bytes,uploaded_by,upload_expires_at)
      values('{media}','u/abcdefghijkl.jpg','linked.jpg','Linked','image/jpeg','image',100,'{AUTHOR}',now())""")

    def order(ids):
        return f"select public.photography_order_album('{album}',{uuids(ids)})"

    def cover(item):
        return f"update public.photography_albums set cover_item_id='{item}' where id='{album}'"

    def members():
        return db.sql(SERVICE + f"""select item_id from public.photography_album_items
            where album_id='{album}' order by sort_position""").splitlines()

    before = version(db,b)
    db.sql(SERVICE + order([a,b,c]))
    assert before!=version(db,b)
    old = version(db,a)
    db.sql(SERVICE + cover(a))
    assert db.sql(SERVICE + claim(a,old))==''
    db.sql(SERVICE + f"delete from {TABLE} where id='{a}'", "40001")
    prefix = f"u/photography/{a}/abc123"
    keys = [prefix+".webp",prefix+"-thumb.webp"]
    db.sql(SERVICE + f"""update {TABLE} set media_asset_id='{media}',status='published',published_at=now(),
        public_key='{keys[0]}',public_thumbnail_key='{keys[1]}',publish_until=now()+interval '1 min' where id='{a}'""")
    pending = [dict(role=role,key=key,code='pending') for role,key in zip(['public_preview','public_thumbnail'],keys)]
    db.sql(SERVICE + claim(a,version(db,a),pending),"40001")
    db.sql(SERVICE + f"update {TABLE} set publish_until=null where id='{a}'")
    old = version(db,a)
    newer = db.sql(SERVICE + claim(a,old,pending))
    assert newer==version(db,a) and old!=newer
    assert db.sql(SERVICE + claim(a,old,pending))==''
    assert listing(db,album=album)['count']==2 and listing(db,tag=tag)['count']==0
    assert db.sql(f"select cover_item_id from public.photography_albums where id='{album}'")==''
    assert db.sql(f"select deletion_state->'pending'->1->>'key' from {TABLE} where id='{a}'")==keys[1]
    db.sql(SERVICE + restore(a),"40001")
    db.sql(SERVICE + single(a,dict(title='Blocked'),newer),"40001")
    db.sql(SERVICE + bulk([a],dict(country='Blocked'),{a:newer}),"40001")
    db.sql(SERVICE + order([b,a]),"40001")
    db.sql(SERVICE + cover(a),"40001")
    db.sql(SERVICE + f"update {TABLE} set country='Edited in Trash' where id='{a}'","23514")
    db.sql(SERVICE + f"update {TABLE} set storage_status='publishing' where id='{a}'","23514")
    db.sql(SERVICE + f"update {TABLE} set fingerprint=(select fingerprint from {TABLE} where id='{a}') where id='{c}'","23505")
    purge = f"""update {TABLE} set deletion_state=jsonb_build_object('purging',true,'pending',
      jsonb_build_array(jsonb_build_object('role','original','key',original_key))) where id='{a}'"""
    db.sql(SERVICE + purge,"40001")
    before = version(db,b)
    db.sql(SERVICE + order([c,b]))
    assert members()==[c,b,a] and version(db,b)==before and version(db,a)==newer
    db.sql(SERVICE + cover(b))
    db.sql(SERVICE + f"delete from public.photography_albums where id='{extra_album}'")
    assert version(db,a)==newer
    db.sql(SERVICE + f"""update {TABLE} set public_key=null,deletion_state=deletion_state#- '{{pending,0}}'
        where id='{a}' and updated_at='{newer}'""")
    db.sql(SERVICE + restore(a),"40001")
    db.sql(SERVICE + f"update {TABLE} set public_thumbnail_key=null,deletion_state=deletion_state#- '{{pending,0}}' where id='{a}'")
    db.sql(SERVICE + restore(a))
    assert members()==[c,b,a] and listing(db,album=extra_album)['count']==0
    row = listing(db,album=album,tag=tag)['items'][0]
    assert row['id']==a and row['status']=='draft' and not row['allow_original_download']
    assert db.sql(f"select cover_item_id from public.photography_albums where id='{album}'")==b

    # A signed PUT may still succeed up to ten minutes after the last signing.
    # The additional two-minute grace interval is enforced in the DB as well.
    db.sql(SERVICE + f"update {TABLE} set upload_expires_at=now()-interval '11 min' where id='{a}'")
    db.sql(SERVICE + claim(a,version(db,a)))
    db.sql(SERVICE + purge, '40001')
    db.sql(SERVICE + restore(a))
    db.sql(SERVICE + f"update {TABLE} set upload_expires_at=now()-interval '13 min' where id='{a}'")

    # Race another album assignment and a cover change with a Trash claim.
    with ThreadPoolExecutor(max_workers=1) as workers:
        with db.hold(SERVICE + claim(a,version(db,a))):
            db.sql(SERVICE + cover(a),'40001')
            pending_order=workers.submit(db.sql, "set application_name='creation-test-waiter';"+SERVICE+
                order([a,b,c]), '40001')
            db.wait_for_lock()
        pending_order.result()
    old = version(db,a)
    db.sql(SERVICE + purge)
    db.sql(SERVICE + restore(a),"40001")
    db.sql(SERVICE + f"delete from {TABLE} where id='{a}'","40001")
    db.sql(SERVICE + f"update {TABLE} set deletion_state=deletion_state#- '{{pending,0}}' where id='{a}'")
    db.sql(SERVICE + restore(a),"40001")
    remove = f"delete from {TABLE} where id='{a}' and trashed_at is not null and updated_at="
    assert db.sql(SERVICE + remove + f"'{old}' returning id")==''
    assert db.sql(SERVICE + remove + f"'{version(db,a)}' returning id")==a
    assert members()==[c,b]
    assert db.sql(f"select count(*) from public.photography_item_tags where item_id='{a}'")=='0'
    assert db.sql(f"select count(*) from public.photography_tags where id='{tag}'")=='1'
    assert db.sql(f"select count(*) from public.media_assets where id='{media}'")=='1'
    print("PASS Trash, pending keys, stale claims, cover and reorder races, restore, purge guards, cascades and linked Media")


if __name__ == "__main__":
    with disposable_database() as database:
        install(database)
        dates(database)
        first,second,third = database.sql(f"select id from {TABLE} order by display_order limit 3").splitlines()
        trash(database, first, second, third, *review(database, first, second))
