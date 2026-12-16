import type { PhotographyList, PhotographyMetadata, PhotographyView } from "@/lib/photography/types";

export const reviewIssues = [
  { key: "capture", label: "Capture time", tab: "details", missing: (item) => !item.capture_local && !item.date_taken },
  { key: "gps", label: "GPS", tab: "location", missing: (item) => item.latitude == null || item.longitude == null },
  { key: "alt", label: "Alt text", tab: "details", missing: (item) => !item.alt_text?.trim() },
  { key: "description", label: "Description", tab: "details", missing: (item) => !item.description?.trim() },
  { key: "camera", label: "Camera model", tab: "camera", missing: (item) => !item.camera_model?.trim() },
  { key: "lens", label: "Lens", tab: "camera", missing: (item) => !item.lens_model?.trim() },
] as const satisfies ReadonlyArray<{ key: string; label: string; tab: string; missing: (item: PhotographyMetadata) => boolean }>;

export function coordinates(input: string) {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s*,\s*|\s+)([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(input.trim());
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

const metadataKeys = [
  "title",
  "caption",
  "description",
  "alt_text",
  "date_taken",
  "capture_local",
  "capture_timezone",
  "camera_make",
  "camera_model",
  "lens_model",
  "aperture",
  "shutter_speed",
  "iso",
  "focal_length",
  "exposure_compensation",
  "camera_settings",
  "latitude",
  "longitude",
  "altitude",
  "location_name",
  "country",
  "region",
  "location_visibility",
  "featured",
  "allow_original_download",
  "display_order",
  "width",
  "height",
  "duration_ms",
  "orientation",
] as const satisfies ReadonlyArray<keyof PhotographyMetadata>;

export type Draft = { metadata: PhotographyMetadata; tag_ids: string[]; album_ids: string[]; gps_reviewed: boolean; settings: string };

export function itemDraft(item: PhotographyView): Draft {
  const metadata = Object.fromEntries(metadataKeys.map((key) => [key, item[key]])) as PhotographyMetadata;
  return {
    metadata,
    tag_ids: item.tags.map((tag) => tag.id),
    album_ids: item.album_ids,
    gps_reviewed: item.original_gps_reviewed,
    settings: JSON.stringify(item.camera_settings, null, 2),
  };
}

export function draftPatch(item: PhotographyView, draft: Draft) {
  const metadata: Partial<PhotographyMetadata> = Object.fromEntries(
    metadataKeys.filter((key) => key !== "camera_settings" && draft.metadata[key] !== item[key]).map((key) => [key, draft.metadata[key]]),
  );
  const before = itemDraft(item);
  if (draft.settings !== before.settings) {
    const settings = JSON.parse(draft.settings);
    if (!settings || typeof settings !== "object" || Array.isArray(settings))
      throw new Error("Additional camera settings must be a JSON object.");
    if (JSON.stringify(settings) !== JSON.stringify(item.camera_settings)) metadata.camera_settings = settings;
  }
  const changed = (a: string[], b: string[]) => a.length !== b.length || a.some((id) => !b.includes(id));
  return {
    expected_updated_at: item.updated_at,
    ...(Object.keys(metadata).length ? { metadata } : {}),
    ...(changed(draft.tag_ids, before.tag_ids) ? { tag_ids: draft.tag_ids } : {}),
    ...(changed(draft.album_ids, before.album_ids) ? { album_ids: draft.album_ids } : {}),
    ...(draft.gps_reviewed !== before.gps_reviewed ? { gps_reviewed: draft.gps_reviewed } : {}),
  };
}

export type ReviewPage = Pick<PhotographyList, "page" | "items">;
export type Review = { page: number; load: (page: number) => Promise<PhotographyList>; onPage: (page: number) => void };

// Use the successor's ID first. If saving removed the last row on the page,
// its successor can now occupy that very slot instead of starting the next page.
export async function nextMatch(current: ReviewPage, id: string, saved: Set<string>, load: Review["load"]) {
  const index = current.items.findIndex((item) => item.id === id);
  const successor = current.items[index + 1]?.id;
  const before = new Set(current.items.slice(0, index).map((row) => row.id));
  for (let page = current.page; ; page++) {
    const fresh = await load(page);
    let start = 0;
    if (page === current.page) {
      const known = fresh.items.findIndex((row) => row.id === successor);
      // Multiple earlier edits may have removed matches. Continue after the
      // last surviving predecessor instead of trusting an old row number.
      start = known >= 0 ? known : fresh.items.findLastIndex((row) => before.has(row.id) && !saved.has(row.id)) + 1;
    }
    const next = fresh.items.slice(start).find((item) => item.id !== id && !saved.has(item.id));
    if (next) return { page: fresh, id: next.id };
    if (page * fresh.pageSize >= fresh.count) return null;
  }
}
