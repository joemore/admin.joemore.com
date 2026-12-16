-- Install once as postgres after 004. Pause Photography writes and drain old
-- app instances first. No R2 calls, backfill, automatic purge or data removal.
begin;

-- Phase 1. Keep the existing private keys and fingerprint reservation in place.
-- Public keys are cleared individually, only after verified removal or absence.
alter table public.photography_items
  add column trashed_at timestamptz,
  add column deletion_state jsonb not null default '{}'::jsonb,
  add column publish_until timestamptz,
  add constraint photography_trash_state check (
    case when trashed_at is null then deletion_state = '{}'::jsonb
    else storage_status = 'ready' and status = 'draft' and published_at is null
      and not allow_original_download
      and jsonb_typeof(deletion_state->'purging') is not distinct from 'boolean'
      and jsonb_typeof(deletion_state->'pending') is not distinct from 'array'
    end
  );
create index photography_items_trash_idx on public.photography_items(trashed_at desc, id)
  where trashed_at is not null;
comment on column public.photography_items.deletion_state is
  'Server-only Trash cleanup lease, purge flag and exact unresolved R2 tasks. Never include in ordinary views.';
comment on column public.photography_items.publish_until is
  'Retain the publication write deadline across retries before accepting an absent CDN copy as final.';

-- All five tables already have forced RLS. No browser role (including a
-- signed-in editor) may bypass the server MFA/role gate or read recovery data.
revoke all on public.photography_items, public.photography_tags, public.photography_item_tags,
  public.photography_albums, public.photography_album_items from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.photography_items, public.photography_tags,
  public.photography_item_tags, public.photography_albums, public.photography_album_items to service_role;
drop policy photography_items_admin_read on public.photography_items;
drop policy photography_tags_admin_read on public.photography_tags;
drop policy photography_item_tags_admin_read on public.photography_item_tags;
drop policy photography_albums_admin_read on public.photography_albums;
drop policy photography_album_items_admin_read on public.photography_album_items;

-- Every claim/completion compares the exact DB timestamp, including microseconds.
create or replace function private.photography_touch()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end;
$fn$;

create function private.photography_guard_trash()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
declare
  cleanup_columns constant text[] := array[
    'trashed_at','deletion_state','publish_until','updated_at','error_message',
    'status','published_at','allow_original_download','public_key','public_thumbnail_key','public_poster_key'
  ];
begin
  if tg_op = 'DELETE' then
    if old.trashed_at is null or old.deletion_state->'purging' <> 'true'::jsonb
       or old.deletion_state->'pending' <> '[]'::jsonb or old.public_key is not null
       or old.public_thumbnail_key is not null or old.public_poster_key is not null then
      raise exception 'Complete permanent cleanup before deleting a photograph' using errcode='40001';
    end if;
    return old;
  end if;
  if old.trashed_at is null and new.trashed_at is null then return new; end if;
  if (to_jsonb(new) - cleanup_columns) is distinct from (to_jsonb(old) - cleanup_columns) then
    raise exception 'Cannot edit metadata or file identity during deletion' using errcode='23514';
  end if;

  if old.trashed_at is null then
    if old.storage_status <> 'ready' or old.publish_until > clock_timestamp()
       or new.deletion_state->'purging' <> 'false'::jsonb
       or row(old.public_key,old.public_thumbnail_key,old.public_poster_key) is distinct from
          row(new.public_key,new.public_thumbnail_key,new.public_poster_key) then
      raise exception 'Item is busy or has changed' using errcode='40001';
    end if;
    -- AFTER the item is hidden so the cover trigger cannot change its version.
    update public.photography_albums set cover_item_id=null where cover_item_id=new.id;
  else
    if old.deletion_state->'purging' = 'false'::jsonb and new.deletion_state->'purging' = 'true'::jsonb
       and (old.deletion_state->'pending' <> '[]'::jsonb or old.public_key is not null
         or old.public_thumbnail_key is not null or old.public_poster_key is not null
         -- Match the 10-minute signed PUT lifetime and 2-minute safety margin.
         or old.upload_expires_at + interval '12 minutes' > clock_timestamp()) then
      raise exception 'Public cleanup or upload expiry still pending' using errcode='40001';
    end if;
    if (new.public_key is not null and new.public_key is distinct from old.public_key)
       or (new.public_thumbnail_key is not null and new.public_thumbnail_key is distinct from old.public_thumbnail_key)
       or (new.public_poster_key is not null and new.public_poster_key is distinct from old.public_poster_key)
       or (old.deletion_state->'purging' = 'true'::jsonb
           and new.deletion_state->'purging' is distinct from 'true'::jsonb) then
      raise exception 'Cannot reassign cleanup or reverse a purge' using errcode='40001';
    end if;
    if new.trashed_at is null and (
      old.deletion_state->'pending' <> '[]'::jsonb or old.public_key is not null
      or old.public_thumbnail_key is not null or old.public_poster_key is not null
      or new.storage_status <> 'ready' or new.status <> 'draft' or new.published_at is not null
      or new.allow_original_download
    ) then
      raise exception 'Only cleaned items can be restored as drafts' using errcode='40001';
    end if;
  end if;
  return new;
