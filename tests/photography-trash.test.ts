import assert from "node:assert/strict";
import test from "node:test";
import { assertMediaAccess, assertMediaOrigin } from "../src/lib/media/http-policy";
import { createTrashService } from "../src/lib/photography/trash";
import type { PhotographyR2 } from "../src/lib/photography/storage";
import { fixture, ready } from "./fixtures/photography";

const admin = { role: "admin" as const, userId: "operator" };
const confirm = (row: { updated_at: string }) => ({ confirm: true, expected_updated_at: row.updated_at });

async function setup(video = false) {
  const f = fixture();
  const initial = await ready(f);
  const id = initial.id;
  if (video) {
    const row = await f.store.update(id, {
      media_type: "video", original_key: `originals/${id}/original.mp4`, original_filename: "Film.mp4",
      original_mime_type: "video/mp4", preview_key: `staging/${id}/preview.mp4`, preview_mime_type: "video/mp4",
      poster_key: `staging/${id}/poster.webp`, poster_size: 20,
    });
    f.privateR2.objects.clear();
    f.upload(row!);
  }
  const row = (await f.store.get(id))!;
  const service = createTrashService({ ...f, admin });
  const current = async () => (await f.store.get(id))!;
  const purge = async () => service.run(id, "purge", { ...confirm(await current()), filename: row.original_filename });
  return { ...f, row, id, trash: service, current, purge };
}

