"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CloudUpload,
  Grid2X2,
  MoreHorizontal,
  Trash2,
  List,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { mediaRequest } from "@/components/media/client";
import type { PhotographyCatalog, PhotographyList, PhotographyView } from "@/lib/photography/types";
import { PhotographyEditor } from "./editor";
import { PhotographyTrashActions, usePhotographyTrash } from "./trash";
import { captureLabel, readSort, saveSort, sortLabels } from "./sorting";
import { ThumbnailImage } from "./thumbnail";
import { BulkEditor } from "./bulk-editor";
import { reviewIssues } from "./review";

export function PhotographyNav({ current }: { current: "library" | "upload" | "albums" }) {
  return (
    <nav className="photo-navigation" aria-label="Photography navigation">
      <Link
        href="/photography"
        className={current === "library" ? "active" : ""}
        aria-current={current === "library" ? "page" : undefined}
      >
        Library
      </Link>
      <Link
        href="/photography/upload"
        className={current === "upload" ? "active" : ""}
        aria-current={current === "upload" ? "page" : undefined}
      >
        Import
      </Link>
      <Link
        href="/photography/albums"
        className={current === "albums" ? "active" : ""}
        aria-current={current === "albums" ? "page" : undefined}
      >
        Albums
      </Link>
      <PhotographyTrashActions />
    </nav>
  );
}
export function PhotographyThumbnail({ item }: { item: PhotographyView }) {
  return (
    <div className="photo-thumbnail">
      <ThumbnailImage item={item} />
      <span className="photo-type-mark">{item.media_type === "video" ? "VIDEO" : "PHOTO"}</span>
      {item.featured && <span className="photo-featured-mark">Featured</span>}
    </div>
  );
}
const emptyFilters = { attention: "", q: "", tag: "", album: "", camera: "", year: "", type: "", status: "" };
const subscribeSort = () => () => {};
const serverSort = () => "taken";

function pageUrl(filters: typeof emptyFilters, sort: string, page: number) {
  const query = new URLSearchParams({
    ...filters,
    sort,
    year: /^\d{4}$/.test(filters.year) ? filters.year : "",
    page: String(page),
    pageSize: "36",
  });
  return `/api/photography?${query}`;
}