end;
$fn$;
revoke all on function private.photography_guard_trash() from public, anon, authenticated;
create trigger photography_guard_trash after update or delete on public.photography_items
  for each row execute function private.photography_guard_trash();

-- Keep the item version aligned with what a delete confirmation showed.
-- Item writes generally lock items before albums. Album-originated changes
-- must fail fast on an item lock instead of waiting in the opposite order.
create function private.photography_album_change()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
declare
  previous_id uuid;
  next_id uuid;
begin
  if tg_table_name = 'photography_albums' then
    if tg_op <> 'INSERT' then previous_id := old.cover_item_id; end if;
    if tg_op <> 'DELETE' then next_id := new.cover_item_id; end if;
    if previous_id is not distinct from next_id then return null; end if;
    if next_id is not null and not exists (
      select 1 from public.photography_album_items where album_id = new.id and item_id = next_id
    ) then
      raise exception 'Choose a cover from this album' using errcode='22023';
    end if;
  else
    if tg_op <> 'INSERT' then previous_id := old.item_id; end if;
    if tg_op <> 'DELETE' then next_id := new.item_id; end if;
  end if;

  perform 1 from public.photography_items
    where id in (previous_id,next_id) and trashed_at is null order by id for update nowait;
  if next_id is not null and not exists (
    select 1 from public.photography_items where id=next_id and storage_status='ready' and trashed_at is null
  ) then
    raise exception 'Photograph is unavailable' using errcode='40001';
  end if;
  -- Never interrupt a storage operation or invalidate a Trash worker's claim.
  update public.photography_items set updated_at=clock_timestamp()
    where id in (previous_id,next_id) and trashed_at is null and storage_status='ready';
  if tg_table_name = 'photography_album_items' and previous_id is not null then
    update public.photography_albums set cover_item_id=null
      where id=old.album_id and cover_item_id=previous_id;
  end if;
  return null;
exception when lock_not_available then
  raise exception 'Photograph is busy' using errcode='40001';
end;
$fn$;
revoke all on function private.photography_album_change() from public, anon, authenticated;
create trigger photography_cover_change after insert or update of cover_item_id or delete on public.photography_albums
  for each row execute function private.photography_album_change();
create trigger photography_membership_change after insert or update of album_id,item_id or delete on public.photography_album_items
  for each row execute function private.photography_album_change();

