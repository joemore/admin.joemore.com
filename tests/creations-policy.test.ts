import assert from "node:assert/strict";
import test from "node:test";
import { authorizeCreation, creationCursor, creationPage, creationTimestamp, previewUrl, viewerOrigin } from "../src/lib/creations/policy";
import type { CreationListResult } from "../src/lib/creations/types";
import type { AccessState } from "../src/lib/auth/policy";

const id = "62a55b62-24b3-4377-8306-7b8de0012626";
const stagedAt = "2026-10-19T17:15:04.091573+00:00";

test("only verified active members can read or preview, and only administrators can edit", () => {
  for (const status of ["signed-out", "denied", "unavailable", "configuration"] as const) {
    for (const edit of [true, false]) assert.throws(() => authorizeCreation({ status }, edit));
  }
  for (const role of ["super_admin", "admin", "editor"] as const) {
    const state: AccessState = { status: "admin", actor: { p_user_id: "fixture", p_session_id: "fixture-session", p_access_subject: "fixture-subject" }, admin: { userId: id, email: "test@example.invalid", role, createdAt: stagedAt } };
    authorizeCreation(state, false);
    if (role === "editor") assert.throws(() => authorizeCreation(state, true));
    else authorizeCreation(state, true);
  }
});

test("list responses allow only dashboard metadata, cursor timestamps retain database precision", () => {
  const row = { id, scene_id: "gallery-of-you", state: "staging", staged_at: stagedAt, published_at: null, expires_at: null,
    template_revision: "v1", manifest: { private: true }, token_hash: "private", files: ["private"] } as const;
  const result: CreationListResult = { rows: [row], has_more: true, server_now: stagedAt,
    summary: { active_creations: 2, tracked_creations: 5, creation_limit: 100, reserved_delivery_bytes: 4096, delivery_byte_limit: 1073741824 } };
  const page = creationPage(result);
  assert.deepEqual(page.rows, [{ id, sceneId: "gallery-of-you", state: "staging", stagedAt, publishedAt: null, expiresAt: null }]);
  assert.deepEqual(page.nextCursor, { beforeTime: stagedAt, beforeId: id });
  assert.deepEqual(creationCursor(new URLSearchParams(page.nextCursor!)), { p_before_time: stagedAt, p_before_id: id });
  assert.deepEqual(creationCursor(new URLSearchParams()), {});
  assert.throws(() => creationCursor(new URLSearchParams({ beforeId: id })));
  assert.throws(() => creationCursor(new URLSearchParams({ beforeId: "invalid", beforeTime: stagedAt })));
  assert.equal(creationPage({ ...result, has_more: false }).nextCursor, null);
  assert.equal(page.summary.trackedCreations, 5);
});

test("deadline validation requires a finite timestamp with an explicit zone", () => {
  assert.equal(creationTimestamp(stagedAt), stagedAt);
  assert.equal(creationTimestamp("2026-10-19T14:15:04.091-03:00"), "2026-10-19T14:15:04.091-03:00");
  for (const invalid of [null, "", "infinity", "2026-10-19", "2026-10-19T14:15:04", "2026-13-31T00:00:00Z"]) {
    assert.throws(() => creationTimestamp(invalid));
  }
});

test("preview URL uses the shared short entry point on the configured Viewer origin", () => {
  const grant = { scene_id: "gallery-of-you", template_revision: "v0.0.1-20e7896e54b1", expires_at: stagedAt, token: "k7m2q9vx4p8d3n6r" };
  const url = new URL(previewUrl(viewerOrigin(""), grant));
  assert.equal(url.origin, "https://3d-scenes.joemore.com");
  assert.equal(url.href, "https://3d-scenes.joemore.com/?c=k7m2q9vx4p8d3n6r");
  assert.equal(viewerOrigin("http://127.0.0.1:3035/"), "http://127.0.0.1:3035");
  for (const origin of ["http://viewer.example", "https://user@viewer.example", "/local", "https://viewer.example/path"]) {
    assert.throws(() => viewerOrigin(origin));
  }
  const historical = { ...grant, token: "ab".repeat(32) };
  const historicalUrl = new URL(previewUrl(url.origin, historical));
  assert.equal(historicalUrl.pathname, "/gallery-of-you/");
  assert.equal(historicalUrl.searchParams.get("preview"), historical.token);
  assert.equal(historicalUrl.searchParams.get("scene-release"), historical.template_revision);
  assert.throws(() => previewUrl(url.origin, { ...historical, scene_id: "//elsewhere" }));
  assert.throws(() => previewUrl(url.origin, { ...historical, template_revision: "../bad" }));
  for (const token of ["zz".repeat(32), "a".repeat(15), "a".repeat(17), grant.token.toUpperCase(), "?", ""]) {
    assert.throws(() => previewUrl(url.origin, { ...grant, token }));
  }
});
