-- Install once as postgres after 007. Keep software_order_private out of the Data API.
begin;

create schema software_order_private;
revoke all on schema software_order_private from public, anon, authenticated, service_role;
grant usage on schema software_order_private to anon, authenticated, service_role;

-- This ledger has its own references, lines and entitlements, separate from paid sales.
create table software_order_private.test_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default ('TEST-' || upper(left(replace(gen_random_uuid()::text,'-',''),16))),
  create_request_id uuid not null unique,
  recipient text not null check (length(recipient) <= 254 and recipient ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_at timestamptz
);
create index test_orders_claimed_idx on software_order_private.test_orders(claimed_by, created_at desc) where claimed_by is not null;

create table software_order_private.test_order_lines (
  order_id uuid primary key references software_order_private.test_orders(id),
  product_id uuid not null,
  release_id uuid not null,
  file_id uuid not null references public.software_release_files(id),
  title text not null,
  description text,
  version text not null,
  filename text not null,
  licence text not null default 'Project licence',
  quantity bigint not null check (quantity between 1 and 9007199254740991),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  total_minor bigint generated always as (unit_price_minor * quantity) stored check (total_minor <= 9007199254740991),
  amount_charged_minor bigint not null default 0 check (amount_charged_minor = 0),
  foreign key (product_id,release_id) references public.software_releases(product_id,id)
);
create table software_order_private.test_entitlements (
  order_id uuid primary key references software_order_private.test_order_lines(order_id),
  revoked_at timestamptz
);
create table software_order_private.test_deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references software_order_private.test_orders(id),
  request_id uuid not null unique,
  current_delivery boolean not null default true,
  status text not null default 'pending' check (status in ('pending','sending','accepted','failed','unknown')),
  first_started_at timestamptz,
  started_at timestamptz,
  token_digest text check (token_digest ~ '^[0-9a-f]{64}$'),
  grant_expires_at timestamptz,
  provider_id text,
  error text
);
create unique index test_current_delivery_idx on software_order_private.test_deliveries(order_id) where current_delivery;
create table software_order_private.guest_sessions (
  token_digest text primary key check (token_digest ~ '^[0-9a-f]{64}$'),
  delivery_id uuid not null references software_order_private.test_deliveries(id)
);
create index test_sessions_delivery_idx on software_order_private.guest_sessions(delivery_id);

-- Every read of file coordinates joins the immutable pinned release and verified primary.
create view software_order_private.order_detail as
select o.id,o.reference,o.recipient,o.created_at,o.claimed_at,o.claimed_by,e.revoked_at,
       l.product_id,l.title,l.description,l.version,l.licence,l.quantity,l.unit_price_minor,l.total_minor,
       l.amount_charged_minor,l.currency,l.release_id,l.file_id,l.filename,
       f.object_key,f.object_account_id,f.object_bucket,f.size_bytes,f.sha256
from software_order_private.test_orders o
join software_order_private.test_order_lines l on l.order_id=o.id
join software_order_private.test_entitlements e on e.order_id=o.id
join public.software_release_files f on f.id=l.file_id and f.release_id=l.release_id
  and f.is_primary and f.upload_state='verified' and f.format='zip';

create view software_order_private.admin_orders as
select o.id,o.reference,o.recipient,o.created_at,o.claimed_at,o.revoked_at,
       o.product_id,o.title,o.version,o.licence,o.quantity,o.unit_price_minor,o.total_minor,
       o.currency,o.release_id,o.file_id,o.filename,d.id as delivery_id,d.current_delivery,
       case when d.status='sending' and d.first_started_at < now()-interval '23 hours' then 'unknown'
            else d.status end as delivery_status,
       d.error as delivery_error,d.grant_expires_at
from software_order_private.order_detail o
join software_order_private.test_deliveries d on d.order_id=o.id;

create view software_order_private.eligible as
select p.id as product_id,p.title,p.summary as description,p.price_minor as unit_price_minor,p.currency,
       r.id as release_id,r.version,f.id as file_id,f.display_filename as filename
from public.software_products p
join public.software_releases r on r.id=p.current_stable_release_id and r.product_id=p.id
join public.software_release_files f on f.release_id=r.id and f.is_primary and f.upload_state='verified' and f.format='zip'
where p.included_in_shop and not p.archived and r.state='published' and r.channel='stable' and p.price_minor is not null;