function IssueBadges({ item, edit }: { item: PhotographyView; edit: (tab: string) => void }) {
  const issues = reviewIssues.filter(({ missing }) => missing(item));
  if (!issues.length) return null;
  return (
    <div className="photo-issues">
      <span>Missing</span>
      {issues.map(({ key, label, tab }) => (
        <button
          key={key}
          type="button"
          className={tab === "camera" ? "optional" : ""}
          title={tab === "camera" ? "Optional equipment detail" : `Missing ${label}`}
          aria-label={`Missing ${label === "GPS" ? label : label.toLowerCase()} · ${item.original_filename}`}
          onClick={() => edit(tab)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ItemActions({ item, edit }: { item: PhotographyView; edit: () => void }) {
  const { canDelete, requestDelete } = usePhotographyTrash();
  if (!canDelete) return null;
  return (
    <details
      className="media-context"
      name="photo-actions"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary className="icon-button" aria-label={`Actions for ${item.original_filename}`}>
        <MoreHorizontal size={17} />
      </summary>
      <div className="media-context-menu">
        <button type="button" onClick={edit}>
          Edit details
        </button>
        <button type="button" disabled={item.storage_status !== "ready"} onClick={() => requestDelete(item)}>
          <Trash2 size={13} />
          Delete…
        </button>
      </div>
    </details>
  );
}

export function PhotographyLibrary() {
  const { revision, canDelete } = usePhotographyTrash();
  const storedSort = useSyncExternalStore(subscribeSort, readSort, serverSort);
  const [chosenSort, setChosenSort] = useState<string>();
  const sort = chosenSort ?? storedSort;
  const [filters, setFilters] = useState(emptyFilters);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [fit, setFit] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PhotographyList | null>(null);
  const [catalog, setCatalog] = useState<PhotographyCatalog>({ tags: [], albums: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [editor, setEditor] = useState<{ id: string; tab: string } | null>(null);
  function edit(id: string, tab = "details") {
    setEditor({ id, tab });
  }
  const [bulkOpen, setBulkOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void mediaRequest<PhotographyCatalog>("/api/photography/catalog", { signal: controller.signal })
      .then((catalog) => {
        if (!controller.signal.aborted && catalog) setCatalog(catalog);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [refresh, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        setLoading(true);
        setError("");
        void mediaRequest<PhotographyList>(pageUrl(filters, sort, page), { signal: controller.signal })
          .then((result) => {
            if (controller.signal.aborted) return;
            if (!result) throw new Error("Reload to refresh the library.");
            changeSelection([]);
            setData(result);
            const last = Math.max(1, Math.ceil(result.count / result.pageSize));
            if (page > last) setPage(last);
          })
          .catch((reason: unknown) => {
            if (!controller.signal.aborted) {
              changeSelection([]);
              setData(null);
              setError(reason instanceof Error ? reason.message : "The photography library could not be loaded.");
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      filters.q || filters.camera ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, sort, page, refresh, revision]);

  function changeSelection(ids: string[]) {
    setSelected(ids);
    setBulkOpen(false);
  }
  function queryChanged() {
    setPage(1);
    setLoading(true);
    changeSelection([]);
  }
  function filter(key: keyof typeof filters, value: string) {
    setFilters((values) => ({ ...values, [key]: value }));
    queryChanged();
  }
  function clearFilters() {
    setFilters({ ...emptyFilters });
    queryChanged();
  }
  function toggle(id: string) {
    changeSelection(selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id]);
  }
  async function cleanup() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await mediaRequest<{ cleaned: number; failed: number }>("/api/photography/cleanup", { method: "POST", body: "{}" });
      setNotice(
        `${result.cleaned} abandoned upload sessions cleaned.${result.failed ? ` ${result.failed} need another cleanup attempt.` : ""}`,
      );
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Cleanup could not be completed.");
    } finally {
      setBusy(false);
    }
  }
  const items = data?.items || [];
  const totalPages = Math.max(1, Math.ceil((data?.count || 0) / (data?.pageSize || 36)));
  const hasFilters = Object.values(filters).some(Boolean);
  return (
    <div className="photo-workspace">
      <div className="page-heading">
        <div>
          <span className="eyebrow">A LIFE THROUGH THE LENS</span>
          <h1>
            Photography<span className="accent-text">.</span>
          </h1>
          <p>Collect your moments. Shape their stories. Share when you’re ready.</p>
        </div>
        <div className="photo-actions">
          <span className="photo-workspace-mark">
            <Camera size={16} />
            Your private collection
          </span>
          <Link className="button button-primary" href="/photography/upload">
            <Plus size={16} />
            Import photography
          </Link>
        </div>
      </div>
      <PhotographyNav current="library" />
      {error && (
        <div className="media-error" role="alert">
          <div>
            <strong>Photography needs your attention.</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="media-button" onClick={() => setRefresh((value) => value + 1)}>
            <RefreshCw size={13} />
            Retry
          </button>
        </div>
      )}
      {notice && (
        <p className="photo-notice" role="status">
          {notice}
        </p>
      )}
      <section className="photo-library panel">
        <div className="photo-library-toolbar" inert={busy}>
          <label className="photo-search">
            <Search size={17} />
            <input
              type="search"
              placeholder="Search filenames, titles, places…"
              aria-label="Search photography"
              maxLength={100}
              value={filters.q}
              onChange={(event) => filter("q", event.target.value)}
            />
          </label>
          <select aria-label="Filter by album" value={filters.album} onChange={(event) => filter("album", event.target.value)}>
            <option value="">All albums</option>
            {catalog.albums.map((album) => (
              <option value={album.id} key={album.id}>
                {album.title}
              </option>
            ))}
          </select>
          <select aria-label="Filter by status" value={filters.status} onChange={(event) => filter("status", event.target.value)}>
            <option value="">Any status</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
          </select>
          <select aria-label="Needs attention" value={filters.attention} onChange={(event) => filter("attention", event.target.value)}>
            <option value="">Needs attention</option>
            {reviewIssues.map(({ key, label }) => (
              <option key={key} value={key}>
                Missing {label === "GPS" ? label : label.toLowerCase()}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`media-button ${advanced ? "active" : ""}`}
            aria-expanded={advanced}
            aria-controls="photo-extra-filters"
            onClick={() => setAdvanced(!advanced)}
          >
            <SlidersHorizontal size={14} />
            Filters{hasFilters && <span className="photo-dirty-dot" />}
          </button>
          <div className="media-view-toggle">
            <button
              type="button"
              className={view === "grid" ? "active" : ""}
              aria-pressed={view === "grid"}
              aria-label="Grid view"
              onClick={() => setView("grid")}
            >
              <Grid2X2 size={16} />
            </button>
            <button
              type="button"
              className={view === "list" ? "active" : ""}
              aria-pressed={view === "list"}
              aria-label="List view"
              onClick={() => setView("list")}
            >
              <List size={17} />
            </button>
          </div>
        </div>
        {advanced && (
          <div className="photo-extra-filters" id="photo-extra-filters" inert={busy}>
            <label className="photo-field">
              Tag
              <select value={filters.tag} onChange={(event) => filter("tag", event.target.value)}>
                <option value="">All tags</option>
                {catalog.tags.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="photo-field">
              Camera
              <input
                placeholder="Make or model"
                value={filters.camera}
                maxLength={100}
                onChange={(event) => filter("camera", event.target.value)}
              />
            </label>
            <label className="photo-field">
              Capture year
              <input
                type="number"
                placeholder="Any year"
                min={1800}
                max={9999}
                value={filters.year}
                onChange={(event) => filter("year", event.target.value)}
              />
            </label>
            <label className="photo-field">
              Media type
              <select value={filters.type} onChange={(event) => filter("type", event.target.value)}>
                <option value="">Photos & videos</option>
                <option value="photo">Photos</option>
                <option value="video">Videos</option>
              </select>
            </label>
            <button type="button" className="photo-text-button" onClick={clearFilters}>
              Clear filters
            </button>
          </div>
        )}
        <div className="photo-results-bar" inert={busy}>
          <label className="photo-checkbox">
            <input
              type="checkbox"
              aria-label="Select all on current page"
              checked={Boolean(items.length && items.every((item) => selected.includes(item.id)))}
              disabled={loading || !items.length}
              onChange={(event) => changeSelection(event.target.checked ? items.map((item) => item.id) : [])}
            />
            <span>
              {selected.length
                ? `${selected.length} selected · Current page only`
                : `${(data?.count || 0).toLocaleString()} ${data?.count === 1 ? "item" : "items"}${hasFilters ? " matching filters" : " in your collection"}`}
            </span>
          </label>
          <div className="photo-actions">
            {selected.length > 0 && (
              <button type="button" className="media-button" onClick={() => setBulkOpen(!bulkOpen)}>
                Edit selected
              </button>
            )}
            {view === "grid" && (
              <div role="group" className="media-view-toggle photo-fit" aria-label="Thumbnail framing">
                <button type="button" className={fit ? "active" : ""} aria-pressed={fit} onClick={() => setFit(true)}>
                  Fit
                </button>
                <button type="button" className={!fit ? "active" : ""} aria-pressed={!fit} onClick={() => setFit(false)}>
                  Fill
                </button>
              </div>
            )}
            <label className="photo-sort">
              Sort
              <select
                aria-label="Sort photography"
                value={sort}
                onChange={(event) => {
                  const next = event.target.value;
                  setChosenSort(next);
                  saveSort(next);
                  queryChanged();
                }}
              >
                {Object.entries(sortLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="icon-button"
              aria-label="Refresh photography"
              disabled={loading}
              onClick={() => setRefresh((value) => value + 1)}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>
        {bulkOpen && selected.length > 0 && (
          <BulkEditor
            items={items.filter((item) => selected.includes(item.id))}
            catalog={catalog}
            busy={busy}
            setBusy={setBusy}
            onClose={() => setBulkOpen(false)}
            onTagsChanged={(tags) => setCatalog({ ...catalog, tags })}
            onSaved={(count) => {
              setNotice(`Updated ${count} selected ${count === 1 ? "item" : "items"}.`);
              changeSelection([]);
              setRefresh((value) => value + 1);
            }}
          />
        )}
        <div className={loading && data ? "photo-loading-results" : ""} aria-busy={loading} inert={busy || (loading && !!data)}>
          {view === "grid" && items.length > 0 && (
            <div className={fit ? "photo-grid photo-contain" : "photo-grid"}>
              {items.map((item) => (
                <article className={`photo-card ${selected.includes(item.id) ? "selected" : ""}`} key={item.id}>
                  <div className="photo-card-image">
                    <PhotographyThumbnail item={item} />
                    <button
                      className="photo-preview-button"
                      type="button"
                      aria-label={`Edit ${item.title || item.original_filename}`}
                      onClick={() => edit(item.id)}
                    />
                    <label className="photo-card-select">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.title || item.original_filename}`}
                        checked={selected.includes(item.id)}
                        onChange={() => toggle(item.id)}
                      />
                    </label>
                    <span className={`photo-state ${item.status}`}>{item.status}</span>
                  </div>
                  <div className="photo-card-copy">
                    <div className="media-card-title">
                      <button type="button" onClick={() => edit(item.id)} title={item.title || item.original_filename}>
                        {item.title || item.original_filename}
                      </button>
                      <ItemActions item={item} edit={() => edit(item.id)} />
                    </div>
                    <p>{item.location_name || item.camera_model || "Add details to tell its story"}</p>
                    <IssueBadges item={item} edit={(tab) => edit(item.id, tab)} />
                    <div className="photo-card-meta">
                      <span>{captureLabel(item)}</span>
                      <span>
                        {item.tags.length
                          ? `${item.tags.length} tag${item.tags.length === 1 ? "" : "s"}`
                          : item.storage_status !== "ready"
                            ? item.storage_status
                            : ""}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
          {view === "list" && items.length > 0 && (
            <div className="media-table-scroll">
              <table className="media-table photo-table">
                <thead>
                  <tr>
                    <th>Select</th>
                    <th>Photograph</th>
                    <th>Capture date</th>
                    <th>Camera</th>
                    <th>Location</th>
                    <th>Status</th>
                    {canDelete && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.title || item.original_filename}`}
                          checked={selected.includes(item.id)}
                          onChange={() => toggle(item.id)}
                        />
                      </td>
                      <td>
                        <div className="photo-list-item">
                          <PhotographyThumbnail item={item} />
                          <button type="button" className="media-file-name" onClick={() => edit(item.id)}>
                            <span>
                              <strong>{item.title || item.original_filename}</strong>
                              <small>
                                {item.original_filename} · {item.media_type}
                              </small>
                            </span>
                          </button>
                        </div>
                        <IssueBadges item={item} edit={(tab) => edit(item.id, tab)} />
                      </td>
                      <td>{captureLabel(item)}</td>
                      <td>{[item.camera_make, item.camera_model].filter(Boolean).join(" ") || "—"}</td>
                      <td>{item.location_name || "—"}</td>
                      <td>
                        <span className={`photo-state ${item.status}`}>{item.status}</span>
                      </td>
                      {canDelete && (
                        <td>
                          <ItemActions item={item} edit={() => edit(item.id)} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!items.length && !loading && !error && (
            <div className="photo-empty">
              <span className="photo-empty-icon">
                <Camera size={40} strokeWidth={1.1} />
              </span>
              <span className="eyebrow">{hasFilters ? "REFINE YOUR VIEW" : "EVERY FRAME HAS A STORY"}</span>
              <h2>{hasFilters ? "No photographs found." : "Your collection starts here."}</h2>
              <p>
                {hasFilters
                  ? "Try another search, tag or album to find your photographs."
                  : "Import photographs and timelapse videos. Capture details come along; the story is yours to add."}
              </p>
              {hasFilters ? (
                <button type="button" className="media-button" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : (
                <Link className="button button-primary" href="/photography/upload">
                  <CloudUpload size={15} />
                  Import your first photographs
                </Link>
              )}
            </div>
          )}
          {loading && !data && (
            <div className="media-loading" role="status">
              <LoaderCircle className="spin" size={22} />
              Opening your collection…
            </div>
          )}
        </div>
        <div className="media-pagination" inert={busy}>
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="photo-actions">
            <button
              type="button"
              className="media-button"
              disabled={loading || page <= 1}
              onClick={() => {
                setPage(page - 1);
                changeSelection([]);
              }}
            >
              <ArrowLeft size={14} />
              Previous
            </button>
            <button
              type="button"
              className="media-button"
              disabled={loading || page >= totalPages}
              onClick={() => {
                setPage(page + 1);
                changeSelection([]);
              }}
            >
              Next
              <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </section>
      <div className="photo-maintenance">
        <p>
          <ShieldCheck size={14} />
          Private originals. Drafts stay private until you publish.
        </p>
        {canDelete && (
          <button type="button" className="photo-text-button" disabled={busy} onClick={() => void cleanup()}>
            <RefreshCw size={12} />
            Clean up abandoned uploads
          </button>
        )}
      </div>
      {editor && (
        <PhotographyEditor
          items={items}
          initialId={editor.id}
          initialTab={editor.tab}
          review={{
            page,
            onPage: setPage,
            load: (number) => mediaRequest<PhotographyList>(pageUrl(filters, sort, number)),
          }}
          onClose={() => {
            setEditor(null);
            setRefresh((value) => value + 1);
          }}
          onSaved={(item) =>
            setData((value) => (value ? { ...value, items: value.items.map((entry) => (entry.id === item.id ? item : entry)) } : value))
          }
        />
      )}
    </div>
  );
}
