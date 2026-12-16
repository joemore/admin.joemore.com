import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Copy, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { mediaRequest } from "../media/client";
import type { CleanupTask, PhotographyCatalog, PhotographyView, TrashItem } from "@/lib/photography/types";
import type { TrashAction } from "./trash-client";
import { ThumbnailImage } from "./thumbnail";

const roleNames = {
  public_preview: "Display file", public_thumbnail: "Thumbnail", public_poster: "Video poster",
  preview: "Preview", thumbnail: "Thumbnail", poster: "Video poster", original: "Original",
};
const time = (iso: string) => new Date(iso).toLocaleString();
const fileCount = (n: number) => `${n} file${n === 1 ? "" : "s"}`;

function Dialog({ title, busy, confirm, onClose, children }: {
  title: string; busy: boolean; confirm?: boolean; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    cancel.current?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={`media-dialog photo-trash${confirm ? " photo-trash-confirm" : ""}`}
    aria-labelledby={heading} onKeyDown={(event) => event.stopPropagation()}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="media-dialog-heading">
      <h2 id={heading}>{title}</h2>
      <button type="button" ref={cancel} disabled={busy} className="media-button" onClick={onClose}>
        <X size={14} />{confirm ? "Cancel" : "Close"}
      </button>
    </header>
    <div className="photo-trash-body">{children}</div>
  </dialog>;
}

function ItemIdentity({ item }: { item: PhotographyView | TrashItem }) {
  return <div className="photo-trash-identity">
    {("status" in item || item.thumbnail_url) && <div className="photo-thumbnail">
      <ThumbnailImage item={item} refresh={"status" in item ? undefined : async () => {
        const result = await mediaRequest<{ items: TrashItem[] }>("/api/photography/trash");
        return result.items.find((entry) => entry.id === item.id)?.thumbnail_url ?? null;
      }} />
    </div>}
    <div>
      <h3>{item.title}</h3>
      <p><bdi>{item.original_filename}</bdi></p>
      <p>{item.media_type === "video" ? "Video" : "Photo"} · {item.width && item.height ? `${item.width} × ${item.height} px` : "Dimensions unknown"}
        {"status" in item && <> · <span className={`photo-state ${item.status}`}>{item.status}</span></>}</p>
    </div>
  </div>;
}

function TaskLocation({ task }: { task: CleanupTask }) {
  const [feedback, setFeedback] = useState("");
  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(`${label} copied.`);
    } catch {
      setFeedback("Clipboard unavailable. Select the text and copy it manually.");
    }
  }
  return <>
    <strong>{task.scope === "public" ? "Public CDN" : "Private R2"} · {roleNames[task.role]}</strong>
    <dl className="photo-trash-location">
      <dt>Bucket</dt><dd><code>{task.bucket}</code>
        <button type="button" className="media-button" onClick={() => void copy("Bucket", task.bucket)}><Copy size={13} />Copy bucket</button>
      </dd>
      <dt>Object key</dt><dd>{task.key ? <>
        <code>{task.key}</code>
        <button type="button" className="media-button" onClick={() => void copy("Key", task.key!)}><Copy size={13} />Copy key</button>
      </> : "Unsafe path hidden. Investigate the stored record."}</dd>
      {task.url && <><dt>Public URL for cache purge</dt><dd><code>{task.url}</code></dd></>}
    </dl>
    {feedback && <p role="status">{feedback}</p>}
  </>;
}

export type Confirmation = Exclude<TrashAction, { kind: "restore" }>;

