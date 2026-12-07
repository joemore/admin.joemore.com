-- Run as postgres after 006_software_shop.sql (and after seeding the Studio products).
begin;

-- On the first installation only, opt the seven known upcoming Studio products in.
-- Only records that can actually appear as previews participate in this bootstrap.
do $$
begin
  if to_regclass('software_private.shop_browse') is null then
    update public.software_products p
       set included_in_shop = true
     where p.studio_scene_id in (
       'gallery-of-you','rocket-launch','monitor-pile','tiny-planet',
       'neon-arcade','scary-corridor','pink-memory-lane'
     )
       and not p.included_in_shop and not p.archived and p.slug not in ('cart','checkout')
       and p.current_stable_release_id is null
       and not exists (
         select from public.software_releases r
         where r.product_id = p.id and r.channel = 'stable' and r.state in ('published','withdrawn')
       );
  end if;
end $$;

create or replace view software_private.shop_browse with (security_barrier = true) as
select id, slug, title, summary, product_type, cover_url, studio_url, demo_url,
       price_minor, currency, stable_version, size_bytes, compatibility, 'available'::text as availability
from public.software_shop_catalogue
union all
select p.id, p.slug, p.title, p.summary, p.product_type,
       -- Use the same public cover, Studio and Viewer URL formats as 006.
       case when p.cover_url ~ '^https://(www\.joemore\.com/studio-tool/([A-Za-z0-9_-]+/)*|cdn\.joemore\.com/u/(_thumbs/)?)[A-Za-z0-9_-]+\.(webp|png|jpe?g|avif|gif)$'
            then p.cover_url end,
       case when p.studio_url ~ '^https://www\.joemore\.com/studio-tool/?\?scene=[a-z0-9]+(-[a-z0-9]+)*$'
            then p.studio_url end,
       case when p.demo_url ~ '^https://3d-scenes\.joemore\.com/[a-z0-9]+(-[a-z0-9]+)*/?$'
            then p.demo_url end,
       null::bigint, null::text, null::text, null::bigint, null::text, 'coming_soon'::text
from public.software_products p
where p.included_in_shop and not p.archived and p.current_stable_release_id is null
  -- Publishing a first stable precedes the administrator's Make current action.
  -- Withdrawing the current stable clears its pointer and removes it from browsing.
  and not exists (
    select from public.software_releases r
    where r.product_id = p.id and r.channel = 'stable' and r.state = 'withdrawn'
  );

create or replace view public.software_shop_browse with (security_invoker = true) as
select id, slug, title, summary, product_type, cover_url, studio_url, demo_url,
       price_minor, currency, stable_version, size_bytes, compatibility, availability
from software_private.shop_browse;

revoke all on software_private.shop_browse,public.software_shop_browse from public,anon,authenticated,service_role;
grant select on software_private.shop_browse,public.software_shop_browse to anon,authenticated;
notify pgrst, 'reload schema';
commit;
