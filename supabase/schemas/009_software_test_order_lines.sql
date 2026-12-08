-- Apply once after 008 in JoeMore Studio as postgres. Existing grants, sessions,
-- deliveries, order references and immutable line snapshots stay in place.
begin;

alter table software_order_private.test_entitlements
  drop constraint test_entitlements_order_id_fkey,
  add foreign key (order_id) references software_order_private.test_orders(id);

alter table software_order_private.test_order_lines
  add column line_id uuid not null default gen_random_uuid(),
  add column position integer not null default 1 check (position > 0),
  drop constraint test_order_lines_pkey,
  add primary key (line_id),
  add unique (order_id, position),
  add unique (order_id, product_id);

-- Return the order snapshot once, with ordered lines. Only authorized download
-- detail includes coordinates. The original one-line representation remains
-- available at the top level for applications still running against 008.
create function software_order_private.order_payload(order_uuid uuid, include_storage boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select to_jsonb(header) || jsonb_build_object('lines',items.lines) ||
         case when jsonb_array_length(items.lines)=1 then items.lines->0 else '{}'::jsonb end
  from (
    select o.id,o.reference,o.recipient,o.created_at,o.claimed_at,e.revoked_at
    from software_order_private.test_orders o
    join software_order_private.test_entitlements e on e.order_id=o.id
    where o.id=order_uuid
  ) header
  cross join lateral (
    select jsonb_agg((to_jsonb(line)-array['position','storage']) ||
              case when include_storage then line.storage else '{}'::jsonb end order by line.position) as lines
    from (
      select l.line_id,l.position,l.product_id,l.title,l.description,l.version,l.licence,l.quantity,
             l.unit_price_minor,l.total_minor,l.amount_charged_minor,l.currency,l.release_id,l.file_id,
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

create view software_order_private.admin_order_receipts as
select d.order_id,d.id as delivery_id,d.current_delivery,o.created_at,
       snapshot.payload ||
       jsonb_build_object('delivery_id',d.id,'delivery_status',
         case when d.status='sending' and d.first_started_at < now()-interval '23 hours' then 'unknown' else d.status end,
         'delivery_error',d.error,'grant_expires_at',d.grant_expires_at) as payload
from software_order_private.test_deliveries d join software_order_private.test_orders o on d.order_id=o.id
cross join lateral (select software_order_private.order_payload(d.order_id,false) as payload) snapshot
where snapshot.payload is not null;

create function software_order_private.create_order(p_data jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  request_id_arg uuid := (p_data->>'request_id')::uuid;
  author uuid := (p_data->>'created_by')::uuid;
  buyer text := lower(btrim(p_data->>'recipient'));
  requested jsonb := coalesce(p_data->'lines',jsonb_build_array(p_data));
  snapshot jsonb;
  ord software_order_private.test_orders;
  item software_order_private.eligible;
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
    if not found or (item.version,item.unit_price_minor,item.currency) is distinct from
       (entry.v->>'expected_version',(entry.v->>'expected_unit_price_minor')::bigint,entry.v->>'expected_currency')
      then raise exception 'Product availability or price changed' using errcode='40001'; end if;
    qty := (entry.v->>'quantity')::bigint;
    if qty is null or qty not between 1 and 9007199254740991 or qty::numeric * item.unit_price_minor > 9007199254740991
      then raise exception 'Invalid project licence quantity or total' using errcode='23514'; end if;
    insert into software_order_private.test_order_lines
      (order_id,position,product_id,release_id,file_id,title,description,version,filename,quantity,unit_price_minor,currency)
    values(ord.id,entry.pos,item.product_id,item.release_id,item.file_id,item.title,item.description,item.version,
      item.filename,qty,item.unit_price_minor,item.currency);
  end loop;
  if exists(select from software_order_private.test_order_lines where order_id=ord.id
            group by currency having sum(total_minor)>9007199254740991)
    then raise exception 'Order currency total is too large' using errcode='23514'; end if;
  insert into software_order_private.test_entitlements(order_id) values(ord.id);
  insert into software_order_private.test_deliveries(order_id,request_id) values(ord.id,request_id_arg) returning id into delivery;
  return delivery;
end $$;

create or replace function software_order_private.admin_order(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  ord software_order_private.test_orders;
  order_id_arg uuid := (p_data->>'order_id')::uuid;
  request_id_arg uuid := (p_data->>'request_id')::uuid;
  delivery_id_arg uuid := (p_data->>'delivery_id')::uuid;
  result jsonb;
begin
  if p_action='eligible' then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.title,x.product_id),'[]') into result from
      (select product_id,title,version,unit_price_minor,currency from software_order_private.eligible) x;
    return result;
  elsif p_action='list' then
    select coalesce(jsonb_agg(x.payload order by x.created_at desc,x.order_id),'[]') into result
    from software_order_private.admin_order_receipts x where x.current_delivery;
    return result;
  elsif p_action='get' then
    select x.payload into result from software_order_private.admin_order_receipts x
    where x.order_id=order_id_arg and x.current_delivery;
    return result;
  elsif p_action='create' then
    delivery_id_arg := software_order_private.create_order(p_data);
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
  select x.payload into result from software_order_private.admin_order_receipts x where x.delivery_id=delivery_id_arg;
  return result;
end $$;

create or replace function software_order_private.read_order(p_reference text,p_token text) returns jsonb
language sql stable security definer set search_path='' as $$
  select software_order_private.order_payload(o.id,true) || jsonb_build_object('grant_expires_at',g.expires_at)
  from software_order_private.test_orders o
  join software_order_private.test_entitlements e on e.order_id=o.id and e.revoked_at is null
  cross join lateral (select software_order_private.guest_delivery(o.id,p_token) as expires_at) g
  left join software_order_private.customer() c on true
  where o.reference=p_reference and (
    (auth.uid() is null and g.expires_at is not null)
    or (c.id is not null and (o.claimed_by=c.id or
        (o.claimed_at is null and c.email=o.recipient and g.expires_at is not null))))
$$;

create or replace function software_order_private.my_orders() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(snapshot.payload order by o.created_at desc,o.id),'[]')
  from software_order_private.test_orders o
  join software_order_private.test_entitlements e on e.order_id=o.id and e.revoked_at is null
  join software_order_private.customer() c on c.id=o.claimed_by
  cross join lateral (select software_order_private.order_payload(o.id,false) as payload) snapshot
  where snapshot.payload is not null
$$;

-- All externally callable functions retain the specific grants installed in 008.
revoke all on software_order_private.admin_order_receipts from public,anon,authenticated,service_role;
revoke all on function software_order_private.create_order(jsonb),
  software_order_private.order_payload(uuid,boolean) from public,anon,authenticated,service_role;
drop view software_order_private.admin_orders,software_order_private.order_detail;
notify pgrst,'reload schema';
commit;
