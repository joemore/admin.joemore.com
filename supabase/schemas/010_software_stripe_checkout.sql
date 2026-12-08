-- Run once after 009 as postgres. The two private schemas stay outside the Data API.
begin;

-- Keep every 008/009 receipt, grant and line ID. A Stripe receipt enters this
-- ledger only after its paid event has matched a locally reserved snapshot.
alter table software_order_private.test_orders
  alter column created_by drop not null,
  add column order_kind text not null default 'simulation',
  add column paid_at timestamptz,
  add constraint order_kind_check check (
    (order_kind='simulation' and created_by is not null and paid_at is null) or
    (order_kind in ('stripe_test','stripe_live') and created_by is null and paid_at is not null)),
  add unique (id, order_kind);
alter table software_order_private.test_order_lines
  drop constraint test_order_lines_amount_charged_minor_check,
  add column order_kind text not null default 'simulation',
  add foreign key (order_id, order_kind) references software_order_private.test_orders(id, order_kind),
  add column transaction_minor bigint generated always as
    (case when order_kind='simulation' then 0 else unit_price_minor * quantity end) stored,
  add check (amount_charged_minor = case when order_kind='stripe_live' then unit_price_minor * quantity else 0 end);

create table software_order_private.stripe_attempts (
  order_id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null unique,
  reference text not null unique default ('PAY-' || upper(left(replace(gen_random_uuid()::text,'-',''),16))),
  mode text not null check (mode in ('test','live')),
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','paid','expired')),
  quote jsonb not null,
  lines jsonb not null,
  -- Stripe card presentment currencies with the same minor unit as the
  -- catalogue's Intl currency formatter. Update the checkout quote allowlist
  -- alongside this constraint. ISK and UGX, for example, differ by 100×.
  currency text not null check (currency in (
    'AED','AMD','ANG','AOA','ARS','AUD','AWG','AZN','BAM','BBD','BDT','BIF','BMD','BND','BOB','BRL','BSD',
    'BWP','BYN','BZD','CAD','CDF','CHF','CLP','CNY','COP','CRC','CVE','CZK','DJF','DKK','DOP','DZD','EGP',
    'ETB','EUR','FJD','FKP','GBP','GEL','GIP','GMD','GNF','GTQ','GYD','HKD','HNL','HTG','HUF','IDR','ILS',
    'INR','JMD','JPY','KES','KGS','KHR','KMF','KRW','KYD','KZT','LKR','LRD','LSL','MAD','MDL','MGA','MKD',
    'MNT','MOP','MUR','MVR','MWK','MXN','MYR','MZN','NAD','NGN','NIO','NOK','NPR','NZD','PAB','PEN','PGK',
    'PHP','PKR','PLN','PYG','QAR','RON','RUB','RWF','SAR','SBD','SCR','SEK','SGD','SHP','SLE','SRD','SZL',
    'THB','TJS','TOP','TRY','TTD','TWD','TZS','UAH','USD','UYU','UZS','VND','VUV','WST','XAF','XCD','XCG',
    'XOF','XPF','ZAR','ZMW')),
  amount_total bigint not null check (amount_total between 1 and 99999999),
  session_id text unique,
  session_url text,
  expires_at timestamptz,
  payment_intent text unique,
  check ((session_id is null and session_url is null and expires_at is null) or
         (session_id is not null and session_url is not null and expires_at is not null)),
  check (session_id is null or starts_with(session_id,'cs_' || mode || '_')),
  check ((session_id is not null or status <> 'paid') and (payment_intent is null or status='paid')),
  unique (mode, order_id)
);
create index stripe_unfulfilled_idx on software_order_private.stripe_attempts(created_at desc) where status <> 'paid';
create table software_order_private.stripe_events (
  mode text not null,
  event_id text not null,
  order_id uuid not null,
  event_type text not null check (event_type in ('checkout.session.completed','checkout.session.expired')),
  received_at timestamptz not null default now(),
  primary key (mode,event_id),
  foreign key (mode,order_id) references software_order_private.stripe_attempts(mode,order_id)
);
create index stripe_order_events_idx on software_order_private.stripe_events(order_id);
alter table software_order_private.stripe_attempts enable row level security;
alter table software_order_private.stripe_events enable row level security;
revoke all on software_order_private.stripe_attempts, software_order_private.stripe_events from public,anon,authenticated,service_role;

