import { useState } from "react";
import { Calculator, ChartNoAxesColumn, ChevronDown, RefreshCw } from "lucide-react";
import {
  gbpEquivalent, marginEstimate, movementLevel, movementPercent, rateStatus,
  type FxObservation, type PriceCurrency,
} from "@/lib/software/price-tier-domain";
import type { PriceCurrencyDefinition, PriceTier, TierAmount } from "@/lib/software/price-tier-types";

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export function money(units: number, currency?: PriceCurrencyDefinition) {
  return units.toLocaleString("en-GB", {
    style: "currency", currency: currency?.code ?? "GBP", currencyDisplay: "narrowSymbol",
    minimumFractionDigits: currency?.minor_units ?? 2, maximumFractionDigits: currency?.minor_units ?? 2,
  });
}

export function currencySymbol(currency: PriceCurrencyDefinition) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.code, currencyDisplay: "narrowSymbol" })
    .formatToParts(0).find(part => part.type === "currency")?.value ?? "";
}

export function observedDate(date: string) {
  return dateFormat.format(new Date(date + "T00:00:00Z"));
}

export function reviewFlag(amount: TierAmount | undefined, latest: FxObservation | undefined) {
  if (!amount?.reviewed_units_per_gbp || !latest) return null;
  const change = movementPercent(amount.reviewed_units_per_gbp, latest.units_per_gbp);
  const level = movementLevel(change);
  return level === "none" ? null : { level, label: level === "priority" ? "Priority review" : "Review" };
}

const statusText = { current: "Current", weekend: "Weekend carry-forward", stale: "Stale", missing: "Missing" };

export function RateDetails({ currencies, rates, busy, warning, refresh }: {
  currencies: PriceCurrencyDefinition[]; rates: FxObservation[]; busy: boolean; warning: string; refresh: () => void;
}) {
  return <details className="panel tier-disclosure">
    <summary><ChartNoAxesColumn size={17} /><span>Reference rates</span><ChevronDown size={15} /></summary>
    <div className="tier-disclosure-body">
      <div className="tier-rate-header">
        <p>ECB via Frankfurter · Units of each currency per £1</p>
        <button type="button" className="media-button" disabled={busy} onClick={refresh}>
          <RefreshCw size={13} className={busy ? "spin" : ""} />{busy ? "Refreshing…" : "Refresh rates"}
        </button>
      </div>
      {warning && <p className="tier-warning" role="status">{warning}</p>}
      <ul className="tier-rates">
        {currencies.filter(item => item.code !== "GBP").map(({ code: currency }) => {
          const rate = rates.find(item => item.currency === currency);
          const status = rateStatus(rate?.observed_on);
          return <li key={currency}>
            <strong>{currency}</strong>
            <span>{rate ? rate.units_per_gbp.toLocaleString("en-GB", { maximumFractionDigits: 8 }) : "—"}</span>
            <span>{rate ? <time dateTime={rate.observed_on}>{observedDate(rate.observed_on)}</time> : "No observation"}</span>
            <span className={status === "stale" || status === "missing" ? "tier-warning" : ""}>{statusText[status]}</span>
          </li>;
        })}
      </ul>
    </div>
  </details>;
}

export type Selection = { id: string; currency: PriceCurrency };

export function MarginDetails({ tiers, currencies, rates, selection, onSelect }: {
  tiers: PriceTier[]; currencies: PriceCurrencyDefinition[]; rates: FxObservation[]; selection: Selection; onSelect: (selection: Selection) => void;
}) {
  const [fee, setFee] = useState("");
  const [fixed, setFixed] = useState("");
  const [cost, setCost] = useState("");
  const tier = tiers.find(item => item.id === selection.id) ?? tiers[0];
  const definition = currencies.find(item => item.code === selection.currency) ?? currencies.find(item => item.code === "GBP");
  const currency = definition?.code ?? "GBP";
  const amount = currency === "GBP" ? tier?.gbp_minor : tier?.amounts.find(item => item.currency === currency)?.amount_minor;
  const rate = currency === "GBP" ? 1 : rates.find(item => item.currency === currency)?.units_per_gbp;
  const gross = amount && rate ? gbpEquivalent(amount, rate, definition?.minor_units) : null;
  const estimate = gross === null ? null : marginEstimate(gross, fee, fixed, cost);
  const message = !tier ? "Create a tier to model one licence." : !amount ? "Set a price in this currency to model one licence."
    : !rate ? "A reference rate is needed for this currency."
    : [fee, fixed, cost].some(value => !value.trim()) ? "Enter all three assumptions. Use 0 where a fee or cost does not apply."
    : "Enter valid, non-negative numbers for all three assumptions.";
  return <details className="panel tier-disclosure">
    <summary><Calculator size={17} /><span>Margin estimate</span><ChevronDown size={15} /></summary>
    <div className="tier-disclosure-body">
      <p>One licence, before tax and overheads.</p>
      <div className="software-fields tier-model-fields">
        <label>Tier<select value={tier?.id ?? ""} disabled={!tier} onChange={event => onSelect({ id: event.target.value, currency })}>
          {tiers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <label>Currency<select value={currency} onChange={event => onSelect({ id: tier?.id ?? "", currency: event.target.value as PriceCurrency })}>
          {currencies.map(item => <option key={item.code} value={item.code}>{item.code} · {item.display_name}</option>)}
        </select></label>
      </div>
      <div className="software-fields tier-assumptions">
        <label>Processing fee (%)<input inputMode="decimal" autoComplete="off" value={fee} onChange={event => setFee(event.target.value)} /></label>
        <label>Fixed fee per transaction (GBP)<input inputMode="decimal" autoComplete="off" value={fixed} onChange={event => setFixed(event.target.value)} /></label>
        <label>Variable cost per licence (GBP)<input inputMode="decimal" autoComplete="off" value={cost} onChange={event => setCost(event.target.value)} /></label>
      </div>
      {estimate ? <dl className="tier-margin-results" aria-live="polite">
        <div><dt>Gross GBP equivalent</dt><dd>{money(estimate.grossGbp)}</dd></div>
        <div><dt>Estimated payment fees</dt><dd>{money(estimate.paymentFeesGbp)}</dd></div>
        <div><dt>Estimated variable cost</dt><dd>{money(estimate.variableCostGbp)}</dd></div>
        <div><dt>Contribution</dt><dd>{money(estimate.contributionGbp)}</dd></div>
        <div><dt>Contribution margin</dt><dd>{estimate.marginPercent.toLocaleString("en-GB", { maximumFractionDigits: 2 })}%</dd></div>
      </dl> : <p role="status" className="tier-model-help">{message}</p>}
    </div>
  </details>;
}
