import test from "node:test";
import assert from "node:assert/strict";
import { bulkPreview } from "../src/components/photography/bulk-preview";
import { coordinates, draftPatch, itemDraft, nextMatch, reviewIssues } from "../src/components/photography/review";
import { metadataDefaults } from "../src/lib/photography/validation";
import type { PhotographyView } from "../src/lib/photography/types";

function photo(index: number): PhotographyView {
  return {
    ...metadataDefaults,
    id: String(index),
    title: `Frame ${index}`,
    updated_at: "2026-01-01T00:00:00.123456Z",
    album_ids: ["album"],
    tags: [{ id: "tag", name: "Tag", slug: "tag", created_at: "" }],
    original_gps_reviewed: false,
    media_asset_id: null,
    media_type: "photo",
    original_filename: `Frame_${index}.jpg`,
    original_mime_type: "image/jpeg",
    original_size: 12000,
    fingerprint: "",
    original_has_gps: false,
    preview_mime_type: "image/webp",
    preview_size: 5000,
    thumbnail_size: 500,
    poster_size: null,
    public_key: null,
    public_thumbnail_key: null,
    public_poster_key: null,
    status: "draft",
    storage_status: "ready",
    upload_expires_at: "",
    error_message: null,
    published_at: null,
    uploaded_by: "",
    created_at: "",
    preview_url: null,
    thumbnail_url: null,
    poster_url: null,
    public_url: null,
    camera_settings: { CaptureDate: "2004-04-04", EstimatedCaptureDateRange: [2003, 2005], CaptureTimeSource: "No time recorded" },
  };
}
test("issues respect uncertainty and count hidden zero coordinates as present", () => {
  const item = photo(1);
  const missing = () => reviewIssues.filter((issue) => issue.missing(item)).map((issue) => issue.key);
  Object.assign(item, { alt_text: "\t", description: " ", camera_model: " ", lens_model: "\n" });
  assert.deepEqual(missing(), ["capture", "gps", "alt", "description", "camera", "lens"]);
  Object.assign(item, { latitude: 0, longitude: 0, capture_local: "2025-06-06T10:00" });
  assert.deepEqual(missing(), ["alt", "description", "camera", "lens"]);
  Object.assign(item, { capture_local: null, date_taken: "2025-06-06T10:00Z", camera_model: "X", lens_model: "X" });
  assert.deepEqual(missing(), ["alt", "description"]);
});

test("pasted coordinates must be a complete bounded pair", () => {
  assert.deepEqual(coordinates("-23.50, -46.60"), { latitude: -23.5, longitude: -46.6 });
  assert.deepEqual(coordinates(" 0 0 "), { latitude: 0, longitude: 0 });
  assert.deepEqual(coordinates("+90, -180"), { latitude: 90, longitude: -180 });
  for (const bad of ["", ",", "0,", "0 0 0", "0, 181", "-90.1, 0", "NaN, 0", "1.23foo,2", "0x20,4"]) {
    assert.equal(coordinates(bad), null);
  }
});

test("patch retains the exact version without copying clues, download review or unchanged memberships", () => {
  const item = photo(1);
  const draft = itemDraft(item);
  draft.metadata.location_name = "At the lake";
  assert.deepEqual(draftPatch(item, draft), {
    expected_updated_at: item.updated_at,
    metadata: { location_name: "At the lake" },
  });
  draft.album_ids = [];
  draft.tag_ids = ["tag", "another"];
  draft.settings = JSON.stringify({ ...item.camera_settings, LensSerial: 4 });
  assert.deepEqual(draftPatch(item, draft), {
    expected_updated_at: item.updated_at,
    metadata: { location_name: "At the lake", camera_settings: { ...item.camera_settings, LensSerial: 4 } },
    album_ids: [],
    tag_ids: ["tag", "another"],
  });
});

test("bulk preview shows skips and deliberate overwrites separately from additive assignments", () => {
  const item = { ...photo(0), camera_make: "  ", camera_model: "X" };
  const metadata = { camera_make: "Manufacturer", camera_model: "Y", featured: true };
  assert.deepEqual(bulkPreview(item, metadata, false, ["tag", "new"], ["album"]), {
    additions: ["Camera make", "Tags × 1"],
    skips: ["Camera model", "Tags × 1", "Albums × 1"],
    replacements: ["Featured"],
  });
  assert.deepEqual(bulkPreview(item, metadata, true, [], []), {
    additions: ["Camera make"],
    skips: [],
    replacements: ["Camera model", "Featured"],
  });
});

test("Save & next follows matching IDs through removals, page edges, reordering and completion", async () => {
  const rows = Array.from({ length: 40 }, (_, index) => photo(index));
  const list = (items: PhotographyView[], page: number) => ({
    items: items.slice((page - 1) * 36, page * 36),
    count: items.length,
    pageSize: 36,
    page,
  });
  const advance = async (index: number, filtered: PhotographyView[], previous: string[] = []) => {
    const current = list(rows, index < 36 ? 1 : 2);
    const next = await nextMatch(current, String(index), new Set(previous), async (page) => list(filtered, page));
    return next ? [next.id, next.page.page] : null;
  };
  assert.deepEqual(
    await advance(
      12,
      rows.filter((_, i) => i !== 12),
    ),
    ["13", 1],
  );
  assert.deepEqual(await advance(35, rows), ["36", 2]);
  assert.deepEqual(
    await advance(
      35,
      rows.filter((_, i) => i !== 35),
    ),
    ["36", 1],
  );
  // An earlier ordinary Save and this Save & next both removed a match.
  const shifted = rows.filter((_, i) => i !== 12 && i !== 35);
  assert.deepEqual(await advance(35, shifted, ["12"]), ["36", 1]);
  assert.deepEqual(await advance(35, rows, ["36", "37"]), ["38", 2]);
  assert.deepEqual(await advance(15, [rows[15], ...rows.filter((_, i) => i !== 15)]), ["16", 1]);
  assert.equal(await advance(39, rows.slice(0, 39)), null);
});