export function ConfirmTrashAction({ action, busy, error, onClose, onConfirm }: {
  action: Confirmation; busy: boolean; error: string; onClose: () => void; onConfirm: (filename: string) => void;
}) {
  const [filename, setFilename] = useState("");
  const [impact, setImpact] = useState<{ albums: string[]; error?: string } | null>(null);
  useEffect(() => {
    if (action.kind !== "trash") return;
    const controller = new AbortController();
    const signal = controller.signal;
    const { id, updated_at } = action.item;
    void Promise.all([
      mediaRequest<PhotographyCatalog>("/api/photography/catalog", { signal }),
      mediaRequest<{ item: PhotographyView }>(`/api/photography/${id}`, { signal }),
    ]).then(([catalog, { item }]) => {
      if (signal.aborted) return;
      const albums = catalog.albums.filter((album) => album.cover_item_id === id || item.album_ids.includes(album.id));
      if (item.updated_at !== updated_at || item.storage_status !== "ready" || item.album_ids.some((id) => !albums.some((a) => a.id === id))) {
        setImpact({ albums: [], error: "The item or its albums changed. Cancel and refresh before deleting." });
      } else {
        setImpact({ albums: albums.map((a) => a.title + (a.cover_item_id === id ? " (cover)" : "")) });
      }
    }).catch(() => {
      if (!signal.aborted) setImpact({ albums: [], error: "Could not check album memberships. Cancel and refresh before deleting." });
    });
    return () => controller.abort();
  }, [action]);

  const task = "task" in action ? action.task : undefined;
  const verify = action.kind === "verify";
  const label = action.kind === "trash" ? "Move to Trash" : action.kind === "purge" ? "Delete permanently"
    : verify ? "Confirm and verify" : task?.blocked ? "Recheck ownership" : task ? "Retry removal" : "Resume cleanup";
  const valid = action.kind === "purge" ? filename === action.item.original_filename :
    action.kind !== "trash" || Boolean(impact && !impact.error);
  return <Dialog confirm title={verify ? "Already deleted this file in R2?" : label + "?"} busy={busy} onClose={onClose}>
    <ItemIdentity item={action.item} />
    {action.kind === "trash" && <>
      <p>This removes the item from the library, albums and cover choices. New downloads stop. Existing signed links can work until expiry. Private files, tags and metadata stay in Trash.</p>
      {!impact ? <p role="status">Checking affected albums…</p> : impact.error ?
        <p className="photo-error" role="alert">{impact.error}</p> :
        <p><strong>Affected albums</strong> · {impact.albums.join(", ") || "None"}</p>}
      {(action.item.status === "published" || action.item.public_key) && <p className="photo-trash-warning">
        Public links may break. We’ll try to remove CDN copies. Old URLs may still work if cleanup fails or a cache retains a copy.
        Use Unpublish instead to keep this item in the library.
      </p>}
    </>}
    {action.kind === "purge" && <>
      <p className="photo-trash-warning">
        This permanently deletes the private R2 original <bdi>{action.item.original_filename}</bdi>, generated preview,
        thumbnail{action.item.media_type === "video" ? ", video poster" : ""}, metadata and album and tag assignments.
        Restore becomes unavailable as soon as removal begins.
      </p>
      <p>Files on the NAS are unaffected. Albums, tags and linked Media Library assets remain.</p>
      <label className="photo-field">Type the original filename exactly to confirm
        <input type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} value={filename}
          disabled={busy} onChange={(event) => setFilename(event.target.value)} />
      </label>
    </>}
    {task && <TaskLocation task={task} />}
    {verify && <p>Only this file will be checked. This action never deletes files. If R2 cannot verify removal,
      your report clears this local reminder and the file stays visible here for verification.</p>}
    {action.kind === "retry" && <p>{task?.blocked ? "Only ownership will be checked. No files will be deleted." :
      task ? "Retry removing this file only. R2 ownership must match before removal." :
      "Finish the interrupted cleanup for this item."}</p>}
    {error && <p className="photo-error" role="alert">{error}</p>}
    <div className="photo-actions">
      <button type="button" className={`media-button${verify || task?.blocked ? "" : " media-danger"}`}
        disabled={busy || !valid || !!error} onClick={() => onConfirm(filename)}>{busy ? "Working…" : label}</button>
    </div>
  </Dialog>;
}

export type Panel = "trash" | "cleanup";
export type Feedback = { message: string; warning: boolean };

function CleanupFile({ item, task, disabled, confirm }: {
  item: TrashItem; task: CleanupTask; disabled: boolean; confirm: (action: Confirmation) => void;
}) {
  const locked = disabled || task.waiting || !task.key;
  return <section className="photo-trash-file" aria-label={`${item.original_filename} · ${task.scope === "public" ? "Public CDN" : "Private R2"} · ${roleNames[task.role]}`}>
    <TaskLocation task={task} />
    <p>{task.reason} · <time dateTime={task.timestamp}>{time(task.timestamp)}</time></p>
    {task.blocked ? <p className="photo-trash-warning">Conflict. Do not delete this object. Investigate the recorded path and ownership first. The expected <code>asset-id</code> is <code>{item.id}</code>.</p> :
      !locked && <p>Before manual removal, inspect the exact object’s custom metadata. Its <code>asset-id</code> must equal <code>{item.id}</code>. If missing or different, leave the object untouched.</p>}
    {task.acknowledged && <p className="photo-trash-warning">Reported removed · Awaiting verification. Your reminder is cleared, but cleanup is unresolved.</p>}
    <div className="photo-actions">
      <button type="button" className="media-button" disabled={locked} onClick={() => confirm({ kind: "retry", item, task })}>
        <RefreshCw size={13} />{task.blocked && task.key ? "Recheck ownership" : "Retry"}
      </button>
      <button type="button" className="media-button" disabled={locked || task.blocked} onClick={() => confirm({ kind: "verify", item, task })}>
        I deleted this in R2
      </button>
    </div>
  </section>;
}