-- The existing authorization wrappers in 008 still decide who may obtain this payload.
create or replace function software_order_private.order_payload(order_uuid uuid, include_storage boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select to_jsonb(header) || jsonb_build_object('lines',items.lines) ||
         case when jsonb_array_length(items.lines)=1 then items.lines->0 else '{}'::jsonb end
  from (
    select o.id,o.reference,o.recipient,o.created_at,o.claimed_at,e.revoked_at,o.order_kind,o.paid_at
    from software_order_private.test_orders o
    join software_order_private.test_entitlements e on e.order_id=o.id
    where o.id=order_uuid
  ) header
  cross join lateral (
    select jsonb_agg((to_jsonb(line)-array['position','storage']) ||
              case when include_storage then line.storage else '{}'::jsonb end order by line.position) as lines
    from (
      select l.line_id,l.position,l.product_id,l.title,l.description,l.version,l.licence,l.quantity,
             l.unit_price_minor,l.total_minor,l.transaction_minor,l.amount_charged_minor,l.currency,l.release_id,l.file_id,
             l.filename,f.size_bytes,jsonb_build_object('object_key',f.object_key,
               'object_bucket',f.object_bucket,'object_account_id',f.object_account_id,'sha256',f.sha256) as storage
      from software_order_private.test_order_lines l
      join public.software_release_files f on f.id=l.file_id and f.release_id=l.release_id
        and f.is_primary and f.upload_state='verified' and f.format='zip'
      where l.order_id=header.id
    ) line
  ) items
  where jsonb_array_length(items.lines) = (select count(*) from software_order_private.test_order_lines l
                                          where l.order_id=header.id)
$$;

create function software_order_private.stripe_reserve(p_data jsonb)
returns software_order_private.stripe_attempts language plpgsql security invoker set search_path='' as $$
declare
  old_order software_order_private.stripe_attempts;
  item software_order_private.eligible;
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
        (l->>'product_id') is null)
    then raise exception 'Invalid checkout line or price' using errcode='22023'; end if;
  -- Sort before locking. A re-ordered submission is the same quote; preserve
  -- its original position independently for receipts.
  select jsonb_agg(jsonb_build_object('product_id',(l->>'product_id')::uuid,'quantity',(l->>'quantity')::int,
    'expected_version',l->>'expected_version','expected_unit_price_minor',(l->>'expected_unit_price_minor')::int,
    'expected_currency',l->>'expected_currency') order by (l->>'product_id')::uuid) into quote
  from jsonb_array_elements(p_data->'lines') l;
  if (select count(distinct l->>'product_id') from jsonb_array_elements(quote) l) <> jsonb_array_length(quote)
    then raise exception 'Duplicate product' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended((p_data->>'attempt_id')::uuid::text,1));
  select * into old_order from software_order_private.stripe_attempts where attempt_id=(p_data->>'attempt_id')::uuid for update;
  if found then
    if (old_order.quote,old_order.mode) is distinct from (quote,p_data->>'mode')
      then raise exception 'Attempt already used for a different quote' using errcode='23505'; end if;
    if old_order.status <> 'pending' then return old_order; end if;
    -- Stripe can prune creation idempotency keys after 24 hours. An old
    -- unbound reservation must never issue a second create with that key.
    if old_order.session_id is null and old_order.created_at <= now()-interval '23 hours'
      then raise exception 'Unbound checkout attempt timed out' using errcode='40001'; end if;
  end if;
  for entry in select l, pos::int as position from jsonb_array_elements(p_data->'lines') with ordinality as req(l,pos)
               order by (l->>'product_id')::uuid
  loop
    select * into item from software_order_private.eligible where product_id=(entry.l->>'product_id')::uuid for share;
    if not found or (item.version,item.unit_price_minor,item.currency) is distinct from
       (entry.l->>'expected_version',(entry.l->>'expected_unit_price_minor')::bigint,entry.l->>'expected_currency')
      then raise exception 'Product availability or price changed' using errcode='40001'; end if;
    if currency is not null and item.currency <> currency
      then raise exception 'Checkout requires one currency' using errcode='22023'; end if;
    currency := item.currency;
    total := total + item.unit_price_minor::numeric * (entry.l->>'quantity')::int;
    snapshot := snapshot || jsonb_build_array(to_jsonb(item) || jsonb_build_object(
      'position',entry.position,'quantity',(entry.l->>'quantity')::int,'licence','Project licence'));
  end loop;
  if total > 99999999 or (currency='USD' and total < 50)
    then raise exception 'Total outside payment range' using errcode='23514'; end if;
  if old_order.order_id is not null then
    -- Title, release and file identity are part of the quote, including
    -- retries of a bound open checkout. Positions may differ after a reorder.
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

