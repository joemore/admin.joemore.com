import { MediaError } from "../media/types";
import { parsePriceMinor, validDate } from "./price-tier-domain";
import type { PriceCurrencyDefinition } from "./price-tier-types";
import { uuid } from "./validation";

export function priceConflict(): never {
  throw new MediaError("This record changed in another session. Refresh to compare your edit with the saved value.", 409, "conflict");
}

export function disabledPriceCurrency(): never {
  throw new MediaError("This currency is disabled for Admin pricing. Refresh to see its current availability.", 409, "conflict");
}

export function registeredCurrency(currencies: PriceCurrencyDefinition[], code: unknown) {
  const currency = currencies.find(row => row.code === code);
  if (!currency) throw new MediaError("Choose a registered currency.");
  return currency;
}

function price(value: unknown, currency: PriceCurrencyDefinition) {
  const minor = parsePriceMinor(value, currency.minor_units);
  if (minor === null) {
    const max = (2_147_483_647 / 10 ** currency.minor_units).toLocaleString("en-GB", { maximumFractionDigits: currency.minor_units });
    const precision = currency.minor_units === 0 ? "in whole units" : "with at most " + currency.minor_units + " decimal places";
    throw new MediaError(`Enter a positive ${currency.code} price up to ${max} ${precision}.`);
  }
  return minor;
}

function label(value: unknown) {
  if (typeof value !== "string" || !value.trim() || Array.from(value.trim()).length > 80) {
    throw new MediaError("Enter a tier label of 1 to 80 characters.");
  }
  return value.trim();
}

function revision(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) priceConflict();
  return value;
}

export function reviewDate(value: unknown) {
  if (!validDate(value)) throw new MediaError("Choose a valid cached observation date.");
  return value;
}

/** Build the RPC payload from allowed fields. Identity is supplied by the authenticated route. */
export function priceWriteInput(input: Record<string, unknown>, currencies: PriceCurrencyDefinition[]) {
  const action = input.action;
  if (action === "create") {
    return { action, data: { label: label(input.label), gbp_minor: price(input.gbp, registeredCurrency(currencies, "GBP")) } };
  }
  if (action === "currency") {
    const currency = registeredCurrency(currencies, input.currency);
    if (typeof input.enabled !== "boolean" || (currency.code === "GBP" && !input.enabled)) {
      throw new MediaError("GBP must stay enabled. Choose a valid currency availability setting.");
    }
    return { action, data: { currency: currency.code, enabled: input.enabled, revision: revision(input.revision) } };
  }
  const id = uuid(input.id, "tier ID");
  const data: Record<string, unknown> = { id };
  if (action === "tier") {
    if (Object.hasOwn(input, "label")) data.label = label(input.label);
    if (Object.hasOwn(input, "gbp")) data.gbp_minor = price(input.gbp, registeredCurrency(currencies, "GBP"));
    if (Object.hasOwn(input, "archived")) {
      if (typeof input.archived !== "boolean") throw new MediaError("Choose a valid archive state.");
      data.archived = input.archived;
    }
    if (Object.keys(data).length === 1) throw new MediaError("Choose a tier field to save.");
    data.revision = revision(input.revision);
    return { action, data };
  }
  if (action !== "price" && action !== "review" && action !== "clear") throw new MediaError("Choose a valid price tier action.");
  const currency = registeredCurrency(currencies, input.currency);
  if (!currency.enabled) disabledPriceCurrency();
  if (currency.code === "GBP") throw new MediaError("Choose a foreign currency.");
  data.currency = currency.code;
  if (action === "price" && input.revision === null && input.updated_at === null) {
    data.revision = null;
    data.updated_at = null;
  } else {
    data.revision = revision(input.revision);
    // Amounts restart at revision one after a clear. Check both revision and timestamp.
    const stamp = input.updated_at;
    if (typeof stamp !== "string" || !/^\d{4}-\d\d-\d\dT/.test(stamp) || !Number.isFinite(Date.parse(stamp))) priceConflict();
    data.updated_at = stamp;
  }
  if (action === "price") {
    data.expected_minor_units = currency.minor_units;
    data.amount_minor = price(input.amount, currency);
    if (Object.hasOwn(input, "reviewed_rate_on")) {
      data.reviewed_rate_on = input.reviewed_rate_on === null ? null : reviewDate(input.reviewed_rate_on);
    }
  }
  if (action === "review") data.reviewed_rate_on = reviewDate(input.reviewed_rate_on);
  return { action, data };
}