-- The established Admin server checks active membership, MFA and request origin before using this service-only RPC.
create function software_order_private.admin_order(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  ord software_order_private.test_orders;
  item software_order_private.eligible;
  order_id_arg uuid := (p_data->>'order_id')::uuid;
  request_id_arg uuid := (p_data->>'request_id')::uuid;
  delivery_id_arg uuid := (p_data->>'delivery_id')::uuid;
  buyer text := lower(btrim(p_data->>'recipient'));
  qty bigint := (p_data->>'quantity')::bigint;
  result jsonb;
begin
  if p_action='eligible' then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.title,x.product_id),'[]') into result from
      (select product_id,title,version,unit_price_minor,currency from software_order_private.eligible) x;
    return result;
  elsif p_action='list' then
    select coalesce(jsonb_agg(to_jsonb(x)-'current_delivery' order by x.created_at desc,x.id),'[]') into result
      from software_order_private.admin_orders x where x.current_delivery;
    return result;
  elsif p_action='get' then
    select to_jsonb(x)-'current_delivery' into result from software_order_private.admin_orders x where x.id=order_id_arg and x.current_delivery;
    return result;
  elsif p_action='create' then
    if request_id_arg is null or not exists (select from public.admin_users where user_id=(p_data->>'created_by')::uuid and is_active)
      then raise exception 'Active Admin and request ID required' using errcode='22023'; end if;
    -- Concurrent retries serialize before selecting the authoritative catalogue or inserting a receipt.
    perform pg_advisory_xact_lock(hashtextextended(request_id_arg::text,0));
    select * into ord from software_order_private.test_orders where create_request_id=request_id_arg;
    if found then
      if (ord.recipient,ord.created_by) is distinct from (buyer,(p_data->>'created_by')::uuid)
         or not exists (select from software_order_private.test_order_lines l where l.order_id=ord.id
                        and l.product_id=(p_data->>'product_id')::uuid and l.quantity=qty)
        then raise exception 'Request already used' using errcode='23505'; end if;
    else
      select * into item from software_order_private.eligible where product_id=(p_data->>'product_id')::uuid for share;
      if not found or (item.version,item.unit_price_minor,item.currency) is distinct from
        (p_data->>'expected_version',(p_data->>'expected_unit_price_minor')::bigint,p_data->>'expected_currency')
        then raise exception 'Product availability or price changed. Refresh before creating the order.' using errcode='40001'; end if;
      if qty is null or qty not between 1 and 9007199254740991 or qty::numeric * item.unit_price_minor > 9007199254740991
        then raise exception 'Invalid project licence quantity or total' using errcode='23514'; end if;
      insert into software_order_private.test_orders(create_request_id,recipient,created_by)
      values(request_id_arg,buyer,(p_data->>'created_by')::uuid) returning * into ord;
      insert into software_order_private.test_order_lines
        (order_id,product_id,release_id,file_id,title,description,version,filename,quantity,unit_price_minor,currency)
      values(ord.id,item.product_id,item.release_id,item.file_id,item.title,item.description,item.version,item.filename,qty,item.unit_price_minor,item.currency);
      insert into software_order_private.test_entitlements(order_id) values(ord.id);
      insert into software_order_private.test_deliveries(order_id,request_id) values(ord.id,request_id_arg);
    end if;
    select id into delivery_id_arg from software_order_private.test_deliveries where order_id=ord.id and request_id=request_id_arg;
  else
    select * into ord from software_order_private.test_orders where id=order_id_arg for update;
    if not found then raise exception 'Order not found' using errcode='P0002'; end if;
    if p_action='revoke' then
      update software_order_private.test_entitlements set revoked_at=coalesce(revoked_at,now()) where order_id=ord.id;
      select id into delivery_id_arg from software_order_private.test_deliveries where order_id=ord.id and current_delivery;
    elsif p_action='resend' then
      if exists(select from software_order_private.test_entitlements where order_id=ord.id and revoked_at is not null)
        then raise exception 'Test access revoked' using errcode='23514'; end if;
      select id into delivery_id_arg from software_order_private.test_deliveries where order_id=ord.id and request_id=request_id_arg;
      if not found then
        if exists(select from software_order_private.test_deliveries where order_id=ord.id and current_delivery
                  and status='sending' and started_at > now()-interval '2 minutes')
          then raise exception 'Delivery is still in progress' using errcode='40001'; end if;
        update software_order_private.test_deliveries set current_delivery=false where order_id=ord.id and current_delivery;
        insert into software_order_private.test_deliveries(order_id,request_id) values(ord.id,request_id_arg) returning id into delivery_id_arg;
      end if;
    elsif p_action='begin_delivery' then
      if coalesce(p_data->>'token_digest','') !~ '^[0-9a-f]{64}$' then raise exception 'Invalid digest' using errcode='22023'; end if;
      -- Retrying a lost acknowledgement uses the identical template, secret and provider key, inside the provider's 24h deduplication window.
      update software_order_private.test_deliveries set status='sending',started_at=now(),first_started_at=coalesce(first_started_at,now()),
             token_digest=p_data->>'token_digest',grant_expires_at=coalesce(grant_expires_at,now()+interval '7 days')
      where order_id=ord.id and id=delivery_id_arg and current_delivery and
            (status='pending' or (status='sending' and started_at <= now()-interval '2 minutes'
              and first_started_at > now()-interval '23 hours' and token_digest=p_data->>'token_digest'))
        and exists(select from software_order_private.test_entitlements where order_id=ord.id and revoked_at is null);
      return to_jsonb(found);
    elsif p_action='finish_delivery' then
      update software_order_private.test_deliveries set
        status=case when (p_data->>'success')::boolean then 'accepted' when (p_data->>'unknown')::boolean then 'unknown' else 'failed' end,
        provider_id=nullif(left(p_data->>'provider_id',300),''),
        error=case when (p_data->>'success')::boolean then null else left(p_data->>'error',300) end
      -- A late positive receipt can settle an uncertain result from an overlapping retry.
      where order_id=ord.id and id=delivery_id_arg and (status='sending' or
            (status in ('unknown','failed') and (p_data->>'success')::boolean));
      return to_jsonb(found);
    else raise exception 'Invalid order action' using errcode='22023';
    end if;
  end if;
  select to_jsonb(x)-'current_delivery' into result from software_order_private.admin_orders x where x.delivery_id=delivery_id_arg;
  return result;
