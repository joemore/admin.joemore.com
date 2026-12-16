import assert from "node:assert/strict";
import test from "node:test";
import { buildPhotographyView } from "../src/lib/photography/view";
import { fixture, ready } from "./fixtures/photography";

test("ordinary views sign only validated thumbnails. Only the active preview needs larger links and neither signs originals", async () => {
  const f = fixture();
  const row = await ready(f);
  const signed: string[] = [];
  const options = {
    publicBaseUrl: "https://cdn.invalid", tags: [], album_ids: [], active: false,
    sign: async (key: string) => { signed.push(key); return "signed"; },
  };
  const view = await buildPhotographyView({ ...row, upload_state: { upload: "sensitive" } }, options);
  assert.deepEqual(signed, [row.thumbnail_key]);
  assert.equal(view.preview_url, null);
  assert.equal(view.thumbnail_url, "signed");
  assert.equal(view.updated_at, row.updated_at);
  for (const field of ["original_key", "preview_key", "poster_key", "thumbnail_key", "upload_state", "deletion_state", "publish_until", "trashed_at"]) {
    assert.equal(field in view, false);
  }
  const active = await buildPhotographyView(row, { ...options, active: true });
  assert.equal(active.preview_url, "signed");
  assert.deepEqual(signed, [row.thumbnail_key, row.thumbnail_key, row.preview_key]);
  const bad = await buildPhotographyView({ ...row, thumbnail_key: row.original_key }, options);
  assert.equal(bad.thumbnail_url, null);
  assert.ok(signed.every((key) => key.startsWith("staging/")));
  await assert.rejects(buildPhotographyView({ ...row, trashed_at: row.updated_at }, options), { status: 404 });
});
