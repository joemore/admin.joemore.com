-- Apply once after 010. The new Admin uses this read-only list RPC.
begin;

create index stripe_unpaid_mode_created_idx
  on software_order_private.stripe_attempts(mode, created_at desc, reference)
  where status <> 'paid';

create function software_order_private.order_activity(p_filter text)
returns jsonb language sql stable security definer set search_path='' as $$
  with activity as (
    select case when p_filter in ('all','test') then p_filter else 'live' end as filter
  ), orders as (
    select r.payload, r.created_at, r.order_id
    from software_order_private.test_orders o
    join software_order_private.admin_order_receipts r on r.order_id=o.id and r.current_delivery
    cross join activity
    where activity.filter='all'
       or (activity.filter='test' and o.order_kind in ('stripe_test','simulation'))
       or (activity.filter='live' and o.order_kind='stripe_live')
  ), unpaid as (
    select a.reference, a.status, a.mode, a.created_at, a.amount_total, a.currency
    from software_order_private.stripe_attempts a cross join activity
    where a.status <> 'paid' and (activity.filter='all' or a.mode=activity.filter)
    order by a.created_at desc, a.reference
    limit 100
  )
  select jsonb_build_object(
    'orders', coalesce((select jsonb_agg(payload order by created_at desc, order_id) from orders), '[]'),
    'checkouts', coalesce((select jsonb_agg(to_jsonb(u) order by created_at desc, reference) from unpaid u), '[]')
  )
$$;

create function public.software_order_activity(p_filter text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select software_order_private.order_activity(p_filter)
$$;
revoke all on function software_order_private.order_activity(text), public.software_order_activity(text)
  from public, anon, authenticated, service_role;
grant execute on function software_order_private.order_activity(text), public.software_order_activity(text)
  to service_role;
notify pgrst,'reload schema';
commit;
