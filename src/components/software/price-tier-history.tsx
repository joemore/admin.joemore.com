import { useEffect, useState } from "react";
import { mediaRequest } from "@/components/media/client";
import type { PriceCurrencyDefinition, PriceHistoryEvent } from "@/lib/software/price-tier-types";
import { money } from "./price-tier-insights";
import { errorText } from "./shared";

const titles: Record<PriceHistoryEvent["event_type"], string> = {
  opening: "Opening snapshot", initial: "Initial price", change: "Price changed", clear: "Price cleared",
  readd: "Price re-added", rename: "Tier renamed", archive: "Tier archived", restore: "Tier restored",
  enable: "Currency enabled for Admin", disable: "Currency disabled for Admin",
};

const timeFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "long" });
type HistoryPage = { events: PriceHistoryEvent[]; nextBefore: string | null };

function amountText(amount: number | null, currency: PriceCurrencyDefinition | undefined) {
  if (amount === null) return "Unset";
  const minor = amount.toLocaleString("en-GB") + " minor units";
  return currency ? money(amount / 10 ** currency.minor_units, currency) + " (" + minor + ")" : minor;
}

function HistoryList({ path, currencies }: { path: string; currencies: PriceCurrencyDefinition[] }) {
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void mediaRequest<HistoryPage>(path, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [attempt, path]);

  async function loadMore() {
    if (!page?.nextBefore || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await mediaRequest<HistoryPage>(path + "&before=" + encodeURIComponent(page.nextBefore));
      setPage({ events: [...page.events, ...next.events], nextBefore: next.nextBefore });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <div className="media-error" role="alert">{error}
      {!page && <button type="button" className="media-button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>Retry history</button>}
    </div>}
    {!error && !page && <p role="status">Loading history…</p>}
    {page?.events.length === 0 && <p>No recorded activity for this selection.</p>}
    {!!page?.events.length && <ol className="tier-history-list">
      {page.events.map(event => {
        const definition = currencies.find(item => item.code === event.currency);
        const opening = event.event_type === "opening";
        const amountEvent = event.old_amount_minor !== null || event.new_amount_minor !== null;
        return <li key={event.id}>
          <div className="tier-event-heading"><strong>{titles[event.event_type]}</strong>{event.currency && <span>{event.currency}</span>}</div>
          <time dateTime={event.occurred_at} title={event.occurred_at}>{timeFormat.format(new Date(event.occurred_at))}</time>
          {amountEvent && <dl className="tier-event-values">
            {!opening && <div><dt>Old</dt><dd>{amountText(event.old_amount_minor, definition)}</dd></div>}
            <div><dt>{opening ? "Opening" : "New"}</dt><dd>{amountText(event.new_amount_minor, definition)}</dd></div>
          </dl>}
          {opening && <p>Imported at migration. Earlier changes are unknown.</p>}
          {event.event_type === "rename" && <p>{event.old_label} → {event.new_label}</p>}
          {event.tier_id === null && <p>Workspace-wide availability</p>}
          <div className="tier-event-actor">{event.actor_kind === "migration" ? "System · migration" : "Admin · " + event.actor_id}</div>
        </li>;
      })}
    </ol>}
    {page?.nextBefore && <button type="button" className="media-button" disabled={busy} onClick={() => void loadMore()}>
      {busy ? "Loading…" : "Load older activity"}
    </button>}
  </>;
}

export function TierHistory({ id, currencies }: { id: string; currencies: PriceCurrencyDefinition[] }) {
  const [filter, setFilter] = useState("");
  const query = new URLSearchParams({ history: id });
  if (filter) query.set("currency", filter);
  return <div className="tier-history">
    <label>Filter by currency<select value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="">All currencies and tier activity</option>
      {currencies.map(item => <option key={item.code} value={item.code}>{item.code} · {item.display_name}{item.enabled ? "" : " (disabled)"}</option>)}
    </select></label>
    <HistoryList key={filter} path={"/api/software/price-tiers?" + query} currencies={currencies} />
  </div>;
}
