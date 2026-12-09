import type { FxObservation } from "./price-tier-domain";

export type PriceCurrencyDefinition = {
  code: string;
  display_name: string;
  minor_units: number;
  display_position: number;
  enabled: boolean;
  revision: number;
};

export type CurrencyRow = Omit<PriceCurrencyDefinition, "minor_units"> & { minor_digits: number; updated_at: string };

export type PriceHistoryEvent = {
  id: string;
  sequence: string;
  tier_id: string | null;
  currency: string | null;
  event_type: "opening" | "initial" | "change" | "clear" | "readd" | "rename" | "archive" | "restore" | "enable" | "disable";
  old_amount_minor: number | null;
  new_amount_minor: number | null;
  old_label: string | null;
  new_label: string | null;
  actor_id: string | null;
  actor_kind: "migration" | "admin";
  occurred_at: string;
};
export type PriceHistoryRow = Omit<PriceHistoryEvent, "sequence"> & { sequence: number };

export type TierRow = {
  id: string;
  label: string;
  gbp_minor: number;
  archived: boolean;
  revision: number;
  updated_at: string;
};

export type AmountRow = {
  tier_id: string;
  currency: string;
  amount_minor: number;
  reviewed_rate_on: string | null;
  revision: number;
  updated_at: string;
};

export type TierAmount = Omit<AmountRow, "tier_id"> & { reviewed_units_per_gbp: number | null };
export type PriceTier = Omit<TierRow, "updated_at"> & { amounts: TierAmount[] };
export type ProductTierOption = Pick<TierRow, "id" | "label" | "gbp_minor"> & {
  amounts: Pick<AmountRow, "currency" | "amount_minor">[];
};
export type ProductTierOptions = { tiers: ProductTierOption[]; currencies: PriceCurrencyDefinition[] };
export type PriceTierSnapshot = { tiers: PriceTier[]; rates: FxObservation[]; currencies: PriceCurrencyDefinition[] };
export type FxRow = FxObservation & { fetched_at: string };
