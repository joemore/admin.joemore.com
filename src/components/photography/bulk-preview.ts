import type { PhotographyMetadata, PhotographyView } from "@/lib/photography/types";

export const bulkFields = [
  ["location_name", "Place", 240],
  ["region", "Region", 200],
  ["country", "Country", 100],
  ["camera_make", "Camera make", 160],
  ["camera_model", "Camera model", 160],
  ["lens_model", "Lens", 200],
] as const;

export function bulkPreview(
  item: PhotographyView,
  metadata: Partial<PhotographyMetadata>,
  overwrite: boolean,
  tags: string[],
  albums: string[],
) {
  const additions: string[] = [],
    skips: string[] = [],
    replacements: string[] = [];
  for (const [key, label] of bulkFields) {
    const next = metadata[key]?.trim();
    if (!next) continue;
    if (!item[key]?.trim()) additions.push(label);
    else if (overwrite && next !== item[key]) replacements.push(label);
    else skips.push(label);
  }
  for (const [key, label] of [
    ["featured", "Featured"],
    ["location_visibility", "Visibility"],
  ] as const) {
    if (metadata[key] !== undefined) (metadata[key] === item[key] ? skips : replacements).push(label);
  }
  for (const [label, ids, current] of [
    ["Tags", tags, item.tags.map((tag) => tag.id)],
    ["Albums", albums, item.album_ids],
  ] as const) {
    const count = ids.filter((id) => !current.includes(id)).length;
    if (count) additions.push(`${label} × ${count}`);
    if (count < ids.length) skips.push(`${label} × ${ids.length - count}`);
  }
  return { additions, skips, replacements };
}
