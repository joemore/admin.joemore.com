import assert from "node:assert/strict";
import test from "node:test";
import { parsePhotographyQuery, validateBulkEdit } from "../src/lib/photography/validation";

const id = "11111111-aaaa-4aaa-baaa-111111111111";
const version = "2026-12-14T09:20:11.123456+00:00";
const selected = { ids: [id], expected_versions: { [id]: version } };

test("default sort and all six Needs attention options compose with filename and date filters", () => {
  for (const attention of ["capture", "gps", "alt", "description", "camera", "lens"]) {
    const result = parsePhotographyQuery(new URL(`https://example.test/?attention=${attention}&q=0287&year=2025&page=2`));
    assert.deepEqual([result.attention, result.q, result.year, result.page, result.sort], [attention, "0287", "2025", 2, "taken"]);
  }
  assert.throws(() => parsePhotographyQuery(new URL("https://example.test/?attention=original_key")));
});

test("even one bulk item requires its original version. Blank filling and additive assignment are the defaults", () => {
  const change = validateBulkEdit({ ...selected, metadata: { country: "  Peru  ", featured: false, location_visibility: "hidden" }, album_ids: [id], tag_ids: [] });
  assert.equal(change.overwrite, false);
  assert.equal(change.assignmentMode, "add");
  assert.equal(change.expectedVersions[id], version);
  assert.equal(change.metadata.country, "Peru");
  assert.equal(change.metadata.featured, false);
  assert.deepEqual(change.albumIds, [id]);
  assert.equal(change.tagIds, undefined);
  assert.ok(validateBulkEdit({ ...selected, overwrite: true, metadata: { camera_make: "Canon", camera_model: "R6", lens_model: "50 mm" } }).overwrite);
  const body = { ...selected, metadata: { country: "Peru" } };
  for (const invalid of [
    { ids: [id, id] }, { expected_versions: undefined }, { expected_versions: { other: version } },
    { expected_versions: { [id]: "today" } }, { overwrite: "true" }, { gps_reviewed: true }, { status: "published" },
    { metadata: { title: "blanket title" } }, { metadata: { allow_original_download: true } },
    { metadata: { camera_settings: {} } }, { metadata: { region: "  " } }, { metadata: { latitude: 0, longitude: 0 } },
    { metadata: { location_visibility: ["exact"] } }, { ids: [id, "fake"] }, { album_ids: ["fake"] },
  ]) assert.throws(() => validateBulkEdit({ ...body, ...invalid }));
});

test("the 100-item bulk cap is inclusive", () => {
  const ids = Array.from({ length: 101 }, (_, i) => `11111111-aaaa-4aaa-baaa-${String(i).padStart(12, "0")}`);
  const input = (count: number) => ({ ids: ids.slice(0, count), expected_versions: Object.fromEntries(ids.slice(0, count).map((id) => [id, version])), metadata: { featured: true } });
  assert.equal(validateBulkEdit(input(100)).ids.length, 100);
  assert.throws(() => validateBulkEdit(input(101)), /100/);
});
