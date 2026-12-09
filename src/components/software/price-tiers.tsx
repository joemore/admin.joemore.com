"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, Columns3, Plus } from "lucide-react";
import { mediaRequest } from "@/components/media/client";
import type { FxObservation, PriceCurrency } from "@/lib/software/price-tier-domain";
import type { PriceTier, PriceTierSnapshot } from "@/lib/software/price-tier-types";
import { BackToLibrary, Problem, errorText, save } from "./shared";
import { TierEditor, priceTierApi } from "./price-tier-editor";
import { CurrencyChooser } from "./price-tier-currencies";
import { currencySymbol, MarginDetails, money, RateDetails, reviewFlag, type Selection } from "./price-tier-insights";

function navigateMatrix(event: KeyboardEvent<HTMLTableElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || !(event.target instanceof HTMLButtonElement)) return;
  const cell = event.target.closest("td, th") as HTMLTableCellElement | null;
  const row = cell?.parentElement as HTMLTableRowElement | null;
  if (!cell || !row) return;
  const steps: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
  const step = steps[event.key];
  if (!step) return;
  event.preventDefault();
  const nextRow = event.currentTarget.rows[row.rowIndex + step[0]];
  nextRow?.cells[cell.cellIndex + step[1]]?.querySelector("button")?.focus();
}

