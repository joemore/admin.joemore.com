-- Run in JoeMore Supabase Studio as postgres after 005_software_downloads.sql.
begin;

-- Bootstrap this specific installation once. Re-applying the file preserves editorial changes.
do $$
begin
  if not exists (select from pg_attribute where attrelid = 'public.software_products'::regclass
                 and attname = 'included_in_shop' and not attisdropped) then
    alter table public.software_products
      add column included_in_shop boolean not null default false,
      add column shop_compatibility text check (length(shop_compatibility) <= 1000),
      add constraint software_shop_slug_available check (not included_in_shop or slug not in ('cart','checkout'));
    update public.software_products p set included_in_shop = true,
      shop_compatibility = case when exists (
        select from public.software_releases r where r.id = p.current_stable_release_id
        and r.product_id = p.id and r.version = '1.0.0' and r.channel = 'stable' and r.state = 'published'
      ) then 'Blender 5.2 for scene editing. The ready-built site needs HTTP, JavaScript and WebGL 2. The source build was tested with Node.js 22.13 and Yarn 4.18.1.' end
    where p.id = '825d1e85-df61-4575-9d91-27c7be05e589';
  end if;
end $$;

-- Preserve 005's row lock and revision check. Save the slug and listing together so a
-- single Details edit can unlist a product and reuse a shop-reserved slug atomically.
create or replace function software_private.software_edit_shop_product(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare saved public.software_products;
begin
  if p_data ? 'included_in_shop' and jsonb_typeof(p_data->'included_in_shop') is distinct from 'boolean' then
    raise exception 'Invalid software shop listing flag' using errcode = '22023';
  end if;
  perform software_private.software_action('edit_product', p_data - array['slug','included_in_shop','shop_compatibility']);
  update public.software_products set
    slug = case when p_data ? 'slug' then p_data->>'slug' else slug end,
    included_in_shop = coalesce((p_data->>'included_in_shop')::boolean, included_in_shop),
    shop_compatibility = case when p_data ? 'shop_compatibility' then nullif(btrim(p_data->>'shop_compatibility'), '') else shop_compatibility end
  where id = (p_data->>'product_id')::uuid returning * into strict saved;
  return to_jsonb(saved);
end $$;

create or replace function public.software_edit_shop_product(p_data jsonb) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select software_private.software_edit_shop_product(p_data)
$$;
revoke all on function software_private.software_edit_shop_product(jsonb),public.software_edit_shop_product(jsonb)
  from public,anon,authenticated,service_role;
grant execute on function software_private.software_edit_shop_product(jsonb),public.software_edit_shop_product(jsonb) to service_role;

-- The trusted private view owns the joins. Both views contain only public fields.
-- Direct access to the private namespace and raw tables stays restricted by 005.
create or replace view software_private.shop_catalogue with (security_barrier = true) as
select
  p.id, p.slug, p.title, p.summary, p.product_type,
  case when p.cover_url ~ '^https://(www\.joemore\.com/studio-tool/([A-Za-z0-9_-]+/)*|cdn\.joemore\.com/u/(_thumbs/)?)[A-Za-z0-9_-]+\.(webp|png|jpe?g|avif|gif)$'
       then p.cover_url end as cover_url,
  case when p.studio_url ~ '^https://www\.joemore\.com/studio-tool/?\?scene=[a-z0-9]+(-[a-z0-9]+)*$'
       then p.studio_url end as studio_url,
  case when p.demo_url ~ '^https://3d-scenes\.joemore\.com/[a-z0-9]+(-[a-z0-9]+)*/?$'
       then p.demo_url end as demo_url,
  p.price_minor, p.currency, r.version as stable_version, f.size_bytes, p.shop_compatibility as compatibility
from public.software_products p
join public.software_releases r on r.id = p.current_stable_release_id and r.product_id = p.id
join public.software_release_files f on f.release_id = r.id and f.is_primary and f.upload_state = 'verified'
where p.included_in_shop and not p.archived and r.state = 'published' and r.channel = 'stable';

create or replace view public.software_shop_catalogue with (security_invoker = true) as
select id, slug, title, summary, product_type, cover_url, studio_url, demo_url,
       price_minor, currency, stable_version, size_bytes, compatibility from software_private.shop_catalogue;

revoke all on software_private.shop_catalogue,public.software_shop_catalogue from public,anon,authenticated,service_role;
grant select on software_private.shop_catalogue,public.software_shop_catalogue to anon,authenticated;
notify pgrst, 'reload schema';
commit;
