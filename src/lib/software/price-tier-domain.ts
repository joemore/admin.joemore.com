export type PriceCurrency = string;
export type ForeignCurrency = PriceCurrency;

/** Parse decimal text into PostgreSQL int4 minor units without floating-point multiplication. */
export function parsePriceMinor(input: unknown, minorUnits = 2): number | null {
  if (typeof input !== "string" || !Number.isInteger(minorUnits) || minorUnits < 0 || minorUnits > 9) return null;
  const text = input.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || (!minorUnits && text.includes("."))) return null;
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > minorUnits) return null;
  const minor = Number(whole + fraction.padEnd(minorUnits, "0"));
  return minor > 0 && minor <= 2_147_483_647 ? minor : null;
}

export type FxObservation = {
  currency: PriceCurrency;
  observed_on: string;
  units_per_gbp: number;
};

export function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000")) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function parseFxFeed(input: unknown, quotes: readonly string[], now = new Date()): FxObservation[] {
  if (!Array.isArray(input)) throw new Error("The exchange-rate feed returned an invalid response.");
  const today = now.toISOString().slice(0, 10);
  const observations = new Map<string, FxObservation>();
  for (const row of input) {
    if (!row || typeof row !== "object") continue;
    const { base, quote, date, rate } = row;
    if (base !== "GBP" || quote === "GBP" || !quotes.includes(quote) || !validDate(date) || date > today ||
        typeof rate !== "number" || !Number.isFinite(rate) || rate < 1e-10 || rate >= 1e10) continue;
    const key = `${quote}/${date}`;
    if (!observations.has(key)) {
      observations.set(key, { currency: quote, observed_on: date, units_per_gbp: rate });
    }
  }
  if (!observations.size) throw new Error("The exchange-rate feed returned no valid GBP observations.");
  return [...observations.values()];
}

export function rateStatus(date: string | null | undefined, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  if (!validDate(date) || date > today) return "missing";
  const daysOld = (Date.parse(today) - Date.parse(date)) / 86_400_000;
  if (new Date(date).getUTCDay() === 5 && daysOld >= 1 && daysOld <= 3) return "weekend";
  // Yesterday's observation remains current until today's reference rate is available.
  return daysOld <= 1 ? "current" : "stale";
}

export function gbpEquivalent(amountMinor: number, unitsPerGbp: number, minorUnits = 2) {
  return amountMinor / 10 ** minorUnits / unitsPerGbp;
}

export function movementPercent(baselineRate: number, latestRate: number) {
  return ((baselineRate - latestRate) / latestRate) * 100;
}

export function movementLevel(percentage: number) {
  // Tolerate binary round-off exactly at the inclusive thresholds.
  const magnitude = Math.abs(percentage) + 1e-12;
  if (magnitude >= 10) return "priority";
  if (magnitude >= 5) return "review";
  return "none";
}

export function positioningPercent(amountMinor: number, latestRate: number, gbpMinor: number, minorUnits = 2) {
  return (gbpEquivalent(amountMinor, latestRate, minorUnits) / (gbpMinor / 100) - 1) * 100;
}

function readAssumption(input: string) {
  const text = input.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function marginEstimate(grossGbp: number, feePercent: string, fixedFeeGbp: string, variableCost: string) {
  const percentage = readAssumption(feePercent);
  const fixed = readAssumption(fixedFeeGbp);
  const variableCostGbp = readAssumption(variableCost);
  if (!Number.isFinite(grossGbp) || grossGbp <= 0 || percentage === null ||
      fixed === null || variableCostGbp === null) return null;
  const paymentFeesGbp = grossGbp * (percentage / 100) + fixed;
  const contributionGbp = grossGbp - paymentFeesGbp - variableCostGbp;
  const marginPercent = contributionGbp / grossGbp * 100;
  if (!Number.isFinite(marginPercent)) return null;
  return { grossGbp, paymentFeesGbp, variableCostGbp, contributionGbp, marginPercent };
}
