import { useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, RotateCcw, X } from "lucide-react";
import { mediaRequest, MediaRequestError } from "@/components/media/client";
import {
  gbpEquivalent, movementPercent, parsePriceMinor, positioningPercent, rateStatus,
  type ForeignCurrency, type FxObservation,
} from "@/lib/software/price-tier-domain";
import type { PriceCurrencyDefinition, PriceTier, PriceTierSnapshot } from "@/lib/software/price-tier-types";
import { TierHistory } from "./price-tier-history";
import { errorText, save } from "./shared";
import { money, observedDate, reviewFlag } from "./price-tier-insights";

export const priceTierApi = "/api/software/price-tiers";

function percentage(value: number) {
  return Math.abs(value) < 0.05 ? "less than 0.1%" : Math.abs(value).toFixed(1) + "%";
}

function editablePrice(minor: number | undefined, precision: number) {
  return minor === undefined ? "" : (minor / 10 ** precision).toFixed(precision);
}

function ObservationReview({ currency, latest, reviewedOn, disabled, onReview }: {
  currency: ForeignCurrency; latest: FxObservation; reviewedOn: string | null; disabled: boolean;
  onReview: (date: string) => void;
}) {
  const [history, setHistory] = useState<FxObservation[]>([latest]);
  const [date, setDate] = useState(latest.observed_on);
  const [cursor, setCursor] = useState<string | null>(latest.observed_on);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadEarlier() {
    if (!cursor || loading) return;
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ observations: "1", currency, before: cursor });
      const page = await mediaRequest<{ observations: FxObservation[]; nextBefore: string | null }>(priceTierApi + "?" + query);
      setHistory(current => [...current, ...page.observations]);
      setCursor(page.nextBefore);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }

  return <div className="tier-review-controls">
    <label>Cached observation<select value={date} disabled={disabled || loading} onChange={event => {
      if (event.target.value === "earlier") void loadEarlier();
      else setDate(event.target.value);
    }}>
      {history.map(rate => <option key={rate.observed_on} value={rate.observed_on}>{observedDate(rate.observed_on)} · {rate.units_per_gbp} {currency}/GBP</option>)}
      {cursor && <option value="earlier">Load earlier dates…</option>}
    </select></label>
    {loading && <p role="status">Loading cached observations…</p>}
    {!cursor && history.length === 1 && <p>No earlier observations.</p>}
    {error && <p role="alert" className="field-error">{error}</p>}
    <button type="button" className="media-button" disabled={disabled || loading || date === reviewedOn}
      onClick={() => onReview(date)}>Mark reviewed against {observedDate(date)}</button>
  </div>;
}