test("cleanup requires a privileged active identity, same-origin JSON and explicit, path-free, versioned commands", async () => {
  const f = await setup();
  for (const identity of [{ ...admin, role: "editor" as const }, { ...admin, userId: "" }]) {
    assert.throws(() => createTrashService({ ...f, admin: identity }), { status: 403 });
  }
  assert.throws(() => assertMediaAccess({ status: "mfa", factors: [] }), { status: 403 });
  assert.throws(() => assertMediaAccess({ status: "denied" }), { status: 403 });
  for (const method of ["DELETE", "POST"]) {
    assert.throws(() => assertMediaOrigin(new Request("https://admin.example/", { method, headers: { origin: "https://other.example", "content-type": "application/json" } })), { status: 403 });
    assert.throws(() => assertMediaOrigin(new Request("https://admin.example/", { method, headers: { origin: "https://admin.example" } })), { status: 415 });
  }
  await assert.rejects(f.trash.run("invalid", "trash", confirm(f.row)), { status: 400 });
  await assert.rejects(f.trash.run("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "trash", confirm(f.row)), { status: 404 });
  for (const body of [{}, { ...confirm(f.row), confirm: false }, { ...confirm(f.row), key: f.row.original_key }, { ...confirm(f.row), bucket: "public" }]) {
    await assert.rejects(f.trash.run(f.id, "trash", body), { status: 400 });
  }
  await assert.rejects(f.trash.run(f.id, "trash", { ...confirm(f.row), expected_updated_at: "2025-12-01T00:00:00Z" }), { status: 409 });
  await f.store.update(f.id, { storage_status: "publishing" });
  await assert.rejects(f.trash.run(f.id, "trash", confirm(f.row)), { status: 409 });
  assert.equal((await f.current()).trashed_at, null);
  assert.equal(f.privateR2.removed.length + f.publicR2.removed.length, 0);
});

test("draft Trash keeps all private files, prevents publishing and permits only clean draft restoration", async () => {
  const f = await setup();
  const result = await f.trash.run(f.id, "trash", confirm(f.row));
  assert.equal(result.status, "trashed");
  assert.equal(f.privateR2.objects.size, 3);
  assert.doesNotMatch(JSON.stringify(result), /originals\/|staging\/|fingerprint|upload_state/);
  await assert.rejects(f.service.publish(f.id), { status: 404 });
  await assert.rejects(f.service.download(f.id), { status: 404 });
  await assert.rejects(f.service.complete(f.id), { status: 404 });
  assert.equal((await f.service.cleanup()).cleaned, 0);
  const restored = await f.trash.run(f.id, "restore", confirm(result.item!));
  assert.equal(restored.status, "restored");
  assert.equal((await f.current()).status, "draft");
  assert.equal((await f.current()).allow_original_download, false);
  assert.equal((await f.trash.list()).items.length, 0);
});

test("two public failures survive reloads, verification never deletes, and each successful check clears just its key", async () => {
  const f = await setup();
  await f.store.update(f.id, { allow_original_download: true, original_gps_reviewed: true });
  const published = await f.service.publish(f.id);
  const keys = [published.public_key!, published.public_thumbnail_key!];
  f.publicR2.remove = async () => {
    const row = await f.current();
    assert.ok(row.trashed_at && row.status === "draft" && !row.allow_original_download);
    assert.equal(row.deletion_state.pending?.length, 2);
    throw new Error("sensitive provider failure");
  };
  const result = await f.trash.run(f.id, "trash", confirm(published));
  assert.equal(result.status, "pending");
  assert.deepEqual(result.item!.tasks.map((t) => t.key), keys);
  assert.doesNotMatch(JSON.stringify(result), /sensitive/);
  const reload = async () => (await createTrashService({ ...f, admin }).list()).items[0];
  const first = await reload();
  assert.equal(first.tasks[1].bucket, "public");
  assert.equal(first.tasks[1].url, "https://cdn.example/" + keys[1]);
  await assert.rejects(f.trash.run(f.id, "restore", confirm(first)), { status: 409 });
  await assert.rejects(f.purge(), { status: 409 });
  let deletes = 0;
  f.publicR2.remove = async () => { deletes++; };
  const existing = await f.trash.run(f.id, "verify", { ...confirm(first), role: "public_preview" });
  assert.match(existing.message, /still exists/);
  assert.equal(existing.item!.tasks.length, 2);
  f.publicR2.objects.delete(keys[0]);
  await f.trash.run(f.id, "verify", { ...confirm(existing.item!), role: "public_preview" });
  const second = await reload();
  assert.deepEqual(second.tasks.map((task) => task.key), [keys[1]]);
  assert.equal((await f.current()).public_key, null);
  assert.equal((await f.current()).public_thumbnail_key, keys[1]);
  f.publicR2.objects.delete(keys[1]);
  await f.trash.run(f.id, "verify", { ...confirm(second), role: "public_thumbnail" });
  assert.equal(deletes, 0);
  const clean = await reload();
  assert.deepEqual(clean.tasks, []);
  await f.trash.run(f.id, "restore", confirm(clean));
  assert.equal((await f.current()).published_at, null);
  assert.equal(f.privateR2.objects.size, 3);
});

test("403 and timeout keep validated locations. Manual acknowledgement is distinct, per administrator and never authorizes restore", async () => {
  const f = await setup();
  const published = await f.service.publish(f.id);
  f.publicR2.head = async (key) => {
    if (key === published.public_key) throw { $metadata: { httpStatusCode: 403 } };
    throw new Error("timeout with sensitive URL");
  };
  const failed = await f.trash.run(f.id, "trash", confirm(published));
  const result = await f.trash.run(f.id, "verify", { ...confirm(failed.item!), role: "public_thumbnail" });
  const task = result.item!.tasks.find((t) => t.role === "public_thumbnail")!;
  assert.equal(task.acknowledged, true);
  assert.equal(task.key, published.public_thumbnail_key);
  assert.equal(result.item!.tasks.length, 2);
  assert.equal(f.publicR2.removed.length, 0);
  const other = createTrashService({ ...f, admin: { userId: "other", role: "super_admin" } });
  assert.ok((await other.list()).items[0].tasks.every((t) => !t.acknowledged));
  await assert.rejects(other.run(f.id, "restore", confirm(result.item!)), { status: 409 });
});

test("wrong prefix, wrong file role and mismatched ownership cannot target shared media or a different item", async () => {
  const f = await setup(true);
  const published = await f.service.publish(f.id);
  f.publicR2.objects.get(published.public_poster_key!)!.metadata = { "asset-id": "not-this-id" };
  await f.store.update(f.id, { public_key: "u/abcdefghijkl.webp", public_thumbnail_key: `u/photography/${f.id}/version-poster.webp` });
  const result = await f.trash.run(f.id, "trash", confirm(published));
  assert.equal(result.item!.tasks.length, 3);
  assert.ok(result.item!.tasks.every((task) => task.blocked));
  assert.equal(result.item!.tasks.filter((task) => task.key === null).length, 2);
  assert.equal(f.publicR2.removed.length, 0);
  const head = f.publicR2.head.bind(f.publicR2);
  f.publicR2.head = async () => { throw new Error("offline"); };
  const outage = await f.trash.run(f.id, "retry", { ...confirm(result.item!), role: "public_poster" });
  assert.ok(outage.item!.tasks.every((task) => task.blocked));
  f.publicR2.head = head;
  f.publicR2.objects.get(published.public_poster_key!)!.metadata = { "asset-id": f.id };
  await f.trash.run(f.id, "retry", { ...confirm(outage.item!), role: "public_poster" });
  assert.equal(f.publicR2.removed.length, 0);
});

test("video purge waits for signed PUT expiry, requires exact filename, checkpoints private tasks and removes original last", async () => {
  const f = await setup(true);
  const published = await f.service.publish(f.id);
  const trashed = await f.trash.run(f.id, "trash", confirm(published));
  assert.equal(f.publicR2.removed.length, 3);
  assert.equal(f.privateR2.removed.length, 0);
  assert.ok(trashed.item!.purge_after);
  f.advance(719_999);
  await assert.rejects(f.purge(), /signed upload/);
  f.advance(2);
  await assert.rejects(f.trash.run(f.id, "purge", { ...confirm(trashed.item!), filename: "film.mp4" }), /exact original/);
  const remove = f.privateR2.remove.bind(f.privateR2);
  f.privateR2.remove = async (key) => {
    assert.ok((await f.current()).deletion_state.purging);
    if (key === f.row.poster_key) throw new Error("interrupted");
    return remove(key);
  };
  const failed = await f.purge();
  assert.equal(failed.status, "pending");
  assert.deepEqual(f.privateR2.removed, [f.row.preview_key, f.row.thumbnail_key]);
  assert.equal(failed.item!.tasks.find((file) => file.role === "original")!.waiting, true);
  assert.ok(failed.item!.tasks.every((task) => task.bucket === "private" && !task.url));
  await assert.rejects(f.trash.run(f.id, "restore", confirm(failed.item!)), { status: 409 });
  await assert.rejects(f.trash.run(f.id, "retry", { ...confirm(failed.item!), role: "original" }), { status: 409 });
  f.privateR2.remove = remove;
  const result = await f.trash.run(f.id, "retry", confirm(failed.item!));
  assert.equal(result.status, "purged");
  assert.deepEqual(f.privateR2.removed.slice(-2), [f.row.poster_key, f.row.original_key]);
  assert.equal(await f.store.get(f.id), null);
});

test("interrupted R2 success before DB checkpoint is recovered via 404 only after lease expiry and fresh version", async () => {
  const f = await setup();
  const published = await f.service.publish(f.id);
  const update = f.store.updateDeletion.bind(f.store);
  let calls = 0;
  f.store.updateDeletion = async (...args) => ++calls === 2 ? null : update(...args);
  await assert.rejects(f.trash.run(f.id, "trash", confirm(published)), { status: 409 });
  const pending = (await f.trash.list()).items[0];
  assert.equal(pending.tasks.length, 2);
  assert.ok(pending.retry_at);
  assert.equal(f.publicR2.objects.size, 1);
  await assert.rejects(f.trash.run(f.id, "retry", confirm(pending)), { status: 409 });
  f.advance(120_001);
  await assert.rejects(f.trash.run(f.id, "retry", confirm(published)), { status: 409 });
  assert.equal((await f.trash.run(f.id, "retry", confirm(pending))).status, "trashed");
  assert.deepEqual(f.publicR2.removed, [published.public_key, published.public_thumbnail_key]);
});

test("if conditional row removal is interrupted, the empty purge can resume without deleting files twice", async () => {
  const f = await setup();
  await f.trash.run(f.id, "trash", confirm(f.row));
  f.advance(721_000);
  const remove = f.store.removeTrashed.bind(f.store);
  f.store.removeTrashed = async () => false;
  await assert.rejects(f.purge(), { status: 409 });
  const row = await f.current();
  assert.equal(row.deletion_state.pending?.length, 0);
  f.store.removeTrashed = remove;
  f.advance(120_001);
  assert.equal((await f.trash.run(f.id, "retry", confirm(row))).status, "purged");
  assert.equal(f.privateR2.removed.length, 3);
});

test("a late publishing copy is compensated even after recovery, trash and permanent deletion", async () => {
  const f = await setup();
  f.advance(721_000);
  const copy = f.publicR2.publishFrom.bind(f.publicR2);
  f.publicR2.publishFrom = async (...args: Parameters<PhotographyR2["publishFrom"]>) => {
    const publishing = await f.current();
    await assert.rejects(f.trash.run(f.id, "trash", confirm(publishing)), { status: 409 });
    f.advance(120_001);
    const unpub = await f.service.unpublish(f.id);
    await f.trash.run(f.id, "trash", confirm(unpub));
    await f.purge();
    await copy(...args);
  };
  await assert.rejects(f.service.publish(f.id), /changed during/);
  assert.equal(f.publicR2.objects.size, 0);
  assert.equal(await f.store.get(f.id), null);
});

test("a download already checking R2 cannot mint a new signed GET after Trash", async () => {
  const f = await setup();
  await f.store.update(f.id, { allow_original_download: true, original_gps_reviewed: true });
  const published = await f.service.publish(f.id);
  const head = f.privateR2.head.bind(f.privateR2);
  let signed = false;
  f.privateR2.downloadUrl = async () => { signed = true; return "url"; };
  f.privateR2.head = async (key) => {
    await f.trash.run(f.id, "trash", confirm(published));
    return head(key);
  };
  await assert.rejects(f.service.download(f.id), { status: 404 });
  assert.equal(signed, false);
});
