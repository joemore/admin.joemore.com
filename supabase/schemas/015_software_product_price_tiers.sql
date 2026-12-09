-- Run once in the software catalogue database as postgres, after 005–014.
-- Command Center and Gallery of You start on the approved Tier 8. Existing receipts keep their snapshots.
begin;
alter table public.software_products add column price_tier_id uuid
  references public.software_price_tiers(id) on delete restrict;
alter table software_order_private.test_order_lines
  add column price_tier_id uuid references public.software_price_tiers(id),
  add column price_history_id uuid references public.software_price_history(id),
  add check ((price_tier_id is null) = (price_history_id is null));

create index software_products_tier_idx on public.software_products(price_tier_id)
  where price_tier_id is not null;
create index test_order_lines_price_tier_idx on software_order_private.test_order_lines(price_tier_id)
  where price_tier_id is not null;
create index test_order_lines_price_history_idx on software_order_private.test_order_lines(price_history_id)
  where price_history_id is not null;

-- Every monetary decision has an immutable history row from 014. The private
-- lookup agrees with the published amount and ignores non-monetary activity.
create view software_private.tier_prices as
select t.id as tier_id, c.code as currency,
       case when c.code='GBP' then t.gbp_minor else a.amount_minor end as amount_minor,
       h.id as price_history_id, c.minor_digits
from public.software_price_tiers t
join public.software_price_currencies c on c.enabled
left join public.software_price_tier_amounts a on a.tier_id=t.id and a.currency=c.code
join lateral (
  select id, new_amount_minor from public.software_price_history
  where tier_id=t.id and currency=c.code and event_type in ('opening','initial','change','clear','readd')
  order by sequence desc limit 1
) h on h.new_amount_minor = case when c.code='GBP' then t.gbp_minor else a.amount_minor end
where not t.archived;
revoke all on software_private.tier_prices from public,anon,authenticated,service_role;

-- Product identity comes from the unique Studio scene identifier, independent of an editable slug.
-- Fail atomically if either approved product or either price is missing in this database.
do $assign$
declare
  selected_tier uuid;
  assigned integer;
begin
  select id into selected_tier from public.software_price_tiers
    where label='Tier 8' and not archived for share;
  perform from public.software_price_currencies where code in ('GBP','USD') order by code for share;
  if (select count(*) from software_private.tier_prices where tier_id=selected_tier
      and (currency,amount_minor) in (('GBP',1999),('USD',2599))) <> 2 then
    raise exception 'Verify active Tier 8 has approved GBP 19.99 and USD 25.99 in the catalogue database.';
  end if;
  update public.software_products set price_tier_id=selected_tier
    where studio_scene_id in ('command-center','gallery-of-you');
  get diagnostics assigned = row_count;
  if assigned <> 2 then
    raise exception 'Both Command Center and Gallery of You must exist before assigning Tier 8.';
  end if;
end
$assign$;

