-- JoeMore Admin. Run once as postgres, after 013_software_price_tiers.sql.
-- Install the registry, opening snapshots and write API in one transaction.
begin;
lock table public.software_price_tiers, public.software_price_tier_amounts,
  public.software_price_fx_rates in access exclusive mode;

create schema software_pricing_private;
revoke all on schema software_pricing_private from public, anon, authenticated, service_role;

create table public.software_price_currencies (
  code text primary key check (code ~ '^[A-Z]{3}$'),
  display_name text not null check (length(btrim(display_name)) between 1 and 100),
  minor_digits smallint not null check (minor_digits between 0 and 6),
  display_position integer not null unique check (display_position >= 0),
  enabled boolean not null,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  constraint software_price_permanent_base check (code <> 'GBP' or (enabled and minor_digits = 2))
);
insert into public.software_price_currencies(code, display_name, minor_digits, display_position, enabled) values
  ('GBP','Pound sterling',2,0,true), ('USD','US dollar',2,1,true),
  ('AUD','Australian dollar',2,2,true), ('CAD','Canadian dollar',2,3,true),
  ('BRL','Brazilian real',2,4,true), ('EUR','Euro',2,5,true),
  ('JPY','Japanese yen',0,6,true), ('MXN','Mexican peso',2,7,true),
  ('NZD','New Zealand dollar',2,8,true), ('CNY','Chinese yuan / renminbi',2,9,false);

alter table public.software_price_tier_amounts
  drop constraint software_price_tier_amounts_currency_check,
  add check (currency <> 'GBP'),
  add foreign key (currency) references public.software_price_currencies(code);
alter table public.software_price_fx_rates
  drop constraint software_price_fx_rates_currency_check,
  add check (currency <> 'GBP'),
  add foreign key (currency) references public.software_price_currencies(code);

create table public.software_price_history (
  id uuid primary key default gen_random_uuid(),
  sequence bigint generated always as identity unique not null,
  tier_id uuid references public.software_price_tiers(id) on delete restrict,
  currency text references public.software_price_currencies(code) on delete restrict,
  event_type text not null,
  old_amount_minor integer check (old_amount_minor > 0),
  new_amount_minor integer check (new_amount_minor > 0),
  old_label text,
  new_label text,
  actor_kind text not null,
  actor_id uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  check ((actor_kind = 'migration' and actor_id is null and event_type = 'opening') or
         (actor_kind = 'admin' and actor_id is not null and event_type <> 'opening')),
  check (case
    when event_type in ('opening','initial','readd','change','clear') then
      tier_id is not null and currency is not null and old_label is null and new_label is null and
      case event_type
        when 'change' then old_amount_minor is not null and new_amount_minor is not null and old_amount_minor <> new_amount_minor
        when 'clear' then old_amount_minor is not null and new_amount_minor is null
        else old_amount_minor is null and new_amount_minor is not null end
    when event_type in ('rename','archive','restore') then
      tier_id is not null and currency is null and old_amount_minor is null and new_amount_minor is null and
      case when event_type = 'rename' then old_label is not null and new_label is not null and old_label <> new_label
           else old_label is null and new_label is null end
    when event_type in ('enable','disable') then
      tier_id is null and currency is not null and old_amount_minor is null and new_amount_minor is null
        and old_label is null and new_label is null
    else false end)
);
create index software_price_history_tier_recent on public.software_price_history (tier_id, sequence desc);
create index software_price_history_tier_currency_recent on public.software_price_history (tier_id, currency, sequence desc);
create index software_price_history_currency on public.software_price_history(currency) where currency is not null;
comment on table public.software_price_history is
  'Immutable pricing decisions and activity. Opening rows capture what was stored when 014 ran. Earlier decisions are unknown.';
comment on column public.software_price_history.id is
  'Future reservation: lock the tier and snapshot the latest monetary event for that tier/currency by sequence. Require a non-null new_amount_minor. Save the tier ID and this price-version UUID alongside unit amount, currency, quantity and charged amount; carry those IDs through payment. Pre-tier order lines retain NULL IDs. Never infer an assignment from an amount or timestamp.';
comment on column public.software_price_history.actor_id is
  'Verified Admin session user ID supplied by the server. Stored as a durable identity even if the account is removed; NULL for migration opening snapshots.';

insert into public.software_price_history (tier_id,currency,event_type,new_amount_minor,actor_kind,occurred_at)
  select id,'GBP','opening',gbp_minor,'migration',transaction_timestamp()
    from public.software_price_tiers order by gbp_minor,id;
insert into public.software_price_history (tier_id,currency,event_type,new_amount_minor,actor_kind,occurred_at)
  select tier_id,currency,'opening',amount_minor,'migration',transaction_timestamp()
    from public.software_price_tier_amounts order by tier_id,currency;