end $$;

-- JWT identity comes from PostgREST. Recheck the live session, confirmed address and MFA
-- so calling an authenticated RPC directly enforces the public application's account policy.
create function software_order_private.customer() returns table(id uuid,email text)
language sql stable security invoker set search_path='' as $$
  select u.id,lower(u.email) from auth.users u
  join auth.sessions s on s.user_id=u.id and s.id=(auth.jwt()->>'session_id')::uuid
  where u.id=auth.uid() and u.email is not null and u.email_confirmed_at is not null
    and not coalesce(u.is_anonymous,false) and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    and (s.not_after is null or s.not_after>now()) and auth.jwt()->>'role'='authenticated'
    and auth.jwt()->>'aal' in ('aal1','aal2') and not exists (
      select from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]')) a where coalesce(a->>'method',a#>>'{}')='recovery')
    and (auth.jwt()->>'aal'='aal2' or not exists(select from auth.mfa_factors m where m.user_id=u.id and m.status='verified'))
$$;

create function software_order_private.digest_token(p_token text) returns text
language sql immutable strict security invoker set search_path='' as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{43}$' then encode(sha256(convert_to(p_token,'UTF8')),'hex') end
$$;

create function software_order_private.exchange(p_reference text,p_token text,p_session_digest text) returns boolean
language plpgsql security definer set search_path='' as $$
declare chosen uuid;
begin
  if p_session_digest is null or p_session_digest !~ '^[a-f0-9]{64}$' then return false; end if;
  select d.id into chosen from software_order_private.test_orders o
    join software_order_private.test_entitlements e on e.order_id=o.id and e.revoked_at is null
    join software_order_private.test_deliveries d on d.order_id=o.id and d.current_delivery
    where o.reference=p_reference and d.token_digest=software_order_private.digest_token(p_token)
      and d.grant_expires_at>now() and d.status in ('sending','accepted','unknown')
      and (auth.uid() is null or exists(select from software_order_private.customer() c
        where c.email=o.recipient and (o.claimed_at is null or o.claimed_by=c.id)));
  if not found then return false; end if;
  insert into software_order_private.guest_sessions(token_digest,delivery_id) values(p_session_digest,chosen)
    on conflict (token_digest) do nothing;
  return exists(select from software_order_private.guest_sessions where token_digest=p_session_digest and delivery_id=chosen);
