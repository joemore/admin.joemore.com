import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { MediaRequestError } from "@/components/media/client";
import type { PriceCurrencyDefinition, PriceTierSnapshot } from "@/lib/software/price-tier-types";
import { errorText, save } from "./shared";

export function CurrencyChooser({ currencies, hidden, setVisible, reload, onClose }: {
  currencies: PriceCurrencyDefinition[]; hidden: string[]; setVisible: (code: string, visible: boolean) => void;
  reload: () => Promise<PriceTierSnapshot>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  async function refreshValues() {
    setBusy("refresh");
    try {
      await reload();
      setRefreshRequired(false);
      setError("");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(""); }
  }

  async function toggle(item: PriceCurrencyDefinition) {
    setBusy(item.code);
    setError("");
    setNotice("");
    let committed = false;
    try {
      await save("/api/software/price-tiers", { action: "currency", currency: item.code, revision: item.revision, enabled: !item.enabled });
      committed = true;
      if (!item.enabled) setVisible(item.code, true);
      setNotice(item.code + (item.enabled ? " disabled" : " enabled") + " for Admin pricing.");
      await reload();
    } catch (reason) {
      setError(errorText(reason));
      setRefreshRequired(committed || (reason instanceof MediaRequestError && reason.status === 409));
    } finally { setBusy(""); }
  }

  return <dialog ref={dialog} className="media-dialog tier-dialog tier-currency-dialog" aria-labelledby="tier-currency-title" onClose={onClose}
    onCancel={event => { if (busy) event.preventDefault(); }}>
    <header><div><h2 id="tier-currency-title">Matrix currencies</h2>
      <p>Choose columns for this view. Admin availability applies to everyone using the pricing tool.</p></div>
      <button type="button" className="media-button tier-close" aria-label="Close currencies" disabled={!!busy} onClick={() => dialog.current?.close()}><X size={16} /></button>
    </header>
    <table className="tier-registry"><thead><tr><th scope="col">Currency</th><th scope="col">Show column</th><th scope="col">Admin availability</th></tr></thead>
      <tbody>{currencies.map(item => <tr key={item.code}>
        <th scope="row"><strong>{item.code}</strong><span>{item.display_name}</span></th>
        <td><input type="checkbox" aria-label={"Show " + item.code + " column"} checked={item.enabled && !hidden.includes(item.code)}
          disabled={item.code === "GBP" || !item.enabled} onChange={event => setVisible(item.code, event.target.checked)} /></td>
        <td>{item.code === "GBP" ? <span>Permanent base</span> :
          <button type="button" className="media-button" disabled={!!busy || refreshRequired} aria-label={(item.enabled ? "Disable " : "Enable ") + item.code + " for Admin"}
            onClick={() => void toggle(item)}>{busy === item.code ? "Saving…" : item.enabled ? "Disable" : "Enable"}</button>}</td>
      </tr>)}</tbody>
    </table>
    {error && <div role="alert" className="media-error">{error}{refreshRequired && <button type="button" className="media-button" disabled={!!busy} onClick={() => void refreshValues()}>Refresh registry</button>}</div>}
    {notice && <p role="status" className="tier-notice">{notice}</p>}
  </dialog>;
}
