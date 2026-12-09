-- Apply once after 011. Start tracking alerts with the next paid live receipt.
begin;

create table software_order_private.sale_alerts (
  order_id uuid primary key references software_order_private.test_orders(id),
  state text not null default 'pending' check (state in ('pending','claimed','sent','unknown')),
  claim_id uuid,
  claimed_at timestamptz,
  check ((state='pending' and claim_id is null and claimed_at is null) or
         (state<>'pending' and claim_id is not null and claimed_at is not null))
);
alter table software_order_private.sale_alerts enable row level security;
revoke all on software_order_private.sale_alerts from public, anon, authenticated, service_role;

create function software_order_private.queue_sale_alert()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  insert into software_order_private.sale_alerts(order_id) values(new.id);
  return new;
end $$;
create trigger queue_live_sale_alert after insert on software_order_private.test_orders
  for each row when (new.order_kind='stripe_live') execute function software_order_private.queue_sale_alert();
revoke all on function software_order_private.queue_sale_alert() from public, anon, authenticated, service_role;

create function software_order_private.sale_alert(p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  order_arg uuid := (p_data->>'order_id')::uuid;
  claim_arg uuid := (p_data->>'claim_id')::uuid;
  operation text := p_data->>'operation';
  alert software_order_private.sale_alerts;
  item_count bigint;
begin
  if p_data->>'mode' is distinct from 'live' or claim_arg is null or order_arg is null or
     coalesce(operation,'') not in ('claim','sent','retry','unknown') then
    raise exception 'Invalid sale alert operation' using errcode='22023';
  end if;
  if not exists(select from software_order_private.stripe_attempts
      where order_id=order_arg and mode='live' and status='paid' and session_id=p_data->>'session_id') then
    raise exception 'Sale alert requires a matching paid checkout' using errcode='40001';
  end if;

  select * into alert from software_order_private.sale_alerts where order_id=order_arg for update;
  if not found or alert.state in ('sent','unknown') then
    return jsonb_build_object('state','done');
  end if;
  if operation='claim' then
    -- A lost provider acknowledgement cannot safely be resent. The normal send
    -- takes at most ten seconds; a later Stripe retry settles an abandoned claim.
    if alert.state='claimed' and alert.claimed_at < clock_timestamp()-interval '2 minutes' then
      update software_order_private.sale_alerts set state='unknown' where order_id=order_arg;
      return jsonb_build_object('state','done');
    end if;
    if alert.state='claimed' and alert.claim_id<>claim_arg then
      return jsonb_build_object('state','busy');
    end if;
    if alert.state='pending' then
      update software_order_private.sale_alerts
        set state='claimed', claim_id=claim_arg, claimed_at=clock_timestamp() where order_id=order_arg;
    end if;
    select sum(quantity) into strict item_count from software_order_private.test_order_lines where order_id=order_arg;
    return jsonb_build_object('state','claimed','itemCount',item_count);
  end if;

  if alert.state='claimed' and alert.claim_id=claim_arg then
    if operation='retry' then
      update software_order_private.sale_alerts set state='pending', claim_id=null, claimed_at=null where order_id=order_arg;
    else
      update software_order_private.sale_alerts set state=operation where order_id=order_arg;
    end if;
  end if;
  return jsonb_build_object('state','done');
end $$;
revoke all on function software_order_private.sale_alert(jsonb) from public, anon, authenticated, service_role;
grant execute on function software_order_private.sale_alert(jsonb) to service_role;

-- Preserve the service-role-only invoker and its existing operations and grants.
create or replace function public.software_stripe_order(p_action text,p_data jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select case when p_action='sale_alert' then software_order_private.sale_alert(p_data)
    else software_order_private.stripe_order(p_action,p_data) end
$$;
notify pgrst,'reload schema';
commit;