create function software_pricing_private.guard_currency() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514', message = 'Disable the planning currency to retain its history.';
  end if;
  if new.code <> old.code then
    raise exception using errcode = '23514', message = 'Currency codes are permanent.';
  end if;
  if old.minor_digits <> new.minor_digits and (
    exists (select 1 from public.software_price_history where currency = old.code and tier_id is not null)
    or exists (select 1 from public.software_price_tier_amounts where currency = old.code)
  ) then
    raise exception using errcode = '23514', message = 'Recorded price versions fix the minor-unit precision.';
  end if;
  return new;
end
$$;
create trigger software_price_currency_guard before update or delete on public.software_price_currencies
  for each row execute function software_pricing_private.guard_currency();
create trigger software_price_currency_revision before update on public.software_price_currencies
  for each row execute function public.software_price_bump_revision();

create function software_pricing_private.keep_history() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = '55000', message = 'Price history is append-only.';
end
$$;
create trigger software_price_history_immutable before update or delete or truncate on public.software_price_history
  for each statement execute function software_pricing_private.keep_history();

-- Only the server can call the RPC. Its separate UUID parameter comes from the verified
-- Admin session; the JSON payload carries editable fields and concurrency tokens only.
create function software_pricing_private.write_price(p_actor uuid, p_action text, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  tier public.software_price_tiers%rowtype;
  amount public.software_price_tier_amounts%rowtype;
  registry public.software_price_currencies%rowtype;
  currency_code text := p_data->>'currency';
  tier_id_arg uuid := (p_data->>'id')::uuid;
  label_arg text := btrim(p_data->>'label');
  gbp_arg integer := (p_data->>'gbp_minor')::integer;
  price_arg integer := (p_data->>'amount_minor')::integer;
  revision_arg bigint := (p_data->>'revision')::bigint;
  stamp_arg timestamptz := (p_data->>'updated_at')::timestamptz;
  archived_arg boolean := (p_data->>'archived')::boolean;
  enabled_arg boolean := (p_data->>'enabled')::boolean;
  reviewed_arg date := (p_data->>'reviewed_rate_on')::date;
  event_name text;
begin
  if p_actor is null then
    raise exception using errcode = '42501', message = 'A verified Admin actor is required.';
  end if;
  if p_action is null or p_action not in ('create','tier','currency','price','clear','review')
     or jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Invalid pricing action.';
  end if;
  if p_action = 'create' or (p_action = 'tier' and p_data ? 'label') then
    if label_arg is null or length(label_arg) not between 1 and 80 then
      raise exception using errcode = '22023', message = 'Invalid tier label.';
    end if;
  end if;
  if p_action = 'create' or (p_action = 'tier' and p_data ? 'gbp_minor') then
    if gbp_arg is null or gbp_arg <= 0 then
      raise exception using errcode = '22023', message = 'A positive GBP amount is required.';
    end if;
  end if;
  if p_action = 'create' then
    insert into public.software_price_tiers (label,gbp_minor) values (label_arg,gbp_arg) returning id into tier_id_arg;
    insert into public.software_price_history (tier_id,currency,event_type,new_amount_minor,actor_kind,actor_id)
      values (tier_id_arg,'GBP','initial',gbp_arg,'admin',p_actor);
    return tier_id_arg;
  end if;

  if p_action = 'currency' then
    if enabled_arg is null or (currency_code = 'GBP' and not enabled_arg) then
      raise exception using errcode = '22023', message = 'Invalid currency availability.';
    end if;
    select * into registry from public.software_price_currencies where code = currency_code for update;
    if not found then raise exception using errcode = '22023', message = 'Unknown currency.'; end if;
    if registry.revision is distinct from revision_arg then
      raise exception using errcode = '40001', message = 'The currency has changed.';
    end if;
    if enabled_arg <> registry.enabled then
      update public.software_price_currencies set enabled = enabled_arg where code = currency_code;
      insert into public.software_price_history (currency,event_type,actor_kind,actor_id)
        values (currency_code,case when enabled_arg then 'enable' else 'disable' end,'admin',p_actor);
    end if;
    return null;
  end if;

  -- Serialize decisions for a tier, including inserts for a currently absent price.
  select * into tier from public.software_price_tiers where id = tier_id_arg for update;
  if not found then raise exception using errcode = '40001', message = 'The tier is unavailable.'; end if;
  if p_action = 'tier' then
    if tier.revision is distinct from revision_arg then
      raise exception using errcode = '40001', message = 'The tier has changed.';
    end if;
    if not (p_data ?| array['label','gbp_minor','archived']) or (p_data ? 'archived' and archived_arg is null) then
      raise exception using errcode = '22023', message = 'Invalid tier fields.';
    end if;
    label_arg := coalesce(label_arg,tier.label);
    gbp_arg := coalesce(gbp_arg,tier.gbp_minor);
    archived_arg := coalesce(archived_arg,tier.archived);
    if (tier.label,tier.gbp_minor,tier.archived) is distinct from (label_arg,gbp_arg,archived_arg) then
      update public.software_price_tiers set label = label_arg, gbp_minor = gbp_arg, archived = archived_arg where id = tier_id_arg;
      if gbp_arg <> tier.gbp_minor then
        insert into public.software_price_history (tier_id,currency,event_type,old_amount_minor,new_amount_minor,actor_kind,actor_id)
          values (tier_id_arg,'GBP','change',tier.gbp_minor,gbp_arg,'admin',p_actor);
      end if;
      if label_arg <> tier.label then
        insert into public.software_price_history (tier_id,event_type,old_label,new_label,actor_kind,actor_id)
          values (tier_id_arg,'rename',tier.label,label_arg,'admin',p_actor);
      end if;
      if archived_arg <> tier.archived then
        insert into public.software_price_history (tier_id,event_type,actor_kind,actor_id)
          values (tier_id_arg,case when archived_arg then 'archive' else 'restore' end,'admin',p_actor);
      end if;
    end if;
    return tier_id_arg;
  end if;

  select * into registry from public.software_price_currencies where code = currency_code for share;
  if not found or currency_code = 'GBP' or not registry.enabled then
    raise exception using errcode = '22023', message = 'Choose an enabled foreign currency.';
  end if;
  if p_action = 'price' then
    if price_arg is null or price_arg <= 0 then
      raise exception using errcode = '22023', message = 'A positive currency amount is required.';
    end if;
    if registry.minor_digits is distinct from (p_data->>'expected_minor_units')::smallint then
      raise exception using errcode = '40001', message = 'The currency precision has changed.';
    end if;
  end if;
  select * into amount from public.software_price_tier_amounts where tier_id = tier_id_arg and currency = currency_code;
  if not found then
    if p_action <> 'price' or not (p_data ?& array['revision','updated_at']) or revision_arg is not null or stamp_arg is not null then
      raise exception using errcode = '40001', message = 'The currency price has changed.';
    end if;
    insert into public.software_price_tier_amounts(tier_id,currency,amount_minor,reviewed_rate_on)
      values (tier_id_arg,currency_code,price_arg,reviewed_arg);
    select case when exists (select 1 from public.software_price_history where tier_id = tier_id_arg and currency = currency_code)
      then 'readd' else 'initial' end into event_name;
  else
    if amount.revision is distinct from revision_arg or amount.updated_at is distinct from stamp_arg then
      raise exception using errcode = '40001', message = 'The currency price has changed.';
    end if;
    if p_action = 'clear' then
      delete from public.software_price_tier_amounts where tier_id = tier_id_arg and currency = currency_code;
      event_name := 'clear';
      price_arg := null;
    else
      if p_action = 'review' then
        if reviewed_arg is null then raise exception using errcode = '22023', message = 'Choose a cached rate.'; end if;
        price_arg := amount.amount_minor;
      end if;
      if not (p_data ? 'reviewed_rate_on') then reviewed_arg := amount.reviewed_rate_on; end if;
      if (price_arg,reviewed_arg) is distinct from (amount.amount_minor,amount.reviewed_rate_on) then
        update public.software_price_tier_amounts set amount_minor = price_arg, reviewed_rate_on = reviewed_arg
          where tier_id = tier_id_arg and currency = currency_code;
      end if;
      if price_arg <> amount.amount_minor then event_name := 'change'; end if;
    end if;
  end if;
  if event_name is not null then
    insert into public.software_price_history (tier_id,currency,event_type,old_amount_minor,new_amount_minor,actor_kind,actor_id)
      values (tier_id_arg,currency_code,event_name,amount.amount_minor,price_arg,'admin',p_actor);
  end if;
  return tier_id_arg;
end
$$;

create function public.software_price_write(p_actor uuid, p_action text, p_data jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select software_pricing_private.write_price(p_actor,p_action,p_data)
$$;

alter table public.software_price_currencies enable row level security;
alter table public.software_price_history enable row level security;
revoke all on public.software_price_currencies, public.software_price_history,
  public.software_price_tiers, public.software_price_tier_amounts from public, anon, authenticated, service_role;
revoke update(label,gbp_minor,archived) on public.software_price_tiers from service_role;
revoke update(amount_minor,reviewed_rate_on) on public.software_price_tier_amounts from service_role;
revoke all on sequence public.software_price_history_sequence_seq from public, anon, authenticated, service_role;
revoke all on all functions in schema software_pricing_private from public, anon, authenticated, service_role;
revoke all on function public.software_price_write(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant select on public.software_price_currencies, public.software_price_history,
  public.software_price_tiers, public.software_price_tier_amounts to service_role;
grant usage on schema software_pricing_private to service_role;
grant execute on function software_pricing_private.write_price(uuid,text,jsonb),
  public.software_price_write(uuid,text,jsonb) to service_role;
-- 013's service-only SELECT/INSERT on FX observations remains available for the feed.
notify pgrst, 'reload schema';
commit;
