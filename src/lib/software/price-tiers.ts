import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MediaError } from "../media/types";
import type { Database } from "../supabase/database.types";
import type { FxObservation } from "./price-tier-domain";
import { disabledPriceCurrency, priceConflict, priceWriteInput, registeredCurrency, reviewDate } from "./price-tier-input";
import { createFxRefresher } from "./price-tier-fx";
import type { FxRow, PriceCurrencyDefinition, PriceHistoryEvent, PriceTier, PriceTierSnapshot, ProductTierOptions } from "./price-tier-types";
import { uuid } from "./validation";

type Client = SupabaseClient<Database>;
type Input = Record<string, unknown>;

function databaseError(error: { code: string; message?: string }): never {
  if (["42P01", "42883", "PGRST200", "PGRST202", "PGRST204", "PGRST205"].includes(error.code)) {
    throw new MediaError("Price tier storage is unavailable. Check the currency and price history migration and the Data API schema cache.", 503, "schema_required");
  }
  if (error.code === "23503") {
    throw new MediaError("The tier or selected rate is unavailable. Refresh and select a cached observation.", 409, "conflict");
  }
  if (error.code === "40001") priceConflict();
  if (error.code === "22023" && error.message === "Choose an enabled foreign currency.") disabledPriceCurrency();
  if (error.code === "23505") throw new MediaError("An active tier already uses that label.", 422, "duplicate_label");
  if (["22023", "23514"].includes(error.code)) throw new MediaError("Check your price and currency availability, then try again.");
  throw new MediaError("Price tier storage is unavailable. Please retry.", 503);
}

async function currencyRegistry(db: Client): Promise<PriceCurrencyDefinition[]> {
  const { data, error } = await db.from("software_price_currencies")
    .select("code,display_name,minor_units:minor_digits,display_position,enabled,revision")
    .order("display_position").order("code");
  if (error) databaseError(error);
  return data;
}

function quoteCurrencies(currencies: PriceCurrencyDefinition[]) {
  return currencies.filter(row => row.enabled && row.code !== "GBP").map(row => row.code);
}

async function latestRates(db: Client, quotes: string[]): Promise<FxRow[]> {
  // Each indexed read stays bounded when one currency has a long gap in publication.
  const rows = await Promise.all(quotes.map(async (currency) => {
    const { data, error } = await db.from("software_price_fx_rates")
      .select("*").eq("currency", currency).order("observed_on", { ascending: false }).limit(1).maybeSingle();
    if (error) databaseError(error);
    return data;
  }));
  return rows.filter((row) => row !== null);
}

async function listTiers(db: Client, activeOnly = false): Promise<PriceTier[]> {
  const tiers: PriceTier[] = [];
  let lastId: string | undefined;
  for (;;) {
    let query = db.from("software_price_tiers").select(
      "id,label,gbp_minor,archived,revision,amounts:software_price_tier_amounts(currency,amount_minor,revision,updated_at,reviewed_rate_on,reviewed:software_price_fx_rates(units_per_gbp))",
    ).order("id").limit(200);
    if (activeOnly) query = query.eq("archived", false);
    if (lastId) query = query.gt("id", lastId);
    const { data, error } = await query;
    if (error) databaseError(error);
    if (!data.length) break;
    for (const tier of data) {
      tiers.push({
        ...tier,
        amounts: tier.amounts.map(({ reviewed, ...amount }) => ({
          ...amount, reviewed_units_per_gbp: reviewed?.units_per_gbp ?? null,
        })),
      });
    }
    lastId = data[data.length - 1].id;
    if (data.length < 200) break;
  }
  return tiers.sort((a, b) => a.gbp_minor - b.gbp_minor || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

export async function productTierOptions(db: Client): Promise<ProductTierOptions> {
  const [tiers, currencies] = await Promise.all([listTiers(db, true), currencyRegistry(db)]);
  return {
    tiers: tiers.map(({ id, label, gbp_minor, amounts }) => ({
      id, label, gbp_minor, amounts: amounts.map(({ currency, amount_minor }) => ({ currency, amount_minor })),
    })),
    currencies: currencies.filter(row => row.enabled),
  };
}

export async function priceTierSnapshot(db: Client): Promise<PriceTierSnapshot> {
  const [tiers, currencies] = await Promise.all([listTiers(db), currencyRegistry(db)]);
  return { tiers, currencies, rates: await latestRates(db, quoteCurrencies(currencies)) };
}

export async function priceTierRateHistory(db: Client, currency: unknown, before: string | null) {
  const { code } = registeredCurrency(await currencyRegistry(db), currency);
  if (code === "GBP") throw new MediaError("Choose a foreign currency.");
  const pageSize = 30;
  let query = db.from("software_price_fx_rates").select("currency,observed_on,units_per_gbp")
    .eq("currency", code).order("observed_on", { ascending: false }).limit(pageSize + 1);
  if (before !== null) query = query.lt("observed_on", reviewDate(before));
  const { data, error } = await query;
  if (error) databaseError(error);
  const observations = data.slice(0, pageSize);
  return { observations, nextBefore: data.length > pageSize ? observations[pageSize - 1].observed_on : null };
}

const refreshFx = createFxRefresher();
export async function refreshPriceTierRates(db: Client, force: boolean) {
  const quotes = quoteCurrencies(await currencyRegistry(db));
  return refreshFx({
    latest: () => latestRates(db, quotes),
    async insertObservations(rows: FxObservation[]) {
      const { error } = await db.from("software_price_fx_rates")
        .upsert(rows, { onConflict: "currency,observed_on", ignoreDuplicates: true });
      if (error) databaseError(error);
    },
  }, force, quotes);
}

export async function priceTierHistory(db: Client, id: string, currency: string | null, before: string | null) {
  const pageSize = 30;
  const tierId = uuid(id, "tier ID");
  let query = db.from("software_price_history")
    .select("id,sequence::text,tier_id,currency,event_type,old_amount_minor,new_amount_minor,old_label,new_label,actor_id,actor_kind,occurred_at")
    .or("tier_id.eq." + tierId + ",tier_id.is.null")
    .order("sequence", { ascending: false }).limit(pageSize + 1);
  if (currency !== null) {
    const selected = registeredCurrency(await currencyRegistry(db), currency);
    query = query.eq("currency", selected.code);
  }
  if (before !== null) {
    if (!/^[1-9]\d{0,18}$/.test(before) || (before.length === 19 && before > "9223372036854775807")) {
      throw new MediaError("Choose a valid history cursor.");
    }
    query = query.lt("sequence", before);
  }
  const { data, error } = await query;
  if (error) databaseError(error);
  const events: PriceHistoryEvent[] = data.slice(0, pageSize);
  return { events, nextBefore: data.length > pageSize ? events[pageSize - 1].sequence : null };
}

export async function mutatePriceTier(db: Client, input: Input, actor: string) {
  const { action, data: changes } = priceWriteInput(input, await currencyRegistry(db));
  const { data: id, error } = await db.rpc("software_price_write", { p_action: action, p_data: changes, p_actor: actor });
  if (error) databaseError(error);
  return { ok: true, id };
}