create or replace function public.photography_order_album(p_album_id uuid, p_item_ids uuid[])
returns void language plpgsql security invoker set search_path='' as $fn$
begin
  if cardinality(p_item_ids) is null or cardinality(p_item_ids)>2000 or
     (select count(distinct x) from unnest(p_item_ids) x)<>cardinality(p_item_ids) then
    raise exception 'Invalid album order' using errcode='22023';
  end if;
  perform 1 from public.photography_items p where p.id=any(p_item_ids) or exists (
    select 1 from public.photography_album_items a where a.album_id=p_album_id and a.item_id=p.id
  ) order by p.id for update;
  perform 1 from public.photography_albums where id=p_album_id for update;
  if not found then raise exception 'Album not found' using errcode='P0002'; end if;
  if (select count(*) from public.photography_items where id=any(p_item_ids)
      and storage_status='ready' and trashed_at is null) <> cardinality(p_item_ids) then
    raise exception 'Item is unavailable' using errcode='40001';
  end if;
  -- Hidden memberships keep their original position until a new visible order
  -- is saved. In that case restore them at the end, preserving relative order.
  with hidden as (
    select a.item_id, row_number() over(order by a.sort_position)::integer as pos
    from public.photography_album_items a join public.photography_items p on p.id=a.item_id
    where a.album_id=p_album_id and p.trashed_at is not null
  )
  update public.photography_album_items a set sort_position=cardinality(p_item_ids)+h.pos-1
    from hidden h where a.album_id=p_album_id and a.item_id=h.item_id;
  delete from public.photography_album_items a using public.photography_items p
    where a.album_id=p_album_id and p.id=a.item_id and p.trashed_at is null
    and not (a.item_id=any(p_item_ids));
  insert into public.photography_album_items(album_id,item_id,sort_position)
    select p_album_id,i,(ordinality-1)::integer from unnest(p_item_ids) with ordinality as ids(i,ordinality)
    on conflict(album_id,item_id) do update set sort_position=excluded.sort_position;
end;
$fn$;

-- Phase 2. Replace the old bulk signature; never leave an unversioned overload.
drop function public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text);
create function public.photography_edit_items(
  p_ids uuid[], p_metadata jsonb default '{}'::jsonb,
  p_tag_ids uuid[] default null, p_album_ids uuid[] default null,
  p_expected_updated_at timestamptz default null, p_gps_reviewed boolean default false,
  p_assignment_mode text default 'replace', p_expected_versions jsonb default null,
  p_overwrite boolean default false
) returns setof public.photography_items
language plpgsql security invoker set search_path = '' as $fn$
declare
  current_item public.photography_items;
  next_item public.photography_items;
  patch jsonb;
  album uuid;
  position integer;
  bulk boolean := p_assignment_mode='add';
