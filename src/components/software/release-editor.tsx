"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CloudUpload, Plus, Settings2, X } from "lucide-react";
import { formatBytes, MediaRequestError } from "@/components/media/client";
import type { ReleaseRow, SoftwareFileView } from "@/lib/software/types";
import { errorText, Problem, save } from "./shared";
import { sourceChecksum, transferZip, type Ticket, type Transfer } from "./upload";

type Item = {
  key: string; file: File; variant: string; platform: string; architecture: string;
  loaded: number; status: string; sha256?: string; reserved?: boolean; done?: boolean; error?: string;
};

export function ReleaseEditor({ productId, release, existingFiles, onSaved, onClose }: {
  productId: string; release?: ReleaseRow; existingFiles: SoftwareFileView[];
  onSaved: (message: string) => void; onClose: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [primary, setPrimary] = useState("");
  const [error, setError] = useState("");
  const [operation, setOperation] = useState<"saving" | "resetting" | null>(null);
  const busy = operation !== null;
  const [dragging, setDragging] = useState(false);
  const [metadataSaved, setMetadataSaved] = useState(false);
  const [reviewHistory, setReviewHistory] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const sessions = useRef(new Map<string, Transfer>());
  const savedRelease = useRef<ReleaseRow | undefined>(release);
  const mounted = useRef(true);
  const existingPrimary = existingFiles.some(file => file.is_primary);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function patch(key: string, change: Partial<Item>) {
    if (mounted.current) setItems(values => values.map(value => value.key === key ? { ...value, ...change } : value));
  }

  function add(files: FileList) {
    if (busy) return;
    const incoming = Array.from(files);
    if (incoming.some(file => !file.size || !/\.zip$/i.test(file.name))) { setError("Choose a non-empty ZIP file."); return; }
    setError("");
    const additions = incoming.map(file => ({
      key: crypto.randomUUID(), file, variant: "", platform: "", architecture: "", loaded: 0, status: "Queued",
    }));
    if (!existingPrimary && !primary && additions.length) setPrimary(additions[0].key);
    setItems(values => [...values, ...additions]);
  }

  async function discard(item: Item, restart = false) {
    if (busy || controller.current) return;
    setError("");
    const session = sessions.current.get(item.key);
    if (session) {
      setOperation("resetting");
      try { await save(`/api/software/files/${session.ticket.file.id}/abort`, {}); }
      catch (reason) { setError(errorText(reason)); return; }
      finally { setOperation(null); }
      sessions.current.delete(item.key);
    }
    if (restart) {
      patch(item.key, { reserved: false, loaded: 0, status: "Queued", error: undefined });
      return;
    }
    const remaining = items.filter(value => value.key !== item.key);
    if (primary === item.key) setPrimary(remaining.find(value => !value.reserved)?.key || "");
    setItems(remaining);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || controller.current) return;
    if (reviewHistory) { onClose(); return; }
    if (!existingFiles.length && !items.length) { setError("Choose a customer ZIP for this release."); return; }
    const form = new FormData(event.currentTarget);
    const active = new AbortController();
    controller.current = active;
    setOperation("saving"); setError("");
    let current: Item | undefined;
    let pendingWrite: "draft" | "file" | null = null;
    try {
      if (!metadataSaved) {
        const payload = {
          version: String(form.get("version") || "").trim(), channel: form.get("channel"),
          release_notes: form.get("release_notes") || null,
          compatibility: form.get("compatibility") || null, source_ref: form.get("source_ref") || null,
          ...(release ? { expected_updated_at: release.updated_at } : {}),
        };
        pendingWrite = "draft";
        const result = await save<{ release: ReleaseRow }>(
          release ? `/api/software/releases/${release.id}` : `/api/software/products/${productId}/releases`,
          payload, release ? "PATCH" : "POST", active.signal,
        );
        if (!result?.release?.id) throw new Error("The draft receipt was incomplete.");
        savedRelease.current = result.release;
        pendingWrite = null;
        if (mounted.current) setMetadataSaved(true);
      }
      if (!savedRelease.current) throw new Error("Could not save this draft.");
      for (const item of items) {
        if (item.done) continue;
        current = item;
        let session = sessions.current.get(item.key);
        if (!session) {
          let checksum = item.sha256;
          if (!checksum) {
            patch(item.key, { status: "Calculating source SHA-256", loaded: 0, error: undefined });
            checksum = await sourceChecksum(item.file, active.signal, loaded => patch(item.key, { loaded }));
            patch(item.key, { sha256: checksum });
          }
          patch(item.key, { status: "Starting upload", loaded: 0, error: undefined });
          pendingWrite = "file";
          const ticket = await save<Ticket>(`/api/software/releases/${savedRelease.current.id}/files`, {
            filename: item.file.name, size_bytes: item.file.size, expected_sha256: checksum, is_primary: primary === item.key,
            variant: item.variant || null, platform: item.platform || null, architecture: item.architecture || null,
          }, "POST", active.signal);
          if (!ticket?.file?.id) throw new Error("The upload receipt was incomplete.");
          session = { ticket, nextPart: 1, bytesSent: false };
          sessions.current.set(item.key, session);
          pendingWrite = null;
          patch(item.key, { reserved: true });
        }
        patch(item.key, { status: "Uploading", error: undefined });
        await transferZip(session, item.file, active.signal, loaded => patch(item.key, { loaded }));
        patch(item.key, { loaded: item.file.size, status: "Finalising upload" });
        let { file } = await save<{ file: SoftwareFileView }>(`/api/software/files/${session.ticket.file.id}/complete`, {}, "POST", active.signal);
        if (file.upload_state === "uploaded" || file.upload_state === "verification_failed") {
          patch(item.key, { status: "Verifying SHA-256" });
          ({ file } = await save<{ file: SoftwareFileView }>(`/api/software/files/${file.id}/verify`, {}, "POST", active.signal));
        }
        if (file.upload_state === "verification_failed") throw new Error(file.error_message || "Verification failed. Retry verification.");
        patch(item.key, { done: true, status: file.upload_state === "verified" ? "Verified" : "Verifying SHA-256" });
      }
      if (mounted.current) onSaved(`Draft ${savedRelease.current.version} saved.`);
    } catch (reason) {
      let message = active.signal.aborted ? "Upload paused. Retry to continue or remove the file to cancel." : errorText(reason);
      if (pendingWrite && (!(reason instanceof MediaRequestError) || reason.status === 409 || reason.status >= 500)) {
        // A mutation may have committed before its response was lost. A second
        // allocation could attach a duplicate variant or collide with the first primary.
        const step = pendingWrite === "file"
          ? "Check the release history for a pending file. Cancel an unused upload before choosing the ZIP again."
          : "Check the release history for this version. Open its draft to continue if it was saved.";
        message = active.signal.aborted ? step : `${message} ${step}`;
        if (mounted.current) setReviewHistory(true);
      }
      if (current) patch(current.key, { status: active.signal.aborted ? "Paused" : "Failed", error: message });
      else if (mounted.current) setError(message);
    } finally {
      controller.current = null;
      if (mounted.current) setOperation(null);
    }
  }

  return <form className="panel software-form" onSubmit={submit}>
    <div className="software-section-title"><h2>{release ? `Edit draft ${release.version}` : "Add release"}</h2>
      <button type="button" className={metadataSaved ? "media-button" : "icon-button"} aria-label={metadataSaved ? "View saved draft" : "Close release editor"} disabled={busy} onClick={onClose}>
        {metadataSaved ? "View saved draft" : <X size={16} />}
      </button>
    </div>
    <div className={`media-dropzone software-dropzone ${dragging ? "is-dragging" : ""}`}
      onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); add(event.dataTransfer.files); }}>
      <span className="media-upload-icon"><CloudUpload aria-hidden="true" size={23} /></span>
      <div><h3>Drop a customer ZIP here</h3><p>Original files and folder paths are preserved.</p></div>
      <button type="button" className="media-button" disabled={busy} onClick={() => fileInput.current?.click()}>Choose ZIP</button>
      <input ref={fileInput} type="file" accept=".zip,application/zip" className="sr-only" tabIndex={-1} aria-label="Customer ZIP" disabled={busy}
        onChange={event => { if (event.target.files) add(event.target.files); event.target.value = ""; }} />
    </div>
    {items.map(item => <div key={item.key} className="software-queue-row">
      <div className="software-line"><strong>{item.file.name}</strong><small>{formatBytes(item.file.size)}</small></div>
      <div className="software-line"><span aria-live="polite">{item.status}</span>
        {!busy && !item.done && <div className="media-actions">
          {item.reserved && item.status === "Failed" && <button type="button" className="media-button" onClick={() => void discard(item, true)}>Reset upload session</button>}
          <button type="button" className="media-button" onClick={() => void discard(item)}>Remove</button>
        </div>}
      </div>
      {item.status !== "Queued" && <progress max={item.file.size} value={item.loaded} aria-label={`${item.status === "Calculating source SHA-256" ? "Checksum" : "Upload"} progress for ${item.file.name}`} />}
      {item.error && <p role="alert" className="media-inline-error">{item.error}</p>}
    </div>)}
    <fieldset disabled={busy || metadataSaved}>
      <div className="software-fields">
        <label>Version<input name="version" required placeholder="0.0.1" defaultValue={release?.version} /></label>
        <label>Channel<select name="channel" defaultValue={release?.channel || "prerelease"}><option value="prerelease">Pre-release</option><option value="stable">Stable</option></select></label>
        <label className="wide">Release notes<textarea name="release_notes" rows={2} defaultValue={release?.release_notes || ""} /></label>
      </div>
    </fieldset>
    <details className="software-advanced"><summary><Settings2 size={15} />Advanced</summary>
      <div className="software-fields"><label>Compatibility<input name="compatibility" disabled={metadataSaved || busy} defaultValue={release?.compatibility || ""} /></label>
        <label>Source reference<input name="source_ref" disabled={metadataSaved || busy} defaultValue={release?.source_ref || ""} /></label></div>
      {items.map(item => <fieldset className="software-variant" key={item.key} disabled={busy || item.reserved}>
        <legend>{item.file.name}</legend>
        <div className="software-fields">
          <label>Variant<input value={item.variant} placeholder="Source ZIP" onChange={event => patch(item.key, { variant: event.target.value })} /></label>
          <label>Platform<input value={item.platform} placeholder="e.g. macOS" onChange={event => patch(item.key, { platform: event.target.value })} /></label>
          <label>Architecture<input value={item.architecture} placeholder="e.g. arm64" onChange={event => patch(item.key, { architecture: event.target.value })} /></label>
        </div>
        {!existingPrimary && <label className="software-check"><input type="radio" name="primary" checked={primary === item.key} disabled={metadataSaved} onChange={() => setPrimary(item.key)} />Primary download</label>}
      </fieldset>)}
      <button type="button" className="media-button" disabled={busy} onClick={() => fileInput.current?.click()}><Plus size={14} />Add another file</button>
    </details>
    <Problem error={error} />
    <div className="media-actions"><button type="submit" formNoValidate={reviewHistory} disabled={busy} className="button button-primary">
      {reviewHistory ? "Review release history" : operation === "resetting" ? "Clearing upload…" : busy ? "Saving draft…" : metadataSaved ? "Retry" : "Save draft"}
    </button>{operation === "saving" && <button type="button" className="media-button" onClick={() => controller.current?.abort()}>Pause upload</button>}</div>
  </form>;
}