-- Called with data from the already signature-verified event. Only a stored,
-- bound session can mint a receipt. Both event and order idempotency live here.
create function software_order_private.stripe_event(p_data jsonb)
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
       unit_price_minor,currency,amount_charged_minor)
      select a.order_id,kind,l.product_id,l.release_id,l.file_id,l.title,l.description,l.version,l.filename,l.licence,
        l.position,l.quantity,l.unit_price_minor,l.currency,case when a.mode='live' then l.quantity*l.unit_price_minor else 0 end
      from jsonb_to_recordset(a.lines) as l(product_id uuid,release_id uuid,file_id uuid,title text,description text,
        version text,filename text,licence text,position int,quantity bigint,unit_price_minor bigint,currency text);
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

alter table software_order_private.test_deliveries add column send_attempts integer not null default 0;
create function software_order_private.count_delivery_attempt() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.status='sending' and new.started_at is distinct from old.started_at then
    -- A retry can be re-armed just before provider deduplication expires and
    -- actually leased much later. Recheck the grace period under the row lock.
    -- A rotated token secret likewise requires a deliberately new delivery.
    if old.first_started_at <= now()-interval '23 hours' or
       (old.token_digest is not null and old.token_digest is distinct from new.token_digest)
      then return null; end if;
    new.send_attempts := old.send_attempts + 1;
  end if;
  return new;
end $$;
create trigger count_delivery_attempt before update of status on software_order_private.test_deliveries
  for each row execute function software_order_private.count_delivery_attempt();

-- A retry can already have been re-armed when a worker stops. Surface an
-- aged ambiguous delivery to the operator even if its last lease is pending.
create or replace view software_order_private.admin_order_receipts as
select d.order_id,d.id as delivery_id,d.current_delivery,o.created_at,
       snapshot.payload || jsonb_build_object('delivery_id',d.id,'delivery_status',
         case when d.status in ('sending','pending') and d.first_started_at <= now()-interval '23 hours' then 'unknown'
              else d.status end,'delivery_error',d.error,'grant_expires_at',d.grant_expires_at) as payload
from software_order_private.test_deliveries d join software_order_private.test_orders o on d.order_id=o.id
cross join lateral (select software_order_private.order_payload(d.order_id,false) as payload) snapshot
where snapshot.payload is not null;

create view software_order_private.stripe_delivery_work as
select a.mode,d.order_id,d.id as delivery_id,d.status,d.send_attempts,d.first_started_at,
  case when d.started_at is null then '-infinity'::timestamptz
       else d.started_at + make_interval(mins=>greatest(case when d.status='sending' then 2 else 1 end,
               least(60,1 << least(6,greatest(d.send_attempts-1,0))))) end as retry_after
from software_order_private.test_deliveries d
join software_order_private.stripe_attempts a on a.order_id=d.order_id and a.status='paid'
join software_order_private.test_entitlements e on e.order_id=d.order_id and e.revoked_at is null
where d.current_delivery and d.status in ('pending','sending','failed','unknown')
  and (d.first_started_at is null or d.first_started_at > now()-interval '23 hours');