begin
  if cardinality(p_ids) is null or cardinality(p_ids) not between 1 and 100 or
     (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids) or
     p_assignment_mode is null or p_assignment_mode not in ('replace','add') or
     p_gps_reviewed is null or p_overwrite is null or
     jsonb_typeof(p_metadata) is distinct from 'object' or
     coalesce(cardinality(p_tag_ids),0)>200 or coalesce(cardinality(p_album_ids),0)>100 then
    raise exception 'Invalid metadata operation' using errcode='22023';
  end if;
  if bulk then
    -- Even a one-row bulk selection uses the same restricted path.
    if p_gps_reviewed or p_expected_updated_at is not null or
       jsonb_typeof(p_expected_versions) is distinct from 'object' or exists (
      select 1 from jsonb_each(p_metadata) m where not case
        when m.key='featured' then jsonb_typeof(m.value)='boolean'
        when m.key='location_visibility' then m.value in ('"hidden"', '"approximate"', '"exact"')
        when m.key in ('location_name','region','country','camera_make','camera_model','lens_model')
          then jsonb_typeof(m.value)='string' and (m.value #>> '{}') ~ '\S'
        else false end
    ) then raise exception 'Invalid bulk metadata or version map' using errcode='22023'; end if;
    if (select count(*) from jsonb_object_keys(p_expected_versions)) <> cardinality(p_ids) or
       exists (select 1 from unnest(p_ids) x where jsonb_typeof(p_expected_versions->(x::text)) is distinct from 'string') then
      raise exception 'Expected one version for each selected item' using errcode='22023';
    end if;
  elsif cardinality(p_ids) <> 1 or p_expected_updated_at is null or p_expected_versions is not null or
        p_overwrite or exists (select 1 from jsonb_object_keys(p_metadata) k where k not in (
          'title','caption','description','alt_text','date_taken','capture_local','capture_timezone',
          'camera_make','camera_model','lens_model','aperture','shutter_speed','iso','focal_length',
          'exposure_compensation','camera_settings','latitude','longitude','altitude','location_name',
          'country','region','location_visibility','featured','allow_original_download','display_order',
          'width','height','duration_ms','orientation'
        )) then
    raise exception 'Invalid individual metadata or version' using errcode='22023';
  end if;

  -- Lock in UUID order and compare the versions *after* waiting for a writer.
  perform 1 from public.photography_items where id=any(p_ids) order by id for update;
  if (select count(*) from public.photography_items where id=any(p_ids)) <> cardinality(p_ids) then
    if bulk then raise exception 'Selection changed; reload before saving' using errcode='40001'; end if;
    raise exception 'Item not found' using errcode='P0002';
  end if;
  if exists (
    select 1 from public.photography_items p where p.id=any(p_ids) and
      (p.storage_status <> 'ready' or p.trashed_at is not null or p.updated_at is distinct from
       case when bulk then (p_expected_versions->>(p.id::text))::timestamptz else p_expected_updated_at end)
  ) then raise exception 'Item changed; reload before saving' using errcode='40001'; end if;

  for current_item in select * from public.photography_items where id=any(p_ids) order by id loop
    patch := p_metadata;
    if bulk and not p_overwrite then
      select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) into patch
        from jsonb_each(p_metadata) as m(k,v)
        where k in ('featured','location_visibility') or coalesce(to_jsonb(current_item)->>k,'') !~ '\S';
    end if;
    next_item := jsonb_populate_record(current_item, patch);
    if next_item is not distinct from current_item and not (p_gps_reviewed and not current_item.original_gps_reviewed) then
      continue;
    end if;
    if bulk then
      update public.photography_items set
        location_name=next_item.location_name,region=next_item.region,country=next_item.country,
        camera_make=next_item.camera_make,camera_model=next_item.camera_model,lens_model=next_item.lens_model,
        featured=next_item.featured,location_visibility=next_item.location_visibility
      where id=current_item.id;
      continue;
    end if;
    if next_item.allow_original_download and not (current_item.original_gps_reviewed or p_gps_reviewed) then
      raise exception 'Review original metadata before enabling downloads' using errcode='22023';
    end if;
    update public.photography_items set
        title=next_item.title,caption=next_item.caption,description=next_item.description,alt_text=next_item.alt_text,
        date_taken=next_item.date_taken,capture_local=next_item.capture_local,capture_timezone=next_item.capture_timezone,
        camera_make=next_item.camera_make,camera_model=next_item.camera_model,lens_model=next_item.lens_model,
        aperture=next_item.aperture,shutter_speed=next_item.shutter_speed,iso=next_item.iso,focal_length=next_item.focal_length,
        exposure_compensation=next_item.exposure_compensation,camera_settings=next_item.camera_settings,
        latitude=next_item.latitude,longitude=next_item.longitude,altitude=next_item.altitude,location_name=next_item.location_name,
        country=next_item.country,region=next_item.region,location_visibility=next_item.location_visibility,
        featured=next_item.featured,allow_original_download=next_item.allow_original_download,
        original_gps_reviewed=(current_item.original_gps_reviewed or p_gps_reviewed),display_order=next_item.display_order,
        width=next_item.width,height=next_item.height,duration_ms=next_item.duration_ms,orientation=next_item.orientation
    where id=current_item.id;
  end loop;

  if p_tag_ids is not null then
    if (select count(*) from public.photography_tags where id=any(p_tag_ids)) <> cardinality(p_tag_ids) then
      raise exception 'Invalid tags' using errcode='22023';
    end if;
    -- Advance versions for actual assignment changes, including tags-only
    -- saves. Leave fully skipped items untouched so the API count is accurate.
    with removed as (
      delete from public.photography_item_tags
      where not bulk and item_id=any(p_ids) and not (tag_id=any(p_tag_ids)) returning item_id
    ), added as (
      insert into public.photography_item_tags(item_id,tag_id)
        select i,t from unnest(p_ids) i cross join unnest(p_tag_ids) t
        on conflict do nothing returning item_id
    )
    update public.photography_items set updated_at=clock_timestamp()
      where id in (select item_id from removed union select item_id from added);
  end if;
  if p_album_ids is not null then
    perform 1 from public.photography_albums where id=any(p_album_ids) order by id for update;
    if (select count(*) from public.photography_albums where id=any(p_album_ids)) <> cardinality(p_album_ids) then
      raise exception 'Album not found' using errcode='P0002';
    end if;
    if not bulk then
      delete from public.photography_album_items where item_id=any(p_ids) and not (album_id=any(p_album_ids));
    end if;
    foreach album in array p_album_ids loop
      select coalesce(max(sort_position)+1,0) into position from public.photography_album_items where album_id=album;
      insert into public.photography_album_items(album_id,item_id,sort_position)
        select album,i,position+(row_number() over(order by i))::integer-1 from unnest(p_ids) i
        where not exists(select 1 from public.photography_album_items a where a.album_id=album and a.item_id=i)
        on conflict(album_id,item_id) do nothing;
    end loop;
  end if;
  return query select * from public.photography_items where id=any(p_ids) order by id;