-- Preserve the existing catalogue validation and optimistic edit in the same transaction as assignment.
create function software_private.save_tier_product(p_action text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  tier uuid := (p_data->>'price_tier_id')::uuid;
  saved jsonb;
begin
  if tier is null or p_data ?| array['price_minor','currency'] then
    raise exception 'Select an active software price tier' using errcode='22023';
  end if;
  if p_action='create_product' then
    saved := software_private.software_action('create_product', p_data - 'price_tier_id');
  elsif p_action='edit_product' then
    saved := software_private.software_edit_shop_product(p_data - 'price_tier_id');
  else
    raise exception 'Unknown product action' using errcode='22023';
  end if;
  perform from public.software_price_tiers where id=tier and not archived for share;
  if not found then
    raise exception 'Select an active software price tier' using errcode='22023';
  end if;
  update public.software_products p set price_tier_id=tier where p.id=(saved->>'id')::uuid
    returning to_jsonb(p) into strict saved;
  return saved;
end $$;

-- The versioned entry point also fails closed if an updated Admin reaches an older database.
create function public.software_save_tier_product(p_action text,p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select software_private.save_tier_product(p_action,p_data)
$$;
revoke all on function software_private.save_tier_product(text,jsonb),public.software_save_tier_product(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function software_private.save_tier_product(text,jsonb),public.software_save_tier_product(text,jsonb)
  to service_role;

create or replace function public.software_action(p_action text,p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select case when p_action in ('create_product','edit_product')
    then software_private.save_tier_product(p_action,p_data)
    else software_private.software_action(p_action,p_data) end
$$;
create or replace function public.software_edit_shop_product(p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select software_private.save_tier_product('edit_product',p_data)
$$;

-- The public projections grant access only to enabled currency metadata and sellable prices.
create view software_private.shop_currencies with (security_barrier=true) as
  select code,display_name,minor_digits,display_position from public.software_price_currencies where enabled;
create view public.software_shop_currencies with (security_invoker=true) as
  select code,display_name,minor_digits,display_position from software_private.shop_currencies;
revoke all on software_private.shop_currencies,public.software_shop_currencies from public,anon,authenticated,service_role;
grant select on software_private.shop_currencies,public.software_shop_currencies to anon,authenticated;

create or replace view software_private.shop_catalogue with (security_barrier = true) as
select
  p.id, p.slug, p.title, p.summary, p.product_type,
  case when p.cover_url ~ '^https://(www\.joemore\.com/studio-tool/([A-Za-z0-9_-]+/)*|cdn\.joemore\.com/u/(_thumbs/)?)[A-Za-z0-9_-]+\.(webp|png|jpe?g|avif|gif)$'
       then p.cover_url end as cover_url,
  case when p.studio_url ~ '^https://www\.joemore\.com/studio-tool/?\?scene=[a-z0-9]+(-[a-z0-9]+)*$'
       then p.studio_url end as studio_url,
  case when p.demo_url ~ '^https://3d-scenes\.joemore\.com/[a-z0-9]+(-[a-z0-9]+)*/?$'
       then p.demo_url end as demo_url,
  base.amount_minor::bigint as price_minor, base.currency, r.version as stable_version, f.size_bytes, p.shop_compatibility as compatibility,
  p.price_tier_id, coalesce(pricing.prices, '[]'::jsonb) as prices
from public.software_products p
join public.software_releases r on r.id = p.current_stable_release_id and r.product_id = p.id
join public.software_release_files f on f.release_id = r.id and f.is_primary and f.upload_state = 'verified'
left join software_private.tier_prices base on base.tier_id=p.price_tier_id and base.currency='GBP'
left join lateral (
  select jsonb_agg(jsonb_build_object('currency',tp.currency,'amount_minor',tp.amount_minor,
    'price_history_id',tp.price_history_id) order by tp.currency) as prices
  from software_private.tier_prices tp where tp.tier_id=p.price_tier_id
) pricing on true
where p.included_in_shop and not p.archived and r.state = 'published' and r.channel = 'stable';

create or replace view public.software_shop_catalogue with (security_invoker = true) as
select id, slug, title, summary, product_type, cover_url, studio_url, demo_url,
       price_minor, currency, stable_version, size_bytes, compatibility, price_tier_id, prices from software_private.shop_catalogue;

create or replace view software_private.shop_browse with (security_barrier = true) as
select id, slug, title, summary, product_type, cover_url, studio_url, demo_url,
       price_minor, currency, stable_version, size_bytes, compatibility, 'available'::text as availability, price_tier_id, prices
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
       null::bigint, null::text, null::text, null::bigint, null::text, 'coming_soon'::text, null::uuid, '[]'::jsonb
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
       price_minor, currency, stable_version, size_bytes, compatibility, availability, price_tier_id, prices
from software_private.shop_browse;

create or replace view software_order_private.eligible as
select p.id as product_id,p.title,p.summary as description,t.gbp_minor::bigint as unit_price_minor,'GBP'::text as currency,
       r.id as release_id,r.version,f.id as file_id,f.display_filename as filename, t.id as price_tier_id
from public.software_products p
join public.software_price_tiers t on t.id=p.price_tier_id and not t.archived
join public.software_releases r on r.id=p.current_stable_release_id and r.product_id=p.id
join public.software_release_files f on f.release_id=r.id and f.is_primary and f.upload_state='verified' and f.format='zip'
where p.included_in_shop and not p.archived and r.state='published' and r.channel='stable';

-- The caller already holds product/release/file and tier row locks through
-- eligible. Lock currency availability before reading the reviewed price.
create function software_order_private.reserved_price(tier uuid, code text)
returns software_private.tier_prices language plpgsql security invoker set search_path='' as $$
declare price software_private.tier_prices;
begin
  perform 1 from public.software_price_currencies where software_price_currencies.code=reserved_price.code and enabled for share;
  if found then select * into price from software_private.tier_prices p where p.tier_id=tier and p.currency=code; end if;
  if price.price_history_id is null then
    raise exception 'Product availability or price changed' using errcode='40001';
  end if;
  return price;
end $$;
revoke all on function software_order_private.reserved_price(uuid,text) from public,anon,authenticated,service_role;

create or replace function software_order_private.create_order(p_data jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  request_id_arg uuid := (p_data->>'request_id')::uuid;
  author uuid := (p_data->>'created_by')::uuid;
  buyer text := lower(btrim(p_data->>'recipient'));
  requested jsonb := coalesce(p_data->'lines',jsonb_build_array(p_data));
  snapshot jsonb;
  ord software_order_private.test_orders;
  item software_order_private.eligible;
  price software_private.tier_prices;
  entry record;
  qty bigint;
  delivery uuid;
begin
  if request_id_arg is null or not exists (select from public.admin_users where user_id=author and is_active)
    then raise exception 'Active Admin and request ID required' using errcode='22023'; end if;
  if jsonb_typeof(requested) <> 'array' or requested='[]'::jsonb
    then raise exception 'Choose at least one product' using errcode='22023'; end if;

  -- Canonical preview fields also allow a scalar request from the running 008
  -- Admin to replay as the same one-line request. Compare the complete order.
  select jsonb_agg(jsonb_build_object('product_id',(v->>'product_id')::uuid,'quantity',(v->>'quantity')::bigint,
    'expected_unit_price_minor',(v->>'expected_unit_price_minor')::bigint,'expected_currency',v->>'expected_currency',
    'expected_version',v->>'expected_version') order by pos) into requested
  from jsonb_array_elements(requested) with ordinality as lines(v,pos);
  perform pg_advisory_xact_lock(hashtextextended(request_id_arg::text,0));
  select * into ord from software_order_private.test_orders where create_request_id=request_id_arg;
  if found then
    select jsonb_agg(jsonb_build_object('product_id',l.product_id,'quantity',l.quantity,
      'expected_unit_price_minor',l.unit_price_minor,'expected_currency',l.currency,'expected_version',l.version)
      order by l.position) into snapshot from software_order_private.test_order_lines l where l.order_id=ord.id;
    if (ord.recipient,ord.created_by,snapshot) is distinct from (buyer,author,requested)
      then raise exception 'Request already used' using errcode='23505'; end if;
    select d.id into strict delivery from software_order_private.test_deliveries d where d.order_id=ord.id and d.request_id=request_id_arg;
    return delivery;
  end if;

  insert into software_order_private.test_orders(create_request_id,recipient,created_by)
    values(request_id_arg,buyer,author) returning * into ord;
  -- Lock catalogue rows in a common product order across concurrent orders.
  -- Persist positions separately so customer-facing output retains cart order.
  for entry in select v,pos from jsonb_array_elements(requested) with ordinality as lines(v,pos)
               order by v->>'product_id'
  loop
    select * into item from software_order_private.eligible where product_id=(entry.v->>'product_id')::uuid for share;
    if not found then raise exception 'Product availability or price changed' using errcode='40001'; end if;
    price := software_order_private.reserved_price(item.price_tier_id,item.currency);
    if (item.version,price.amount_minor,price.currency) is distinct from
       (entry.v->>'expected_version',(entry.v->>'expected_unit_price_minor')::bigint,entry.v->>'expected_currency')
      then raise exception 'Product availability or price changed' using errcode='40001'; end if;
    qty := (entry.v->>'quantity')::bigint;
    if qty is null or qty not between 1 and 9007199254740991 or qty::numeric * price.amount_minor > 9007199254740991
      then raise exception 'Invalid project licence quantity or total' using errcode='23514'; end if;
    insert into software_order_private.test_order_lines
      (order_id,position,product_id,release_id,file_id,title,description,version,filename,quantity,unit_price_minor,currency,price_tier_id,price_history_id)
    values(ord.id,entry.pos,item.product_id,item.release_id,item.file_id,item.title,item.description,item.version,
      item.filename,qty,price.amount_minor,price.currency,item.price_tier_id,price.price_history_id);
  end loop;
  if exists(select from software_order_private.test_order_lines where order_id=ord.id
            group by currency having sum(total_minor)>9007199254740991)
    then raise exception 'Order currency total is too large' using errcode='23514'; end if;
  insert into software_order_private.test_entitlements(order_id) values(ord.id);
  insert into software_order_private.test_deliveries(order_id,request_id) values(ord.id,request_id_arg) returning id into delivery;
  return delivery;
end $$;

create or replace function software_order_private.stripe_reserve(p_data jsonb)
returns software_order_private.stripe_attempts language plpgsql security invoker set search_path='' as $$
declare
  old_order software_order_private.stripe_attempts;
  item software_order_private.eligible;
  price software_private.tier_prices;
  entry record;
  quote jsonb;
  snapshot jsonb := '[]';
  total numeric := 0;
  currency text;
begin
  if (p_data->>'attempt_id') is null or coalesce(p_data->>'mode','') not in ('test','live') or
     jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 100
    then raise exception 'Invalid checkout attempt or lines' using errcode='22023'; end if;
  if exists (select from jsonb_array_elements(p_data->'lines') l where
        jsonb_typeof(l->'quantity') is distinct from 'number' or coalesce(l->>'quantity','') !~ '^[1-9][0-9]{0,2}$' or
        jsonb_typeof(l->'expected_unit_price_minor') is distinct from 'number' or
        coalesce(l->>'expected_unit_price_minor','') !~ '^[1-9][0-9]{0,7}$' or
        coalesce(l->>'expected_currency','') !~ '^[A-Z]{3}$' or nullif(l->>'expected_version','') is null or
        (l->>'product_id') is null or (l->>'expected_price_tier_id') is null or (l->>'expected_price_history_id') is null)
    then raise exception 'Invalid checkout line or price' using errcode='22023'; end if;
  -- Sort before locking. A re-ordered submission is the same quote; preserve
  -- its original position independently for receipts.
  select jsonb_agg(jsonb_build_object('product_id',(l->>'product_id')::uuid,'quantity',(l->>'quantity')::int,
    'expected_version',l->>'expected_version','expected_unit_price_minor',(l->>'expected_unit_price_minor')::int,
    'expected_currency',l->>'expected_currency','expected_price_tier_id',(l->>'expected_price_tier_id')::uuid,
    'expected_price_history_id',(l->>'expected_price_history_id')::uuid) order by (l->>'product_id')::uuid) into quote
  from jsonb_array_elements(p_data->'lines') l;
  if (select count(distinct l->>'product_id') from jsonb_array_elements(quote) l) <> jsonb_array_length(quote)
    then raise exception 'Duplicate product' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended((p_data->>'attempt_id')::uuid::text,1));
  select * into old_order from software_order_private.stripe_attempts where attempt_id=(p_data->>'attempt_id')::uuid for update;
  if found then
    if (old_order.quote,old_order.mode) is distinct from (quote,p_data->>'mode')
      then raise exception 'Attempt already used for a different quote' using errcode='23505'; end if;
    -- An exact replay after binding returns the existing Stripe session at its reserved price.
    if old_order.status <> 'pending' or old_order.session_id is not null then return old_order; end if;
    -- Stripe can prune creation idempotency keys after 24 hours. An old
    -- unbound reservation must never issue a second create with that key.
    if old_order.created_at <= now()-interval '23 hours'
      then raise exception 'Unbound checkout attempt timed out' using errcode='40001'; end if;
  end if;
  for entry in select l, pos::int as position from jsonb_array_elements(p_data->'lines') with ordinality as req(l,pos)
               order by (l->>'product_id')::uuid
  loop
    select * into item from software_order_private.eligible where product_id=(entry.l->>'product_id')::uuid for share;
    if not found then raise exception 'Product availability or price changed' using errcode='40001'; end if;
    price := software_order_private.reserved_price(item.price_tier_id,entry.l->>'expected_currency');
    item.unit_price_minor := price.amount_minor;
    item.currency := price.currency;
    if (item.version,item.unit_price_minor,item.currency,item.price_tier_id,price.price_history_id) is distinct from
       (entry.l->>'expected_version',(entry.l->>'expected_unit_price_minor')::bigint,entry.l->>'expected_currency',
        (entry.l->>'expected_price_tier_id')::uuid,(entry.l->>'expected_price_history_id')::uuid)
      then raise exception 'Product availability or price changed' using errcode='40001'; end if;
    if currency is not null and item.currency <> currency
      then raise exception 'Checkout requires one currency' using errcode='22023'; end if;
    currency := item.currency;
    total := total + item.unit_price_minor::numeric * (entry.l->>'quantity')::int;
    snapshot := snapshot || jsonb_build_array(to_jsonb(item) || jsonb_build_object(
      'price_history_id',price.price_history_id,'position',entry.position,'quantity',(entry.l->>'quantity')::int,'licence','Project licence'));
  end loop;
  -- Schema 010 restricts presentment to supported card currencies. All lines have the same
  -- locked registry entry. Its precision must match Stripe's charge unit for that currency.
  if price.minor_digits <> (case when currency in
      ('BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','VND','VUV','XAF','XOF','XPF')
      then 0 else 2 end) then
    raise exception 'Currency precision is unavailable for card checkout' using errcode='23514';
  end if;
  if total > 99999999 or (currency='USD' and total < 50)
    then raise exception 'Total outside payment range' using errcode='23514'; end if;
  if old_order.order_id is not null then
    -- Before binding, also confirm title, release and file identity. Line order can differ on retry.
    if exists (select l-'position' from jsonb_array_elements(snapshot) l except
               select l-'position' from jsonb_array_elements(old_order.lines) l)
      then raise exception 'Checkout snapshot changed' using errcode='40001'; end if;
    return old_order;
  end if;
  select jsonb_agg(l order by (l->>'position')::int) into snapshot from jsonb_array_elements(snapshot) l;
  insert into software_order_private.stripe_attempts(attempt_id,mode,quote,lines,currency,amount_total)
    values((p_data->>'attempt_id')::uuid,p_data->>'mode',quote,snapshot,currency,total) returning * into old_order;
  return old_order;
end $$;

create or replace function software_order_private.stripe_event(p_data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  a software_order_private.stripe_attempts;
  prior software_order_private.stripe_events;
  d software_order_private.test_deliveries;
  kind text := 'stripe_' || (p_data->>'mode');
  event_type_arg text := p_data->>'event_type';
  paid_time timestamptz;
begin
  if coalesce(event_type_arg,'') not in ('checkout.session.completed','checkout.session.expired') or
    coalesce(p_data->>'event_id','') !~ '^evt_[A-Za-z0-9_]{1,250}$'
    then raise exception 'Invalid event' using errcode='22023'; end if;
  select * into a from software_order_private.stripe_attempts
    where order_id=(p_data->>'order_id')::uuid and attempt_id=(p_data->>'attempt_id')::uuid and mode=p_data->>'mode' for update;
  if not found or a.session_id is null or a.session_id is distinct from p_data->>'session_id' or
    (a.currency,a.amount_total) is distinct from (upper(p_data->>'currency'),(p_data->>'amount_total')::bigint)
    then raise exception 'Event does not match a bound checkout' using errcode='40001'; end if;
  insert into software_order_private.stripe_events(mode,event_id,order_id,event_type)
    values (a.mode,p_data->>'event_id',a.order_id,event_type_arg) on conflict (mode,event_id) do nothing;
  if not found then
    select * into strict prior from software_order_private.stripe_events where mode=a.mode and event_id=p_data->>'event_id';
    if (prior.order_id,prior.event_type) is distinct from (a.order_id,event_type_arg)
      then raise exception 'Event identity already used' using errcode='23505'; end if;
  elsif event_type_arg='checkout.session.completed' and p_data->>'payment_status'='paid' and a.status <> 'paid' then
    -- Even if expiry arrived first, a verified paid completion is authoritative.
    paid_time := coalesce((p_data->>'paid_at')::timestamptz,now());
    insert into software_order_private.test_orders(id,create_request_id,reference,recipient,order_kind,created_at,paid_at)
      values(a.order_id,a.order_id,a.reference,lower(btrim(p_data->>'recipient')),kind,paid_time,paid_time);
    insert into software_order_private.test_order_lines
      (order_id,order_kind,product_id,release_id,file_id,title,description,version,filename,licence,position,quantity,
       unit_price_minor,currency,price_tier_id,price_history_id,amount_charged_minor)
      select a.order_id,kind,l.product_id,l.release_id,l.file_id,l.title,l.description,l.version,l.filename,l.licence,
        l.position,l.quantity,l.unit_price_minor,l.currency,l.price_tier_id,l.price_history_id,case when a.mode='live' then l.quantity*l.unit_price_minor else 0 end
      from jsonb_to_recordset(a.lines) as l(product_id uuid,release_id uuid,file_id uuid,title text,description text,
        version text,filename text,licence text,position int,quantity bigint,unit_price_minor bigint,currency text,price_tier_id uuid,price_history_id uuid);
    insert into software_order_private.test_entitlements(order_id) values(a.order_id);
    insert into software_order_private.test_deliveries(order_id,request_id) values(a.order_id,a.order_id);
    update software_order_private.stripe_attempts set status='paid', payment_intent=nullif(p_data->>'payment_intent','')
      where order_id=a.order_id returning * into a;
  elsif event_type_arg='checkout.session.expired' and a.status='pending' then
    update software_order_private.stripe_attempts set status='expired' where order_id=a.order_id returning * into a;
  end if;
  select * into d from software_order_private.test_deliveries where order_id=a.order_id and current_delivery;
  return jsonb_build_object('status',a.status,'order_id',a.order_id,'delivery_id',d.id,'delivery_status',d.status);
end $$;

notify pgrst, 'reload schema';
commit;