create function software_order_private.stripe_order(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  a software_order_private.stripe_attempts;
  result jsonb;
begin
  if jsonb_typeof(p_data) is distinct from 'object'
    then raise exception 'Expected order data' using errcode='22023'; end if;
  case p_action
  when 'reserve' then
    a := software_order_private.stripe_reserve(p_data);
  when 'bind' then
    select * into a from software_order_private.stripe_attempts
      where mode=p_data->>'mode' and order_id=(p_data->>'order_id')::uuid for update;
    if not found then raise exception 'Unknown checkout' using errcode='P0002'; end if;
    if not starts_with(coalesce(p_data->>'session_id',''),'cs_' || a.mode || '_') or
       coalesce(p_data->>'session_url','') !~ '^https://checkout[.]stripe[.]com/[^[:space:]]+$' or
       nullif(p_data->>'expires_at','') is null
      then raise exception 'Invalid Checkout Session' using errcode='22023'; end if;
    if a.session_id is null then
      update software_order_private.stripe_attempts set session_id=p_data->>'session_id',
        session_url=p_data->>'session_url',expires_at=(p_data->>'expires_at')::timestamptz where order_id=a.order_id returning * into a;
    elsif a.session_id <> p_data->>'session_id' then
      raise exception 'Checkout is already bound' using errcode='23505';
    end if;
  when 'status' then
    select jsonb_build_object('status',status) into result from software_order_private.stripe_attempts
      where mode=p_data->>'mode' and session_id=p_data->>'session_id';
    return result;
  when 'event' then
    return software_order_private.stripe_event(p_data);
  when 'unfulfilled' then
    select coalesce(jsonb_agg(to_jsonb(u) order by created_at desc),'[]') into result from
      (select reference,status,mode,created_at,amount_total,currency from software_order_private.stripe_attempts
       where status <> 'paid' order by created_at desc limit 100) u;
    return result;
  when 'due' then
    if p_data ? 'mode' and coalesce(p_data->>'mode','') not in ('test','live')
      then raise exception 'Invalid delivery mode' using errcode='22023'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('order_id',w.order_id,'delivery_id',w.delivery_id,'delivery_status',w.status)
               order by w.retry_after,w.order_id),'[]') into result from
      (select * from software_order_private.stripe_delivery_work where send_attempts < 8 and retry_after <= now()
         and (not (p_data ? 'mode') or mode=p_data->>'mode')
       order by retry_after,order_id limit 25) w;
    return result;
  when 'retry' then
    -- Keep the original delivery, grant, provider message and idempotency key.
    -- Acknowledge ambiguous old attempts manually before rotating the link with Admin resend.
    if p_data ? 'automatic' and jsonb_typeof(p_data->'automatic') is distinct from 'boolean'
      then raise exception 'Invalid retry option' using errcode='22023'; end if;
    -- Two workers can fetch the same due list. Re-read the retry schedule
    -- after acquiring the lease row; another send may already have failed.
    perform from software_order_private.test_deliveries where id=(p_data->>'delivery_id')::uuid
      and order_id=(p_data->>'order_id')::uuid for update;
    update software_order_private.test_deliveries d set status='pending',error=null
      from software_order_private.stripe_delivery_work w where d.id=w.delivery_id and d.id=(p_data->>'delivery_id')::uuid
        and d.order_id=(p_data->>'order_id')::uuid and d.status in ('failed','unknown')
        and (not coalesce((p_data->>'automatic')::boolean,false) or (w.send_attempts < 8 and w.retry_after <= now()));
    return to_jsonb(found);
  else raise exception 'Invalid Stripe order action' using errcode='22023';
  end case;
  return to_jsonb(a)-array['quote','payment_intent'];
end $$;
create function public.software_stripe_order(p_action text,p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$ select software_order_private.stripe_order(p_action,p_data) $$;
revoke all on software_order_private.stripe_delivery_work from public,anon,authenticated,service_role;
revoke all on function software_order_private.stripe_reserve(jsonb),software_order_private.stripe_event(jsonb),
  software_order_private.count_delivery_attempt(),software_order_private.stripe_order(text,jsonb),
  public.software_stripe_order(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function software_order_private.stripe_order(text,jsonb),public.software_stripe_order(text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