end;
$fn$;

-- Capture wall time remains authoritative, including when there is no offset.
-- Apply every filter before both the count and the stable, bounded page.
create or replace function public.photography_list(p_filters jsonb)
returns jsonb language sql stable security invoker set search_path='' as $fn$
  with filtered as (
    select p.*, coalesce(p.capture_local,p.date_taken at time zone 'UTC') as capture_sort
    from public.photography_items p where p.trashed_at is null and
      p.storage_status in ('ready','publishing','unpublishing') and
      (coalesce(p_filters->>'type','all')='all' or p.media_type=p_filters->>'type') and
      (coalesce(p_filters->>'status','all')='all' or p.status=p_filters->>'status') and
      (coalesce(p_filters->>'q','')='' or concat_ws(' ',p.title,p.caption,p.location_name,p.original_filename) ilike '%'||(p_filters->>'q')||'%') and
      (coalesce(p_filters->>'camera','')='' or concat_ws(' ',p.camera_make,p.camera_model) ilike '%'||(p_filters->>'camera')||'%') and
      (coalesce(p_filters->>'year','')='' or extract(year from coalesce(p.capture_local,p.date_taken at time zone 'UTC'))::text=p_filters->>'year') and
      (coalesce(p_filters->>'tag','')='' or exists(select 1 from public.photography_item_tags t where t.item_id=p.id and t.tag_id=nullif(p_filters->>'tag','')::uuid)) and
      (coalesce(p_filters->>'album','')='' or exists(select 1 from public.photography_album_items a where a.item_id=p.id and a.album_id=nullif(p_filters->>'album','')::uuid)) and
      case p_filters->>'attention'
        when 'capture' then p.capture_local is null and p.date_taken is null
        when 'gps' then p.latitude is null and p.longitude is null
        when 'alt' then coalesce(p.alt_text,'') !~ '\S'
        when 'description' then coalesce(p.description,'') !~ '\S'
        when 'camera' then coalesce(p.camera_model,'') !~ '\S'
        when 'lens' then coalesce(p.lens_model,'') !~ '\S'
        else true
      end
  ), paged as (
    select * from filtered order by
      case when p_filters->>'sort'='title' then title end asc,
      case when p_filters->>'sort'='oldest' then created_at end asc,
      case when coalesce(p_filters->>'sort','taken') in ('taken','date_taken') then capture_sort end desc nulls last,
      case when p_filters->>'sort'='taken_oldest' then capture_sort end asc nulls last,
      case when p_filters->>'sort'='newest' then created_at end desc,id asc
      limit least(greatest(coalesce((p_filters->>'pageSize')::integer,36),1),60)
      offset (least(greatest(coalesce((p_filters->>'page')::integer,1),1),100000)-1)*least(greatest(coalesce((p_filters->>'pageSize')::integer,36),1),60)
  ) select jsonb_build_object(
    'items',coalesce((select jsonb_agg(to_jsonb(paged)-'capture_sort') from paged),'[]'::jsonb),
    'count',(select count(*) from filtered));
$fn$;

revoke all on function public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text,jsonb,boolean),
  public.photography_order_album(uuid,uuid[]), public.photography_list(jsonb) from public,anon,authenticated;
grant execute on function public.photography_edit_items(uuid[],jsonb,uuid[],uuid[],timestamptz,boolean,text,jsonb,boolean),
  public.photography_order_album(uuid,uuid[]), public.photography_list(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