export function TrashPanel({ panel, items, busy, error, feedback, persistent, onClose, refresh, show, confirm, restore }: {
  panel: Panel; items: TrashItem[] | null; busy: boolean; error: string; feedback: Feedback | null; persistent: boolean;
  onClose: () => void; refresh: () => void; show: (panel: Panel, id?: string) => void; confirm: (action: Confirmation) => void;
  restore: (item: TrashItem) => void;
}) {
  const cleanup = panel === "cleanup";
  const visible = items?.filter((item) => !cleanup || item.tasks.length || item.purging || item.retry_at);
  return <Dialog title={cleanup ? "R2 cleanup" : "Trash"} busy={busy} onClose={onClose}>
    <div className="photo-actions">
      <button type="button" className="media-button" disabled={busy} onClick={() => show(cleanup ? "trash" : "cleanup")}>
        {cleanup ? "View Trash" : "View R2 cleanup"}
      </button>
      <button type="button" className="media-button" disabled={busy} onClick={refresh}><RefreshCw size={13} />Refresh</button>
    </div>
    {feedback && <p role={feedback.warning ? "alert" : "status"} className={feedback.warning ? "photo-trash-warning" : "photo-success"}>{feedback.message}</p>}
    {error && <p className="photo-error" role="alert">{error}</p>}
    {!persistent && <p className="photo-trash-warning">Browser reminders are unavailable. Pending files are still tracked on the server.</p>}
    {cleanup ? <p>Verify one object at a time. Removing an R2 object does not clear every cache. Use the public URL for a separate CDN cache purge if needed.</p> :
      <p>Restore returns the item as a private draft, keeping its tags and surviving album memberships. It won’t replace any album covers.</p>}
    {!visible && !error && <p role="status">Loading…</p>}
    {visible?.length === 0 && !error && <p>{cleanup ? "No outstanding cleanup." : "Trash is empty."}</p>}
    {visible?.map((item) => {
      const locked = Boolean(busy || error || item.retry_at);
      return <article key={item.id} className="photo-trash-entry" aria-label={item.original_filename}>
        <ItemIdentity item={item} />
        <p>Trashed <time dateTime={item.trashed_at}>{time(item.trashed_at)}</time> · {item.tasks.length ?
          `${fileCount(item.tasks.length)} pending` : item.purging || item.retry_at ? "Cleanup unfinished" : "Public cleanup complete"}</p>
        {item.tasks.some((task) => task.scope === "public") && <p className="photo-trash-warning">A public URL may still work. Restore and permanent deletion must wait for verified cleanup.</p>}
        {item.purging && <p className="photo-trash-warning">Permanent deletion in progress. Restore is disabled. The private original must wait until all generated files are gone.</p>}
        {item.retry_at && <p>Cleanup is busy. Leave the files untouched. Refresh after {time(item.retry_at)} before retrying.</p>}
        {!item.purging && item.purge_after && <p>Signed uploads may still be valid. Refresh after {time(item.purge_after)} to delete permanently.</p>}
        {cleanup ? <>
          {item.tasks.map((task) => <CleanupFile key={task.role} task={task} item={item} disabled={locked} confirm={confirm} />)}
          {!item.tasks.length && <button type="button" className="media-button" disabled={locked}
            onClick={() => confirm({ kind: "retry", item })}>Resume cleanup</button>}
        </> : <div className="photo-actions">
          <button type="button" className="media-button" disabled={locked || item.purging || !!item.tasks.length} onClick={() => restore(item)}>
            <RotateCcw size={13} />Restore as draft
          </button>
          <button type="button" className="media-button media-danger" disabled={locked || item.purging || !!item.tasks.length || !!item.purge_after}
            onClick={() => confirm({ kind: "purge", item })}><Trash2 size={13} />Delete permanently…</button>
          {(item.tasks.length > 0 || item.purging || item.retry_at) &&
            <button type="button" className="media-button" disabled={busy} onClick={() => show("cleanup", item.id)}>View cleanup</button>}
        </div>}
      </article>;
    })}
  </Dialog>;
}
