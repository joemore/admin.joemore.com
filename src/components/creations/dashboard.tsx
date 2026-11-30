"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Database, History, Layers3, Pencil, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatBytes } from "@/components/media/client";
import type { CreationPage, CreationRow } from "@/lib/creations/types";
import { ExpiryEditor } from "./expiry-editor";
import { dateOptions, sceneName, timeRemaining } from "./time";

type Cursor = CreationPage["nextCursor"];
type LoadedPage = CreationPage & { activeOnOtherPages: number };

function isLive(row: CreationRow, now: number): row is CreationRow & { expiresAt: string } {
  return row.state === "ready" && row.expiresAt !== null && Date.parse(row.expiresAt) > now;
}

function Capacity({ data, active }: { data: LoadedPage; active: number }) {
  const { trackedCreations, maxCreations, reservedBytes, maxBytes } = data.summary;
  return (
    <div className="creation-capacity">
      <section className="panel">
        <h2><Layers3 size={16} /> Active creations</h2>
        <strong>{active.toLocaleString()}</strong>
        <p>{trackedCreations.toLocaleString()} of {maxCreations.toLocaleString()} creation slots reserved</p>
        <progress aria-label="Reserved creation slots" max={maxCreations} value={trackedCreations} />
      </section>
      <section className="panel">
        <h2><Database size={16} /> Delivery storage</h2>
        <strong>{formatBytes(reservedBytes, "iec")} <small>of {formatBytes(maxBytes, "iec")}</small></strong>
        <p title={`${maxBytes.toLocaleString()} bytes of capacity`}>{reservedBytes.toLocaleString()} delivery bytes reserved</p>
        <progress aria-label="Reserved delivery storage" max={maxBytes} value={reservedBytes} />
      </section>
    </div>
  );
}