export function TierEditor({ initial, definition, currencies, rates, reload, onClose, onSaved }: {
  initial: PriceTier | null; definition: PriceCurrencyDefinition; currencies: PriceCurrencyDefinition[]; rates: FxObservation[];
  reload: () => Promise<PriceTierSnapshot>; onClose: () => void; onSaved: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tier, setTier] = useState(initial);
  const [tab, setTab] = useState<"edit" | "history">("edit");
  const currency = definition.code;
  const precision = definition.minor_units;
  const foreign = currency !== "GBP";
  const saved = tier?.amounts.find(item => item.currency === currency);
  const savedPrice = editablePrice(foreign ? saved?.amount_minor : tier?.gbp_minor, precision);
  const [price, setPrice] = useState(savedPrice);
  const [label, setLabel] = useState(tier?.label ?? "");
  const [reviewNew, setReviewNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const latest = rates.find(item => item.currency === currency);
  const minor = parsePriceMinor(price, precision);
  const position = tier && minor && latest ? positioningPercent(minor, latest.units_per_gbp, tier.gbp_minor, precision) : null;
  const movement = saved?.reviewed_units_per_gbp && latest ? movementPercent(saved.reviewed_units_per_gbp, latest.units_per_gbp) : null;
  const flag = reviewFlag(saved, latest);
  const dirty = price !== savedPrice || label !== (tier?.label ?? "");
  const limit = (2_147_483_647 / 10 ** precision).toLocaleString("en-GB", { maximumFractionDigits: precision });
  const priceError = minor !== null ? "" : precision === 0 ? "Enter a positive whole amount up to " + limit + "." :
    "Enter a positive amount up to " + limit + " with at most " + precision + " decimal places.";
  const invalidLabel = !foreign && (!label.trim() || Array.from(label.trim()).length > 80);
  const locked = busy || conflict || !definition.enabled;
  const archived = tier?.archived ?? false;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function commit(body: object, message: string) {
    setBusy(true);
    setError("");
    try {
      await save(priceTierApi, body);
      onSaved(message);
    } catch (reason) {
      setError(errorText(reason));
      if (tier && reason instanceof MediaRequestError && reason.status === 409) setConflict(true);
    } finally {
      setBusy(false);
    }
  }

  async function refreshConflict() {
    if (!tier) return;
    setBusy(true);
    try {
      const next = (await reload()).tiers.find(item => item.id === tier.id);
      if (!next) throw new Error("This tier is no longer available.");
      const nextPrice = foreign ? next.amounts.find(item => item.currency === currency)?.amount_minor : next.gbp_minor;
      if (price === savedPrice) setPrice(editablePrice(nextPrice, precision));
      if (label === tier.label) setLabel(next.label);
      setTier(next);
      setConflict(false);
      setRefreshed(true);
      setError("");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (locked || priceError || invalidLabel) return;
    if (!tier) {
      void commit({ action: "create", label: label.trim(), gbp: price }, "Tier created.");
    } else if (foreign) {
      void commit({
        action: "price", id: tier.id, currency, revision: saved?.revision ?? null, updated_at: saved?.updated_at ?? null,
        amount: price, ...(!saved && reviewNew && latest ? { reviewed_rate_on: latest.observed_on } : {}),
      }, currency + " price saved.");
    } else {
      void commit({ action: "tier", id: tier.id, revision: tier.revision, label: label.trim(), gbp: price }, "Tier saved.");
    }
  }

  const rateVersion = saved && tier ? { id: tier.id, currency, revision: saved.revision, updated_at: saved.updated_at } : null;
  return <dialog ref={dialog} className="media-dialog tier-dialog" aria-labelledby="tier-editor-title"
    onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
    <header>
      <div>{archived && <p>Archived tier</p>}
        <h2 id="tier-editor-title">{!tier ? "New tier" : foreign ? tier.label + " · " + currency : "Edit " + tier.label}</h2></div>
      <button type="button" className="media-button tier-close" aria-label="Close editor" disabled={busy} onClick={() => dialog.current?.close()}><X size={16} /></button>
    </header>
    {tier && <div className="tier-tabs" role="tablist" aria-label="Tier details">
      {(["edit", "history"] as const).map(name => <button type="button" role="tab" key={name} id={"tier-tab-" + name}
        aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} aria-controls={"tier-panel-" + name} disabled={busy}
        onClick={() => setTab(name)} onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? "edit" : event.key === "End" ? "history" : tab === "edit" ? "history" : "edit";
          setTab(next);
          dialog.current?.querySelector<HTMLButtonElement>("#tier-tab-" + next)?.focus();
        }}>{name === "edit" ? "Edit" : "History"}</button>)}
    </div>}
    {tier && <section role="tabpanel" id="tier-panel-history" aria-labelledby="tier-tab-history" hidden={tab !== "history"}>
      {tab === "history" && <TierHistory id={tier.id} currencies={currencies} />}
    </section>}
    <div role={tier ? "tabpanel" : undefined} id="tier-panel-edit" aria-labelledby={tier ? "tier-tab-edit" : undefined} hidden={tab !== "edit"}>
    <form noValidate onSubmit={submit}>
      {!definition.enabled && <div className="tier-disabled-currency">
        <p role="status">{currency} is disabled for Admin pricing. Your draft is still here. Refresh after {currency} is enabled in Matrix currencies.</p>
        <button type="button" className="media-button" disabled={busy} onClick={() => void refreshConflict()}>Refresh availability</button>
      </div>}
      <fieldset disabled={busy}>
        <div className="software-fields tier-editor-fields">
          {!foreign && <label>Tier label<input autoFocus={!tier} value={label} onChange={event => setLabel(event.target.value)}
            aria-invalid={attempted && invalidLabel} /></label>}
          <label>{foreign ? "Fixed price (" + currency + ")" : "Reference price (GBP)"}
            <input autoFocus={!!tier} inputMode={precision ? "decimal" : "numeric"} autoComplete="off" placeholder={(0).toFixed(precision)} value={price}
              onChange={event => setPrice(event.target.value)} aria-invalid={attempted && !!priceError} aria-describedby={attempted && priceError ? "tier-price-error" : undefined} />
          </label>
          {foreign && <div className="tier-equivalent"><span>Current GBP equivalent</span>
            <strong>{minor && latest ? money(gbpEquivalent(minor, latest.units_per_gbp, precision)) : "—"}</strong>
            <small>{latest ? observedDate(latest.observed_on) + (rateStatus(latest.observed_on) === "stale" ? " · Stale rate" : "") : "Reference rate missing"}</small>
          </div>}
        </div>
        {attempted && invalidLabel && <p className="field-error">Enter a tier label of 1–80 characters.</p>}
        {attempted && priceError && <p className="field-error" id="tier-price-error">{priceError}</p>}
        {foreign && tier && <div className="tier-position">
          <strong>Price positioning</strong>
          <p>{position === null ? "Comparison needs a valid fixed price and reference rate." : position === 0 ? "Matches the tier’s GBP price." :
            percentage(position) + " " + (position < 0 ? "below" : "above") + " the tier’s " + money(tier.gbp_minor / 100) + " reference price."}</p>
        </div>}
        {foreign && !saved && latest && <label className="software-check tier-checkbox">
          <input type="checkbox" checked={reviewNew} onChange={event => setReviewNew(event.target.checked)} />
          Mark reviewed against {observedDate(latest.observed_on)} on save
        </label>}
        {foreign && saved && <details className="tier-review-detail" open>
          <summary>FX review {flag && <span className={'tier-flag ' + flag.level}>{flag.label}</span>}</summary>
          <p>{saved.reviewed_rate_on ? "Last reviewed against " + observedDate(saved.reviewed_rate_on) + "." : "No review baseline set."}</p>
          {movement !== null && <strong>{movement === 0 ? "GBP value is unchanged since review." :
            "Worth " + percentage(movement) + " " + (movement < 0 ? "less" : "more") + " in GBP since review."}</strong>}
          {latest && rateVersion && <ObservationReview currency={latest.currency} latest={latest}
            reviewedOn={saved.reviewed_rate_on} disabled={locked || dirty}
            onReview={date => void commit({ action: "review", ...rateVersion, reviewed_rate_on: date }, currency + " price marked reviewed.")} />}
        </details>}
      </fieldset>
      {error && <div role="alert" className="media-error"><span>{error}</span>
        {conflict && <button type="button" className="media-button" disabled={busy} onClick={() => void refreshConflict()}>Refresh saved values</button>}
      </div>}
      {refreshed && tier && <p className="tier-reloaded" role="status">Current saved values · {tier.label} · {savedPrice ? money(Number(savedPrice), definition) : "Price unset"}{tier.archived ? " · Archived" : ""}. Check your draft before saving.</p>}
      <footer>
        {tier && !foreign && <button type="button" className="media-button" disabled={locked || dirty} onClick={() => void commit({
          action: "tier", id: tier.id, revision: tier.revision, archived: !tier.archived,
        }, tier.archived ? "Tier restored." : "Tier archived.")}>
          {archived ? <RotateCcw size={13} /> : <Archive size={13} />}{archived ? "Restore tier" : "Archive tier"}
        </button>}
        {foreign && rateVersion && <button type="button" className="media-button media-danger" disabled={locked}
          onClick={() => void commit({ action: "clear", ...rateVersion }, currency + " price cleared.")}>Clear price</button>}
        <button type="submit" className="button button-primary" disabled={locked || (!!tier && !dirty)}>{busy ? "Working…" : !tier ? "Create tier" : foreign ? "Save price" : "Save tier"}</button>
      </footer>
    </form>
    </div>
  </dialog>;
}
