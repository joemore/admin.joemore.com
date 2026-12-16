import { Check, LoaderCircle, X } from "lucide-react";
import { useState } from "react";
import { mediaRequest } from "@/components/media/client";
import type { PhotographyCatalog, PhotographyMetadata, PhotographyView } from "@/lib/photography/types";
import { bulkFields, bulkPreview } from "./bulk-preview";
import { TagSelect } from "./tag-select";

type Props = {
  items: PhotographyView[];
  catalog: PhotographyCatalog;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
  onTagsChanged: (tags: PhotographyCatalog["tags"]) => void;
  onSaved: (count: number) => void;
};

export function BulkEditor({ items, catalog, busy, setBusy, onClose, onTagsChanged, onSaved }: Props) {
  const [tags, setTags] = useState<string[]>([]);
  const [albums, setAlbums] = useState<string[]>([]);
  const [fields, setFields] = useState<Partial<PhotographyMetadata>>({});
  const [overwrite, setOverwrite] = useState(false);
  const [error, setError] = useState("");
  const metadata = Object.fromEntries(
    Object.entries(fields).flatMap(([key, value]) => {
      const next = typeof value === "string" ? value.trim() : value;
      return next === undefined || next === "" ? [] : [[key, next]];
    }),
  );
  const rows = items.map((item) => ({ item, ...bulkPreview(item, metadata, overwrite, tags, albums) }));
  const changes = rows.filter((row) => row.additions.length || row.replacements.length).length;
  const ready = items.every((item) => item.storage_status === "ready");
  async function save() {
    setBusy(true);
    setError("");
    try {
      const { updated } = await mediaRequest<{ updated: number }>("/api/photography/bulk", {
        method: "POST",
        body: JSON.stringify({
          ids: items.map((item) => item.id),
          expected_versions: Object.fromEntries(items.map((item) => [item.id, item.updated_at])),
          metadata,
          overwrite,
          tag_ids: tags,
          album_ids: albums,
        }),
      });
      onSaved(updated);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Bulk changes could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="photo-bulk-panel" disabled={busy}>
      <div className="photo-bulk-heading">
        <div>
          <h3>Edit {items.length} selected · Current page only</h3>
          <p>Leave a field blank to keep existing values. Tags and albums are added to existing assignments.</p>
        </div>
        <button type="button" className="icon-button" aria-label="Close bulk editor" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <label className="photo-field photo-fill-mode">
        Place and equipment
        <select value={overwrite ? "overwrite" : "fill"} onChange={(event) => setOverwrite(event.target.value === "overwrite")}>
          <option value="fill">Fill blanks only</option>
          <option value="overwrite">Overwrite populated fields</option>
        </select>
      </label>
      <div className="photo-field-grid">
        {bulkFields.map(([key, label, limit]) => (
          <label className="photo-field" key={key}>
            {label}
            <input
              value={fields[key] || ""}
              maxLength={limit}
              placeholder="Keep existing"
              onChange={(event) => setFields({ ...fields, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <p className="photo-help">These two controls apply to all selected items, including populated fields.</p>
      <div className="photo-field-grid">
        <label className="photo-field">
          Featured
          <select
            value={fields.featured === undefined ? "" : fields.featured ? "yes" : "no"}
            onChange={(event) => setFields({ ...fields, featured: event.target.value ? event.target.value === "yes" : undefined })}
          >
            <option value="">Unchanged</option>
            <option value="yes">Featured</option>
            <option value="no">Not featured</option>
          </select>
        </label>
        <label className="photo-field">
          Location visibility
          <select
            value={fields.location_visibility ?? ""}
            onChange={(event) =>
              setFields({
                ...fields,
                location_visibility: (event.target.value as PhotographyMetadata["location_visibility"]) || undefined,
              })
            }
          >
            <option value="">Unchanged</option>
            <option value="hidden">Hidden</option>
            <option value="approximate">Approximate</option>
            <option value="exact">Exact</option>
          </select>
        </label>
      </div>
      <div className="photo-bulk-columns">
        <div>
          <label className="photo-field">Add tags</label>
          <TagSelect tags={catalog.tags} selected={tags} onChange={setTags} onTagsChanged={onTagsChanged} />
        </div>
        <fieldset className="photo-album-options">
          <legend>Add to albums</legend>
          {catalog.albums.map((album) => (
            <label className="photo-checkbox" key={album.id}>
              <input
                type="checkbox"
                checked={albums.includes(album.id)}
                onChange={(event) => setAlbums(event.target.checked ? [...albums, album.id] : albums.filter((id) => id !== album.id))}
              />
              {album.title}
            </label>
          ))}
          {!catalog.albums.length && <p className="photo-help">No albums created yet.</p>}
        </fieldset>
      </div>
      <p className="photo-field" role="status">
        Preview · {changes} of {items.length} will change
      </p>
      <div className="media-table-scroll photo-bulk-preview">
        <table className="media-table" aria-label="Bulk edit preview">
          <thead>
            <tr>
              <th>Filename</th>
              <th>Add or fill</th>
              <th>Skip</th>
              <th>Overwrite</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, additions, skips, replacements }) => (
              <tr key={item.id}>
                <td>{item.original_filename}</td>
                <td>{additions.join(", ") || "—"}</td>
                <td>{skips.join(", ") || "—"}</td>
                <td>{replacements.length ? <strong className="photo-dirty">{replacements.join(", ")}</strong> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!ready && (
        <p className="photo-error" role="alert">
          Some items are busy. Select ready items only.
        </p>
      )}
      {error && (
        <p className="photo-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="button button-primary" disabled={busy || !changes || !ready} onClick={() => void save()}>
        {busy ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} Apply to selected
      </button>
    </fieldset>
  );
}
