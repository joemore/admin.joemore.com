-- Optional catalogue seed. Run after 005, as postgres. Re-running preserves Joe's catalogue edits.
begin;
insert into public.software_products (studio_scene_id, slug, title, product_type, summary, cover_url, studio_url, demo_url)
select scene_id, scene_id, title, 'website_3d', summary, 'https://www.joemore.com/studio-tool/' || thumbnail,
  'https://www.joemore.com/studio-tool?scene=' || scene_id, 'https://3d-scenes.joemore.com/' || scene_id || '/'
from (values
  ('gallery-of-you','Gallery of You','Hang your photographs around a gold sculpture and write a label for each piece.','gallery-of-you.webp'),
  ('rocket-launch','Rocket Launch','Put your images on the illuminated screens of an orbital launchpad.','rocket-launch.webp'),
  ('command-center','Command Center','Dress a creative workstation with your own monitor artwork, tablet image and shelf sign.','command-center.webp'),
  ('monitor-pile','Monitor Pile','Explore Earth from orbit on vintage CRTs, then put your own photographs on the screens.','monitor-pile.webp'),
  ('tiny-planet','Tiny Planet','Hang a favourite photograph and write your own signposts on a miniature world.','tiny-planet.webp'),
  ('neon-arcade','Neon Arcade','Light up six arcade cabinets with your pictures and your words.','neon-arcade.webp'),
  ('scary-corridor','Scary Corridor','Place six photographs along a corridor of shifting tiles and shadows.','scary-corridor.webp'),
  ('pink-memory-lane','Pink Memory Lane','Let your favourite photographs lead the way along a winding pink lane.','pink-memory-lane.png')
) as scenes(scene_id,title,summary,thumbnail)
on conflict (studio_scene_id) do nothing;
commit;
