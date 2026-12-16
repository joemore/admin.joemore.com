"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CloudAlert, Trash2 } from "lucide-react";
import { mediaRequest, MediaRequestError } from "../media/client";
import type { PhotographyView, TrashItem, TrashResult } from "@/lib/photography/types";
import { cachedReminderCount, cleanupSummary, reconcileReminders, reminderKey } from "./cleanup-reminders";
import { requestTrashAction, type TrashAction } from "./trash-client";
import { ConfirmTrashAction, TrashPanel, type Confirmation, type Feedback, type Panel } from "./trash-dialog";

type TrashControls = {
  enabled: boolean; canDelete: boolean; revision: number; trashedIds: ReadonlySet<string>;
  pending: number | null; acknowledged: number; error: string;
  requestDelete: (item: PhotographyView, onDeleted?: () => void) => void;
  open: (panel: Panel, id?: string) => void;
};

const TrashContext = createContext<TrashControls | null>(null);
export function usePhotographyTrash() {
  const value = useContext(TrashContext);
  if (!value) throw new Error("PhotographyTrashProvider is required.");
  return value;
}

export function PhotographyTrashActions() {
  const { enabled, pending, acknowledged, open, error } = usePhotographyTrash();
  if (!enabled) return null;
  return <div className="photo-actions photo-trash-actions">
    <button type="button" className="media-button" onClick={() => open("trash")}><Trash2 size={14} />Trash</button>
    <button type="button" className={`media-button${pending || acknowledged || error ? " photo-trash-pending" : ""}`} onClick={() => open("cleanup")}>
      <CloudAlert size={14} />R2 cleanup ({pending ?? (error ? "?" : "…")})
    </button>
    {error ? <span role="alert">{pending !== null ? "Last known count · " : ""}Refresh cleanup</span> : acknowledged > 0 && <span>{acknowledged} awaiting verification</span>}
  </div>;
}

export function PhotographyTrashProvider({ adminId, children }: { adminId: string | null; children: ReactNode }) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [syncError, setSyncError] = useState("");
  const [cached, setCached] = useState<number | null>(null);
  const [persistent, setPersistent] = useState(true);
  const [panel, setPanel] = useState<{ view: Panel; first?: string } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const mutating = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const currentRead = useRef<AbortController | null>(null);
  const lastVersion = useRef<string | null>(null);

  const update = useCallback((rows: TrashItem[]) => {
    if (!adminId) return;
    const version = JSON.stringify(rows.map(({ id, updated_at }) => [id, updated_at]).sort());
    if (lastVersion.current !== null && version !== lastVersion.current) setRevision((n) => n + 1);
    lastVersion.current = version;
    setItems(rows);
    setPersistent(reconcileReminders(reminderKey(window.location.origin, adminId), cleanupSummary(rows).reminders));
  }, [adminId]);

  const refresh = useCallback(async (fallback?: TrashItem[]) => {
    if (!adminId) return;
    currentRead.current?.abort();
    const controller = new AbortController();
    currentRead.current = controller;
    try {
      const result = await mediaRequest<{ adminId: string; items: TrashItem[] }>("/api/photography/trash", { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (result.adminId !== adminId) throw new MediaRequestError("The active account changed. Reload Photography.", 403);
      update(result.items);
      setSyncError("");
      return result.items;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof MediaRequestError && [401, 403].includes(error.status)) {
        setItems(null);
        setCached(null);
        setConfirmation(null);
        setFeedback(null);
      } else if (fallback) {
        // A 202 still commits the transition. Keep that snapshot if the read was lost.
        update(fallback);
      } else {
        setCached(cachedReminderCount(reminderKey(window.location.origin, adminId)));
      }
      setSyncError(error instanceof MediaRequestError ? error.message : "Could not confirm the current cleanup state. Refresh before retrying.");
    }
  }, [adminId, update]);

  useEffect(() => {
    if (!adminId) return;
    const key = reminderKey(window.location.origin, adminId);
    const sync = () => { if (!mutating.current) void refresh(); };
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) sync(); };
    sync();
    window.addEventListener("storage", storage);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    // A successful move or restore may not change the reminders at all.
    try {
      channel.current = new BroadcastChannel(key);
      channel.current.onmessage = sync;
    } catch { /* Storage and focus events still work in restricted browsers. */ }
    return () => {
      currentRead.current?.abort();
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
      channel.current?.close();
      channel.current = null;
    };
  }, [adminId, refresh]);

  const ids = items?.map(({ id }) => id).sort().join(",") ?? "";
  const trashedIds = useMemo(() => new Set(ids ? ids.split(",") : []), [ids]);
  const { reminders, acknowledged } = cleanupSummary(items ?? []);
  const canDelete = Boolean(adminId && items && !syncError);
  function open(view: Panel, first?: string) {
    setFeedback(null);
    setPanel({ view, first });
    void refresh();
  }
  function confirm(action: Confirmation) {
    setFeedback(null);
    setConfirmation(action);
  }

  async function perform(action: TrashAction, filename?: string) {
    if (!canDelete || mutating.current || !items) return;
    mutating.current = true;
    currentRead.current?.abort();
    setBusy(true);
    setFeedback(null);
    let result: TrashResult | undefined;
    let failure = "The reply was lost. Check Trash and R2 cleanup before retrying.";
    try {
      try {
        result = await requestTrashAction(action, filename);
      } catch (error) {
        if (error instanceof MediaRequestError) failure = error.message;
      }
      // A lost response cannot establish whether the transition happened.
      const other = items.filter((item) => item.id !== action.item.id);
      const fresh = await refresh(result && (result.item ? [result.item, ...other] : other));
      const row = fresh?.find((item) => item.id === action.item.id);
      const moved = action.kind === "trash" && (row || result?.item);
      if (action.kind === "trash" && !moved) {
        setFeedback({ message: failure, warning: true });
        return;
      }
      if (action.kind === "trash") action.onDeleted?.();
      setConfirmation(null);
      const pending = fresh ? row?.tasks.length : result?.status === "pending";
      const view = pending || (panel?.view === "cleanup" && action.kind !== "restore") ? "cleanup" : "trash";
      setPanel({ view, first: action.item.id });
      setFeedback(result ? { message: result.message, warning: result.status === "pending" } : {
        message: moved ? "This item is now in Trash. An old public URL may still work." : failure, warning: true,
      });
    } finally {
      setBusy(false);
      mutating.current = false;
      channel.current?.postMessage("refresh");
    }
  }

  const focused = panel?.first && items ? [
    ...items.filter((item) => item.id === panel.first), ...items.filter((item) => item.id !== panel.first),
  ] : items;
  return <TrashContext.Provider value={{
    enabled: Boolean(adminId), canDelete, revision, trashedIds, pending: items ? reminders.length : cached,
    acknowledged, error: syncError, open,
    requestDelete: (item, onDeleted) => { if (canDelete) confirm({ kind: "trash", item, onDeleted }); },
  }}>
    {children}
    {adminId && panel && <TrashPanel key={panel.view} panel={panel.view} items={focused} busy={busy}
      persistent={persistent} feedback={feedback} error={syncError} onClose={() => setPanel(null)}
      refresh={() => void refresh()} show={open} confirm={confirm} restore={(item) => void perform({ kind: "restore", item })} />}
    {adminId && confirmation && <ConfirmTrashAction action={confirmation} busy={busy} error={syncError || feedback?.message || ""}
      onClose={() => { setConfirmation(null); setFeedback(null); }} onConfirm={(filename) => void perform(confirmation, filename)} />}
  </TrashContext.Provider>;
}