end $$;

-- The same grant and entitlement checks protect reads, PDF, file signing and account binding.
create function software_order_private.guest_delivery(p_order_id uuid,p_token text) returns timestamptz
language sql stable security invoker set search_path='' as $$
  select d.grant_expires_at from software_order_private.guest_sessions s
  join software_order_private.test_deliveries d on d.id=s.delivery_id
  where s.token_digest=software_order_private.digest_token(p_token) and d.order_id=p_order_id
    and d.current_delivery and d.grant_expires_at>now() and d.status in ('sending','accepted','unknown')
$$;

create function software_order_private.read_order(p_reference text,p_token text) returns jsonb
language sql stable security definer set search_path='' as $$
  select to_jsonb(o)-'claimed_by' || jsonb_build_object('grant_expires_at',g.expires_at)
  from software_order_private.order_detail o
  cross join lateral (select software_order_private.guest_delivery(o.id,p_token) as expires_at) g
  left join software_order_private.customer() c on true
  where o.reference=p_reference and o.revoked_at is null and (
    (auth.uid() is null and g.expires_at is not null)
    or (c.id is not null and (o.claimed_by=c.id or
        (o.claimed_at is null and c.email=o.recipient and g.expires_at is not null))))
$$;

create function software_order_private.claim(p_reference text,p_token text) returns boolean
language plpgsql security definer set search_path='' as $$
declare ord software_order_private.test_orders;
begin
  select * into ord from software_order_private.test_orders where reference=p_reference for update;
  if not found then return false; end if;
  update software_order_private.test_orders o set claimed_by=c.id,claimed_at=coalesce(o.claimed_at,now())
  from software_order_private.customer() c where o.id=ord.id and o.recipient=c.email
    and (o.claimed_at is null or o.claimed_by=c.id)
    and software_order_private.guest_delivery(o.id,p_token) is not null
    and exists(select from software_order_private.test_entitlements where order_id=o.id and revoked_at is null);
  return found;
end $$;

create function software_order_private.my_orders() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(o)-array['claimed_by','object_key','object_bucket','object_account_id','sha256']
                           order by o.created_at desc,o.id),'[]')
  from software_order_private.order_detail o join software_order_private.customer() c on c.id=o.claimed_by
  where o.revoked_at is null
$$;

create function public.software_test_order_admin(p_action text,p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$ select software_order_private.admin_order(p_action,p_data) $$;
create function public.software_exchange_test_order(p_reference text,p_token text,p_session_digest text) returns boolean
language sql volatile security invoker set search_path='' as $$ select software_order_private.exchange(p_reference,p_token,p_session_digest) $$;
create function public.software_test_order(p_reference text,p_token text default null) returns jsonb
language sql stable security invoker set search_path='' as $$ select software_order_private.read_order(p_reference,p_token) $$;
create function public.software_claim_test_order(p_reference text,p_token text) returns boolean
language sql volatile security invoker set search_path='' as $$ select software_order_private.claim(p_reference,p_token) $$;
create function public.software_my_test_orders() returns jsonb
language sql stable security invoker set search_path='' as $$ select software_order_private.my_orders() $$;

alter table software_order_private.test_orders enable row level security;
alter table software_order_private.test_order_lines enable row level security;
alter table software_order_private.test_entitlements enable row level security;
alter table software_order_private.test_deliveries enable row level security;
alter table software_order_private.guest_sessions enable row level security;
revoke all on all tables in schema software_order_private from public,anon,authenticated,service_role;
revoke all on all functions in schema software_order_private from public,anon,authenticated,service_role;
revoke all on function public.software_test_order_admin(text,jsonb),
  public.software_exchange_test_order(text,text,text),public.software_test_order(text,text),
  public.software_claim_test_order(text,text),public.software_my_test_orders() from public,anon,authenticated,service_role;

grant execute on function software_order_private.admin_order(text,jsonb),public.software_test_order_admin(text,jsonb) to service_role;
grant execute on function software_order_private.exchange(text,text,text),public.software_exchange_test_order(text,text,text),
  software_order_private.read_order(text,text),public.software_test_order(text,text) to anon,authenticated;
grant execute on function software_order_private.claim(text,text),public.software_claim_test_order(text,text),
  software_order_private.my_orders(),public.software_my_test_orders() to authenticated;
notify pgrst,'reload schema';
commit;
