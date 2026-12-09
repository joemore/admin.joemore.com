-- JoeMore Admin. Run once as postgres in an isolated LOCAL Supabase database.
-- Requires the standard Supabase anon, authenticated and service_role roles.
-- Re-running fails transactionally so an edited price can never be re-seeded.
begin;

create table public.software_price_tiers (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(btrim(label)) between 1 and 80),
  gbp_minor integer not null check (gbp_minor > 0),
  archived boolean not null default false,
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);
create unique index software_price_tiers_active_label
  on public.software_price_tiers (lower(btrim(label))) where not archived;

-- Each observation is units of quote currency per GBP 1. Fixed to one feed
-- and provider so movement comparisons use consistent observations.
create table public.software_price_fx_rates (
  currency text not null check (currency in ('USD','AUD','CAD','BRL')),
  observed_on date not null,
  units_per_gbp numeric(20,10) not null check (units_per_gbp > 0 and units_per_gbp < 'Infinity'::numeric),
  fetched_at timestamptz not null default now(),
  primary key (currency, observed_on)
);
comment on table public.software_price_fx_rates is
  'GBP reference rates from Frankfurter v2, ECB provider. Insert immutable observations.';

-- Missing row means no approved price for that currency. GBP is mandatory above.
create table public.software_price_tier_amounts (
  tier_id uuid not null references public.software_price_tiers(id) on delete restrict,
  currency text not null check (currency in ('USD','AUD','CAD','BRL')),
  amount_minor integer not null check (amount_minor > 0),
  reviewed_rate_on date,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (tier_id, currency),
  foreign key (currency, reviewed_rate_on)
    references public.software_price_fx_rates(currency, observed_on)
);

create function public.software_price_bump_revision() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := statement_timestamp();
  return new;
end
$$;
revoke all on function public.software_price_bump_revision() from public, anon, authenticated, service_role;
create trigger software_price_tiers_updated before update on public.software_price_tiers
  for each row execute function public.software_price_bump_revision();
create trigger software_price_tier_amounts_updated before update on public.software_price_tier_amounts
  for each row execute function public.software_price_bump_revision();

alter table public.software_price_tiers enable row level security;
alter table public.software_price_tier_amounts enable row level security;
alter table public.software_price_fx_rates enable row level security;
revoke all on public.software_price_tiers, public.software_price_tier_amounts, public.software_price_fx_rates
  from public, anon, authenticated, service_role;
-- The server authorizes Admin membership and origin before using this role.
grant select, insert on public.software_price_tiers, public.software_price_tier_amounts,
  public.software_price_fx_rates to service_role;
grant update (label, gbp_minor, archived) on public.software_price_tiers to service_role;
grant update (amount_minor, reviewed_rate_on) on public.software_price_tier_amounts to service_role;
grant delete on public.software_price_tier_amounts to service_role;

insert into public.software_price_tiers (label, gbp_minor) values
  ('Tier 1',99), ('Tier 2',199), ('Tier 3',299), ('Tier 4',399), ('Tier 5',499),
  ('Tier 6',999), ('Tier 7',1499), ('Tier 8',1999), ('Tier 9',2499), ('Tier 10',2999);

comment on column public.software_price_tier_amounts.reviewed_rate_on is
  'Operator-approved FX comparison date. Refreshing FX never moves this baseline.';
notify pgrst, 'reload schema';
commit;