export function CreationsDashboard({ canEdit }: { canEdit: boolean }) {
  const [cursors, setCursors] = useState<Cursor[]>([null]);
  const cursor = cursors[cursors.length - 1];
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<LoadedPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<(CreationRow & { expiresAt: string }) | null>(null);
  const [now, setNow] = useState(0);
  const [clock, setClock] = useState<{ instant: number; received: number } | null>(null);
  const [formatter] = useState(() => new Intl.DateTimeFormat(undefined, dateOptions));

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const search = cursor ? `?${new URLSearchParams(cursor)}` : "";
        const response = await fetch(`/api/creations${search}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
        });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setError(result.error ?? "Creations could not be loaded.");
          return;
        }
        const page: CreationPage = result;
        const instant = Date.parse(page.serverNow);
        const liveOnPage = page.rows.filter((row) => isLive(row, instant)).length;
        setData({ ...page, activeOnOtherPages: page.summary.activeCreations - liveOnPage });
        setNow(instant);
        setClock({ instant, received: Date.now() });
      } catch {
        if (!controller.signal.aborted) setError("Could not reach the creations dashboard. Please try again.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [cursor, revision]);

  useEffect(() => {
    if (!clock) return;
    const tick = () => setNow(clock.instant + Date.now() - clock.received);
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [clock]);

  function navigate(next: Cursor[]) {
    setData(null);
    setError("");
    setNotice("");
    setLoading(true);
    setEditing(null);
    setCursors(next);
    setRevision((value) => value + 1);
  }

  function saved(row: CreationRow, serverNow: string) {
    const instant = Date.parse(serverNow);
    setNow(instant);
    setClock({ instant, received: Date.now() });
    setData((current) => current && {
      ...current, rows: current.rows.map((item) => item.id === row.id ? row : item),
    });
    setEditing(null);
    setNotice(`Expiry updated for ${sceneName(row.sceneId)}.`);
  }

  return (
    <div className="creations-dashboard">
      <header className="page-heading">
        <div><h1>Creations</h1><p>Published scenes, pending creations, and delivery storage.</p></div>
        <button type="button" className="button creation-outline" onClick={() => navigate(cursors)} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {data && <Capacity data={data} active={data.activeOnOtherPages + data.rows.filter((row) => isLive(row, now)).length} />}
      <section className="panel creation-list" aria-labelledby="creation-list-heading" aria-busy={loading}>
        <header className="creation-list-heading">
          <h2 id="creation-list-heading">Tracked creations</h2>
          <span>Newest first</span>
        </header>
        {loading && <p className="creation-list-message" role="status">Loading creations…</p>}
        {error && <div className="creation-list-message">
          <p role="alert">{error}</p>
          <button type="button" className="button creation-outline" onClick={() => navigate(cursors)}>Try again</button>
        </div>}
        {data && data.rows.length === 0 && (
          <div className="creation-list-message">
            <h3>{cursor ? "No more creations on this page" : "No creations yet"}</h3>
            {!cursor && <p>Scenes appear here as soon as they enter staging.</p>}
          </div>
        )}
        {data && data.rows.length > 0 && (
          <>
            <div className="creation-grid creation-column-headings" aria-hidden="true">
              <span>Scene</span><span>Created</span><span>Expiry</span><span className="sr-only">Actions</span>
            </div>
            <ul className="creation-rows">
              {data.rows.map((row) => {
                const live = isLive(row, now);
                const remaining = row.expiresAt ? timeRemaining(row.expiresAt, now) : null;
                const status = row.state === "deleting" ? "Cleanup pending"
                  : !row.publishedAt ? "Awaiting publication" : live ? "Published" : "Expired";
                return (
                  <li className="creation-grid creation-row" key={row.id}>
                    <div className="creation-scene">
                      <h3>{sceneName(row.sceneId)}</h3>
                      <Badge tone={live ? "success" : row.state === "deleting" ? "warning" : "neutral"} dot>{status}</Badge>
                    </div>
                    <div className="creation-date">
                      <span className="creation-mobile-label">Created</span>
                      <time dateTime={row.stagedAt}>{formatter.format(Date.parse(row.stagedAt))}</time>
                    </div>
                    <div className="creation-date">
                      <span className="creation-mobile-label">Expiry</span>
                      {row.expiresAt ? <>
                        <time dateTime={row.expiresAt}>{formatter.format(Date.parse(row.expiresAt))}</time>
                        <span className="creation-remaining">{remaining === "Expired" ? remaining : `${remaining} remaining`}</span>
                      </> : <span className="creation-muted">{row.state === "deleting" ? "Awaiting publication" : "No deadline yet"}</span>}
                    </div>
                    {live && <div className="creation-actions">
                      <form method="post" action={`/api/creations/${row.id}/preview`} target="_blank" rel="noopener">
                        <button type="submit" className="creation-row-button" aria-label={`Open preview for ${sceneName(row.sceneId)} in a new tab`}>Open preview <ArrowUpRight size={13} /></button>
                      </form>
                      {canEdit && <button type="button" className="creation-row-button" onClick={() => setEditing(row)}
                        aria-label={`Edit expiry for ${sceneName(row.sceneId)}`}>Edit expiry <Pencil size={11} /></button>}
                    </div>}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {(!loading && (cursor || data?.nextCursor)) && (
          <nav className="creation-pagination" aria-label="Creation pages">
            <span>Page {cursors.length}</span>
            <button type="button" className="button creation-outline" disabled={!cursor}
              onClick={() => navigate(cursors.slice(0, -1))}><ChevronLeft size={14} /> Previous</button>
            <button type="button" className="button creation-outline" disabled={!data?.nextCursor}
              onClick={() => { if (data?.nextCursor) navigate([...cursors, data.nextCursor]); }}>Next <ChevronRight size={14} /></button>
          </nav>
        )}
      </section>
      <p className="creation-notice" role="status">{notice}</p>

      <section className="panel creation-history">
        <History size={17} />
        <div><h2>History</h2><p>Historical reporting will appear here.</p></div>
      </section>
      {editing && <ExpiryEditor key={editing.id} row={editing} now={now} onClose={() => setEditing(null)}
        onSaved={saved} onReload={() => navigate(cursors)} />}
    </div>
  );
}
