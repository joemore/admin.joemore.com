import assert from "node:assert/strict";
import test from "node:test";
import { cachedReminderCount, cleanupSummary, reconcileReminders, reminderKey } from "../src/components/photography/cleanup-reminders";
import { requestTrashAction } from "../src/components/photography/trash-client";
import { createTrashService } from "../src/lib/photography/trash";
import { fixture, ready } from "./fixtures/photography";

class BrowserStore {
  values = new Map<string, string>();
  writes = 0;
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.writes++; this.values.set(key, value); }
  removeItem(key: string) { this.writes++; this.values.delete(key); }
}

const origin = "http://localhost:3001";
const key = reminderKey(origin, "alice");

test("public removal failure survives reloads, manual verification clears only the selected object, and retry finishes", async () => {
  const f = fixture();
  const photo = await ready(f);
  const published = await f.service.publish(photo.id);
  const admin = { userId: "alice", role: "admin" as const };
  const storage = new BrowserStore();
  const reload = async () => {
    const { items } = await createTrashService({ ...f, admin }).list();
    reconcileReminders(key, cleanupSummary(items).reminders, () => storage);
    return items[0];
  };
  const original = globalThis.fetch;
  try {
    f.publicR2.failRemove = true;
    globalThis.fetch = async (path, options) => {
      const body = JSON.parse(String(options?.body));
      const operation = options?.method === "DELETE" ? "trash" : String(path).endsWith("/verify") ? "verify" : "retry";
      assert.equal(path, `/api/photography/${photo.id}${operation === "trash" ? "" : "/" + operation}`);
      assert.equal(body.expected_updated_at, (await f.store.get(photo.id))!.updated_at);
      assert.equal(body.confirm, true);
      assert.deepEqual(Object.keys(body).sort(), operation === "trash" ? ["confirm", "expected_updated_at"] : ["confirm", "expected_updated_at", "role"]);
      const result = await createTrashService({ ...f, admin }).run(photo.id, operation, body);
      return Response.json(result, { status: result.status === "pending" ? 202 : 200 });
    };
    const result = await requestTrashAction({ kind: "trash", item: {
      ...published, tags: [], album_ids: [], poster_url: null, thumbnail_url: null, preview_url: null, public_url: null,
    } });
    assert.equal(result.status, "pending");
    assert.equal(result.item?.tasks.length, 2);
    const item = await reload();
    const [first, second] = item.tasks;
    assert.deepEqual(JSON.parse(storage.getItem(key)!), [
      { bucket: f.config.bucket, key: first.key }, { bucket: f.config.bucket, key: second.key },
    ]);
    await reload();
    assert.equal(storage.writes, 1, "another tab must not trigger a storage event loop");
    f.publicR2.objects.delete(first.key!); // simulated manual action in R2
    await requestTrashAction({ kind: "verify", item, task: first });
    assert.deepEqual(f.publicR2.removed, [], "verification must never delete");
    await reload();
    const pending = await reload();
    assert.deepEqual(JSON.parse(storage.getItem(key)!), [{ bucket: f.config.bucket, key: second.key }]);
    assert.deepEqual(pending.tasks.map((task) => task.key), [second.key]);
    f.publicR2.failRemove = false;
    const completed = await requestTrashAction({ kind: "retry", item: pending, task: pending.tasks[0] });
    assert.equal(completed.status, "trashed");
    assert.deepEqual((await reload()).tasks, []);
    assert.equal(storage.getItem(key), null);
    assert.deepEqual(f.publicR2.removed, [second.key]);
  } finally { globalThis.fetch = original; }
});

test("unverified manual reports stay in server recovery and only silence that admin's reminder", async () => {
  const f = fixture();
  const item = await f.service.publish((await ready(f)).id);
  const service = (userId: string) => createTrashService({ ...f, admin: { userId, role: "admin" } });
  f.publicR2.head = async () => { throw new Error("raw provider credential detail"); };
  const moved = await service("alice").run(item.id, "trash", { confirm: true, expected_updated_at: item.updated_at });
  await service("alice").run(item.id, "verify", {
    confirm: true, expected_updated_at: moved.item!.updated_at, role: moved.item!.tasks[0].role,
  });
  const storage = new BrowserStore();
  const alice = await service("alice").list();
  assert.equal(alice.items[0].tasks.length, 2);
  const summary = cleanupSummary(alice.items);
  assert.equal(summary.acknowledged, 1);
  assert.equal(summary.reminders.length, 1);
  reconcileReminders(key, summary.reminders, () => storage);
  const bobKey = reminderKey(origin, "bob");
  const bob = cleanupSummary((await service("bob").list()).items);
  assert.equal(bob.acknowledged, 0);
  assert.equal(bob.reminders.length, 2);
  reconcileReminders(bobKey, bob.reminders, () => storage);
  assert.equal(storage.values.size, 2);
  assert.equal(storage.getItem(reminderKey("http://localhost:3002", "alice")), null);
  assert.equal(JSON.parse(storage.getItem(key)!).length, 1);
  assert.doesNotMatch(storage.getItem(key)!, /credential|r2\.example|http|photo\.png|timestamp|reason/);
  assert.deepEqual(cleanupSummary([...alice.items, ...alice.items]), summary);
});

test("private reminders hold references only. Invalid, disabled and full storage cannot affect server tasks", async () => {
  const f = fixture();
  const item = await ready(f);
  const service = createTrashService({ ...f, admin: { userId: "alice", role: "admin" } });
  const moved = await service.run(item.id, "trash", { confirm: true, expected_updated_at: item.updated_at });
  await assert.rejects(requestTrashAction({ kind: "purge", item: moved.item! }, "wrong.png"), /exactly/);
  f.advance(26 * 3600 * 1000);
  f.privateR2.failRemove = true;
  const purging = await service.run(item.id, "purge", {
    confirm: true, expected_updated_at: moved.item!.updated_at, filename: item.original_filename,
  });
  const { reminders } = cleanupSummary([purging.item!]);
  assert.deepEqual(reminders, purging.item!.tasks.map(({ role }) => ({ id: item.id, role })));
  const storage = new BrowserStore();
  storage.setItem(key, "{broken");
  assert.equal(cachedReminderCount(key, () => storage), null);
  assert.equal(reconcileReminders(key, reminders, () => storage), true);
  assert.equal(cachedReminderCount(key, () => storage), reminders.length);
  assert.doesNotMatch(storage.getItem(key)!, /originals\/|staging\/|private|\.png|\.webp|bucket/);
  assert.equal(reconcileReminders(key, reminders, () => { throw new Error("storage disabled"); }), false);
  storage.setItem = () => { throw new Error("quota"); };
  assert.equal(reconcileReminders(key, reminders.slice(1), () => storage), false);
  assert.deepEqual(cleanupSummary((await service.list()).items).reminders, reminders);
});