export function PriceTiers({ isolatedReview }: { isolatedReview: boolean }) {
  const [snapshot, setSnapshot] = useState<PriceTierSnapshot | null>(null);
  const [archived, setArchived] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const chooserButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [rateWarning, setRateWarning] = useState("");
  const [editor, setEditor] = useState<{ tier: PriceTier | null; currency: PriceCurrency } | null>(null);
  const [selection, setSelection] = useState<Selection>({ id: "", currency: "GBP" });
  const newButton = useRef<HTMLButtonElement>(null);
  const invoker = useRef<HTMLButtonElement | null>(null);
  const refreshInFlight = useRef<{ key: string } | null>(null);
  const available = snapshot !== null;

  const refreshRates = useCallback(async (force: boolean, key: string) => {
    if (refreshInFlight.current?.key === key) return;
    const request = { key };
    refreshInFlight.current = request;
    setRefreshing(true);
    try {
      const { rates, warning } = await save<{ rates: FxObservation[]; warning: string | null }>(priceTierApi, { action: "refresh", force });
      if (refreshInFlight.current !== request) return;
      setSnapshot(current => current ? { ...current, rates } : null);
      setRateWarning(warning ?? "");
      if (force && !warning) setNotice("Reference rates checked.");
    } catch (reason) {
      if (refreshInFlight.current === request) setRateWarning(errorText(reason));
    } finally {
      if (refreshInFlight.current === request) {
        refreshInFlight.current = null;
        setRefreshing(false);
      }
    }
  }, []);

  const checkedRates = useRef<string | null>(null);
  const receiveSnapshot = useCallback((result: PriceTierSnapshot) => {
    setSnapshot(result);
    setError("");
    const key = result.currencies.filter(item => item.enabled && item.code !== "GBP").map(item => item.code).join(",");
    if (checkedRates.current !== key) {
      checkedRates.current = key;
      void refreshRates(false, key);
    }
    return result;
  }, [refreshRates]);

  function load() {
    return mediaRequest<PriceTierSnapshot>(priceTierApi).then(receiveSnapshot);
  }

  useEffect(() => {
    const controller = new AbortController();
    void mediaRequest<PriceTierSnapshot>(priceTierApi, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) receiveSnapshot(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [receiveSnapshot]);

  function reload() {
    void load().catch(reason => setError(errorText(reason)));
  }

  function openEditor(button: HTMLButtonElement, tier: PriceTier | null, currency: PriceCurrency) {
    invoker.current = button;
    if (tier) setSelection({ id: tier.id, currency });
    setEditor({ tier, currency });
    setNotice("");
  }

  function closeEditor() {
    setEditor(null);
    requestAnimationFrame(() => (invoker.current?.isConnected ? invoker.current : newButton.current)?.focus());
  }

  const activeCurrencies = snapshot?.currencies.filter(item => item.enabled) ?? [];
  const columns = activeCurrencies.filter(item => !hiddenColumns.includes(item.code));
  const editingCurrency = snapshot?.currencies.find(item => item.code === editor?.currency);
  const tiers = (snapshot?.tiers ?? []).filter(tier => tier.archived === archived)
    .sort((a, b) => a.gbp_minor - b.gbp_minor || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return <section className="software-page price-tier-page">
    <BackToLibrary />
    {isolatedReview && <p className="media-notice">You’re editing a separate local pricing preview. Product assignments and shop prices use the catalogue database.</p>}
    <div className="page-heading">
      <div><h1>Price tiers</h1><p>Set fixed prices in each currency using GBP as the reference.</p></div>
      <button type="button" className="button button-primary" ref={newButton} disabled={!available}
        onClick={event => openEditor(event.currentTarget, null, "GBP")}><Plus size={16} />New tier</button>
    </div>
    <Problem error={error} retry={reload} />
    {notice && <p role="status" className="tier-notice">{notice}</p>}
    <section className="panel tier-matrix-panel" aria-label="Price matrix">
      <div className="tier-toolbar">
        <div className="tier-filters" aria-label="Tier status" role="group">
          {[false, true].map(value => <button type="button" key={String(value)} aria-pressed={archived === value} onClick={() => setArchived(value)}>
            {value ? "Archived" : "Active"}{snapshot && <span>{snapshot.tiers.filter(item => item.archived === value).length}</span>}
          </button>)}
        </div>
        <button type="button" ref={chooserButton} className="media-button" disabled={!available} onClick={() => setChoosing(true)}>
          <Columns3 size={14} />Currencies
        </button>
      </div>
      {!snapshot ? <p className="software-empty" role="status">{error ? "Price tiers could not be loaded." : "Loading price tiers…"}</p> :
        !tiers.length ? <p className="software-empty">{archived ? "No archived tiers." : "No active tiers. Create a tier to set its reference price."}</p> :
        <div className="tier-scroll">
          <table className="tier-table" style={{ minWidth: (102 + 82 * columns.length) + "px" }} aria-label={archived ? "Archived price tiers" : "Active price tiers"} onKeyDown={navigateMatrix}>
            <thead><tr><th scope="col">Tier</th>{columns.map(definition => <th scope="col" key={definition.code} aria-sort={definition.code === "GBP" ? "ascending" : undefined} title={definition.display_name}>
              {definition.code}<span className="tier-currency-symbol" aria-hidden="true">{currencySymbol(definition)}</span>{definition.code === "GBP" && <ArrowDown size={12} aria-hidden="true" />}
            </th>)}</tr></thead>
            <tbody>{tiers.map(tier => <tr key={tier.id}>
              <th scope="row"><button type="button" className="tier-name" aria-label={"Edit " + tier.label}
                onClick={event => openEditor(event.currentTarget, tier, "GBP")}>{tier.label}</button></th>
              {columns.map(definition => {
                const currency = definition.code;
                const amount = tier.amounts.find(item => item.currency === currency);
                const minor = currency === "GBP" ? tier.gbp_minor : amount?.amount_minor;
                const flag = reviewFlag(amount, snapshot.rates.find(rate => rate.currency === currency));
                const value = minor === undefined ? "Set price" : money(minor / 10 ** definition.minor_units, definition);
                return <td key={currency}>
                  <button type="button" className={minor === undefined ? "tier-unset" : "tier-amount"}
                    aria-label={tier.label + ", " + currency + ", " + value + (flag ? ", " + flag.label : "")}
                    onClick={event => openEditor(event.currentTarget, tier, currency)}>
                    {value}{flag && <span className={"tier-flag " + flag.level}>{flag.label}</span>}
                  </button>
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>}
    </section>
    {snapshot && <>
      {rateWarning && <p className="tier-warning tier-fx-notice" role="status">Reference rates need attention. See reference rates for details.</p>}
      <RateDetails currencies={activeCurrencies} rates={snapshot.rates} busy={refreshing} warning={rateWarning} refresh={() => void refreshRates(true, checkedRates.current ?? "")} />
      <MarginDetails tiers={tiers} currencies={activeCurrencies} rates={snapshot.rates} selection={selection} onSelect={setSelection} />
    </>}
    {choosing && snapshot && <CurrencyChooser currencies={snapshot.currencies} hidden={hiddenColumns} reload={load}
      setVisible={(code, visible) => setHiddenColumns(current => visible ? current.filter(item => item !== code) : [...new Set([...current, code])])}
      onClose={() => { setChoosing(false); requestAnimationFrame(() => chooserButton.current?.focus()); }} />}
    {editor && snapshot && editingCurrency && <TierEditor initial={editor.tier} definition={editingCurrency} currencies={snapshot.currencies} rates={snapshot.rates} reload={load} onClose={closeEditor}
      onSaved={message => { closeEditor(); setNotice(message); if (!editor.tier) setArchived(false); reload(); }} />}
  </section>;
}
