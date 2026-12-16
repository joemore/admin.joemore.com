import { assertAssetId } from "../media/http-policy";
import { MediaError } from "../media/types";
import type { CleanupRole, PhotographyItem } from "./types";

export const publicColumns = {
  public_preview: "public_key", public_thumbnail: "public_thumbnail_key", public_poster: "public_poster_key",
} as const;
export const fileColumns = {
  ...publicColumns, preview: "preview_key", thumbnail: "thumbnail_key", poster: "poster_key", original: "original_key",
} as const;

export function isPublicRole(role: CleanupRole): role is keyof typeof publicColumns {
  return Object.hasOwn(publicColumns, role);
}

// Both the role column and the *complete* path must match. No bucket, prefix,
// version or filename from a request is ever used to build an object location.
export function safePhotographyKey(row: PhotographyItem, role: CleanupRole, key: string): boolean {
  assertAssetId(row.id);
  if (!Object.hasOwn(fileColumns, role) || !key || key !== row[fileColumns[role]]) return false;
  if (isPublicRole(role)) {
    const prefix = `u/photography/${row.id}/`;
    if (!key.startsWith(prefix)) return false;
    const file = key.slice(prefix.length);
    if (role === "public_thumbnail") return /^[A-Za-z0-9_-]+-thumb\.webp$/.test(file);
    if (role === "public_poster") return /^[A-Za-z0-9_-]+-poster\.webp$/.test(file);
    return /^[A-Za-z0-9_-]+\.(webp|mp4|webm)$/.test(file) && !/-(thumb|poster)\.webp$/.test(file);
  }
  if (role === "original") {
    const prefix = `originals/${row.id}/`;
    return key.startsWith(prefix) && /^original\.(jpg|jpeg|png|webp|gif|avif|mp4|webm|mov)$/.test(key.slice(prefix.length));
  }
  const prefix = `staging/${row.id}/`;
  if (role === "preview") return key.startsWith(prefix) && /^preview\.(webp|mp4|webm)$/.test(key.slice(prefix.length));
  return key === `${prefix}${role}.webp`;
}

export function assertPhotographyOwner(id: string, metadata: Record<string, string>) {
  if (metadata["asset-id"] !== id) throw new MediaError("The object ownership marker does not match.", 409, "ownership_mismatch");
}
