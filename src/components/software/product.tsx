"use client";

import { useState } from "react";
import { Download, FileArchive, Plus } from "lucide-react";
import { formatBytes, formatDate } from "@/components/media/client";
import { Badge } from "@/components/ui/badge";
import type { ProductDetail, ReleaseRow, SoftwareFileView } from "@/lib/software/types";
import { ProductForm } from "./product-form";
import { ReleaseEditor } from "./release-editor";
import { BackToLibrary, Cover, errorText, Problem, productTypes, save, StorageSetup, useCatalogue } from "./shared";

type CatalogueDetail = ProductDetail & { storage_setup?: string[] };

function awaitingVerification(detail: CatalogueDetail) {
  return detail.files.some(file => file.upload_state === "verifying" || file.upload_state === "completing");
}

export function SoftwareProduct({ id }: { id: string }) {
  const { data, error, refresh } = useCatalogue<CatalogueDetail>(`/api/software/products/${encodeURIComponent(id)}`, awaitingVerification);
  const [tab, setTab] = useState<"releases" | "details">("releases");
  const [editor, setEditor] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const product = data?.product;
  const current = data?.releases.find(release => release.id === product?.current_stable_release_id);
  const editedRelease = data?.releases.find(release => release.id === editor);

  function showEditor(key: string) {
    setTab("releases"); setEditor(key); setNotice(""); setActionError("");
  }
  function done(message: string) {
    setEditor(null); setNotice(message); setActionError(""); refresh();
  }
  async function action(path: string, payload: object, message: string) {
    if (busy) return;
    setBusy(true); setActionError(""); setNotice("");
    try { await save(path, payload); done(message); }
    catch (reason) { setActionError(errorText(reason)); refresh(); }
    finally { setBusy(false); }
  }
  function releaseAction(release: ReleaseRow, operation: "publish" | "make_current" | "withdraw", message: string) {
    return action(`/api/software/releases/${release.id}`, {
      action: operation, expected_updated_at: release.updated_at,
      expected_current_id: product?.current_stable_release_id ?? null,
    }, message);
  }
  function fileAction(file: SoftwareFileView, operation: "verify" | "complete" | "abort") {
    const message = { verify: "Verification requested.", complete: "Upload completion requested.", abort: "Draft file removed." }[operation];
    return action(`/api/software/files/${file.id}/${operation}`, {}, message);
  }

  return <section className="software-page">
    <BackToLibrary />
    <Problem error={error} retry={refresh} />
    {!data && !error && <p className="software-empty" role="status">Loading product…</p>}
    {data && product && <>
      <div className="page-heading software-product-heading">
        <Cover key={product.cover_url} url={product.cover_url} large />
        <div className="software-title"><span className="software-kind">{productTypes[product.product_type]}</span>
          <h1>{product.title}</h1><div className="software-line">
            <span>{current ? `Current stable · ${current.version}` : "No stable release"}</span>
            {product.archived && <Badge>Archived</Badge>}
          </div>
        </div>
        <button className="button button-primary" type="button" disabled={Boolean(editor || busy || product.archived)} onClick={() => showEditor("new")}><Plus size={16} />Add release</button>
      </div>
      <nav className="media-tab-bar" aria-label="Product sections">
        <button className={tab === "releases" ? "active" : ""} aria-current={tab === "releases" ? "page" : undefined} onClick={() => setTab("releases")}>Releases</button>
        <button className={tab === "details" ? "active" : ""} disabled={Boolean(editor || busy)} aria-current={tab === "details" ? "page" : undefined} onClick={() => setTab("details")}>Details</button>
      </nav>
      <StorageSetup steps={data.storage_setup} />
      <Problem error={actionError} retry={refresh} />
      {notice && <p className="media-notice" role="status">{notice}</p>}
      {tab === "details" && <ProductForm key={product.updated_at} product={product} onSaved={() => done("Product details saved.")} />}
      {tab === "releases" && <>
        {editor && <ReleaseEditor key={editor} productId={product.id} release={editedRelease}
          existingFiles={data.files.filter(file => file.release_id === editor)} onSaved={done} onClose={() => { setEditor(null); refresh(); }} />}
        {!editor && data.releases.length === 0 && <div className="panel software-empty"><h2>No releases yet</h2><p>Add a release to upload the first customer ZIP.</p></div>}
        {!editor && data.releases.map(release => {
          const files = data.files.filter(file => file.release_id === release.id);
          const allVerified = files.length > 0 && files.every(file => file.upload_state === "verified") && files.filter(file => file.is_primary).length === 1;
          const isCurrent = release.id === current?.id;
          return <article className="panel software-release" key={release.id}>
            <div className="software-release-heading"><h2>{release.version}</h2>
              <Badge tone={release.state === "draft" ? "warning" : "neutral"}>{release.state}</Badge>
              <span>{release.channel === "stable" ? "Stable" : "Pre-release"}</span>
              {isCurrent && <Badge tone="success">Current stable</Badge>}
              <time dateTime={release.published_at || release.created_at}>{formatDate(release.published_at || release.created_at)}</time>
            </div>
            {release.release_notes && <p className="software-notes">{release.release_notes}</p>}
            <ul className="software-file-list">{files.map(file => <li key={file.id}>
              <FileArchive size={18} className="software-file-icon" />
              <div className="software-file-info"><strong>{file.display_filename}</strong>
                <div>{[formatBytes(file.size_bytes), file.is_primary ? "Primary" : null, file.variant, file.platform, file.architecture, file.upload_state.replaceAll("_", " ")].filter(Boolean).join(" · ")}</div>
                {file.error_message && <p className="media-inline-error">{file.error_message}</p>}
                {file.sha256 && <details className="software-hash"><summary>SHA-256</summary><code>{file.sha256}</code></details>}
              </div>
              <div className="media-actions">
                {file.upload_state === "verified" && <a href={`/api/software/files/${file.id}/download`} className="media-button"><Download size={13} />Test download</a>}
                {release.state === "draft" && <>
                  {(file.upload_state === "pending" || file.upload_state === "completing") && <button disabled={busy} className="media-button" onClick={() => void fileAction(file, "complete")}>Retry completion</button>}
                  {["uploaded", "verifying", "verification_failed"].includes(file.upload_state) && <button disabled={busy} className="media-button" onClick={() => void fileAction(file, "verify")}>Retry verification</button>}
                  <button disabled={busy} className="media-button" onClick={() => void fileAction(file, "abort")}>{file.upload_state === "pending" ? "Cancel upload" : "Remove draft file"}</button>
                </>}
              </div>
            </li>)}</ul>
            {(release.compatibility || release.source_ref) && <details className="software-advanced"><summary>Advanced</summary>
              {release.compatibility && <p>Compatibility · {release.compatibility}</p>}{release.source_ref && <p>Source reference · {release.source_ref}</p>}
            </details>}
            <div className="media-actions software-release-actions">
              {release.state === "draft" && <>
                <button className="media-button" disabled={busy || product.archived} onClick={() => showEditor(release.id)}>Edit draft</button>
                <button className="media-button" disabled={busy || !allVerified || product.archived} onClick={() => void releaseAction(release, "publish", `Published ${release.version}.`)}>Publish</button>
              </>}
              {release.state === "published" && <>
                {release.channel === "stable" && !isCurrent && <button disabled={busy || product.archived} className="media-button" onClick={() => void releaseAction(release, "make_current", `Current stable is now ${release.version}.`)}>Make current stable</button>}
                <button className="media-button" disabled={busy} onClick={() => void releaseAction(release, "withdraw", `Withdrew ${release.version}.`)}>{isCurrent ? "Withdraw and clear current stable" : "Withdraw"}</button>
              </>}
            </div>
          </article>;
        })}
      </>}
    </>}
  </section>;
}
