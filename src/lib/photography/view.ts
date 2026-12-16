import { publicUrl } from "../media/keys";
import { MediaError } from "../media/types";
import { safePhotographyKey } from "./object-keys";
import type { PhotographyItem, PhotographyMetadata, PhotographyView } from "./types";
import { metadataDefaults } from "./validation";

type ViewSettings = {
  sign: (key: string) => Promise<string>;
  publicBaseUrl: string;
  active: boolean;
} & Pick<PhotographyView, "tags" | "album_ids">;

const metadataFields = Object.keys(metadataDefaults) as Array<keyof PhotographyMetadata>;

/** Explicit projection. A future database recovery field cannot leak through a row spread. */
export async function buildPhotographyView(row: PhotographyItem, settings: ViewSettings): Promise<PhotographyView> {
  if (row.trashed_at) throw new MediaError("Photograph not found.", 404);
  const available = ["ready", "publishing", "unpublishing"].includes(row.storage_status);
  const { sign, active, tags, album_ids } = settings;
  const [thumbnail_url, preview_url, poster_url] = await Promise.all([
    available && safePhotographyKey(row, "thumbnail", row.thumbnail_key) ? sign(row.thumbnail_key) : null,
    active && available && safePhotographyKey(row, "preview", row.preview_key) ? sign(row.preview_key) : null,
    active && available && row.poster_key && safePhotographyKey(row, "poster", row.poster_key) ? sign(row.poster_key) : null,
  ]);
  const metadata = Object.fromEntries(metadataFields.map((key) => [key, row[key]])) as PhotographyMetadata;
  return {
    ...metadata, thumbnail_url, preview_url, poster_url, tags, album_ids,
    id: row.id, media_asset_id: row.media_asset_id, media_type: row.media_type,
    original_filename: row.original_filename, original_mime_type: row.original_mime_type,
    original_size: row.original_size, original_has_gps: row.original_has_gps, original_gps_reviewed: row.original_gps_reviewed,
    preview_mime_type: row.preview_mime_type, preview_size: row.preview_size,
    thumbnail_size: row.thumbnail_size, poster_size: row.poster_size, fingerprint: row.fingerprint,
    public_key: row.public_key, public_thumbnail_key: row.public_thumbnail_key, public_poster_key: row.public_poster_key,
    public_url: row.status === "published" && row.public_key && safePhotographyKey(row, "public_preview", row.public_key)
      ? publicUrl(settings.publicBaseUrl, row.public_key) : null,
    status: row.status, storage_status: row.storage_status, upload_expires_at: row.upload_expires_at,
    error_message: row.error_message, published_at: row.published_at, uploaded_by: row.uploaded_by,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}
