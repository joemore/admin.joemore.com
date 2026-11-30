import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { CreationRow } from "@/lib/creations/types";
import { dateOptions, localInputValue, localInstants, sceneName } from "./time";

type Props = {
  row: CreationRow & { expiresAt: string };
  now: number;
  onClose: () => void;
  onSaved: (row: CreationRow, serverNow: string) => void;
  onReload: () => void;
};

export function ExpiryEditor({ row, now, onClose, onSaved, onReload }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState(() => localInputValue(new Date(row.expiresAt)));
  const [repeatIndex, setRepeatIndex] = useState(() => {
    const choices = localInstants(input);
    return choices.length === 2 && Date.parse(row.expiresAt) >= Date.parse(choices[1]) ? 1 : 0;
  });
  const [immediate, setImmediate] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [formatter] = useState(() => new Intl.DateTimeFormat(undefined, { ...dateOptions, fractionalSecondDigits: 3 }));
  const candidates = localInstants(input);
  const deadline = immediate ?? candidates[repeatIndex];
  const elapsed = Date.parse(row.expiresAt) <= now;
  const sameSecond = deadline && Math.floor(Date.parse(deadline) / 1000) === Math.floor(Date.parse(row.expiresAt) / 1000);
  const beforePublication = deadline && row.publishedAt && Date.parse(deadline) < Date.parse(row.publishedAt);
  const valid = deadline && !beforePublication && (immediate || !sameSecond);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!valid || saving || elapsed || stale) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/creations/${row.id}/expiry`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ expectedExpiresAt: row.expiresAt, expiresAt: deadline }),
      });
      const result = await response.json();
      if (!response.ok) {
        setStale(response.status === 409 || response.status === 404);
        setError(result.error ?? "The expiry could not be saved.");
      } else {
        onSaved(result.row, result.serverNow);
      }
    } catch {
      setStale(true);
      setError("The save could not be confirmed. Reload the list to check the current deadline.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="creation-dialog"
      aria-labelledby="creation-editor-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
    >
      <form onSubmit={save}>
        <div className="creation-editor-header">
          <div>
            <h2 id="creation-editor-title">Edit expiry</h2>
            <p>{sceneName(row.sceneId)}</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} disabled={saving} aria-label="Close expiry editor"><X size={18} /></button>
        </div>

        <p className="creation-deadline">
          <span>Current deadline</span>
          <time dateTime={row.expiresAt} title={row.expiresAt}>{formatter.format(Date.parse(row.expiresAt))}</time>
        </p>
        <label htmlFor="creation-expiry">New deadline <small>({formatter.resolvedOptions().timeZone})</small></label>
        <input id="creation-expiry" type="datetime-local" step="1" value={immediate ? "" : input}
          disabled={saving || stale}
          onChange={(event) => {
            setInput(event.target.value);
            setImmediate(null);
            setRepeatIndex(0);
            setError("");
          }}
        />
        {!immediate && candidates.length === 2 && (
          <label className="creation-fold">This time occurs twice. Choose an offset.
            <select value={repeatIndex} onChange={(event) => setRepeatIndex(Number(event.target.value))} disabled={saving || stale}>
              {candidates.map((value, index) => <option key={value} value={index}>{formatter.format(Date.parse(value))}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="creation-expire-now" disabled={saving || stale || elapsed}
          onClick={() => { setImmediate(new Date(now).toISOString()); setError(""); }}>
          Expire now
        </button>

        <div className="creation-deadline creation-result" aria-live="polite">
          <span>Deadline to save</span>
          {deadline ? <time dateTime={deadline}>{formatter.format(Date.parse(deadline))}</time>
            : <span>Choose a valid local date and time.</span>}
          {beforePublication ? <small>Choose a deadline at or after publication.</small>
            : deadline && Date.parse(deadline) <= now && <small>Saving will immediately expire the visitor link and admin previews.</small>}
        </div>
        {error ? <p role="alert" className="creation-alert">{error}</p>
          : elapsed && <p role="alert" className="creation-alert">This creation has expired.</p>}
        <div className="creation-editor-actions">
          <button type="button" className="button creation-outline" onClick={onClose} disabled={saving}>Cancel</button>
          {stale ? <button type="button" className="button button-primary" onClick={onReload}>Reload list</button>
            : <button type="submit" className="button button-primary" disabled={!valid || saving || elapsed}>
              {saving ? "Saving…" : "Save expiry"}
            </button>}
        </div>
      </form>
    </dialog>
  );
}
