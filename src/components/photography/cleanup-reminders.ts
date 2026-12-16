import type { CleanupRole, TrashItem } from "@/lib/photography/types";

type Reminder = { bucket: string; key: string } | { id: string; role: CleanupRole };
type ReminderStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function reminderKey(origin: string, adminId: string) {
  return `photography:r2-cleanup:v1:${origin}:${adminId}`;
}

/** Only the authenticated server snapshot can add or resolve tasks. Acknowledgements
 * belong to this admin and can hide a reminder, never the underlying task. */
export function cleanupSummary(items: TrashItem[]) {
  const reminders: Reminder[] = [];
  const seen = new Set<string>();
  let acknowledged = 0;
  for (const { id, tasks } of items) {
    for (const { key, bucket, role, scope, acknowledged: reported } of tasks) {
      const identity = JSON.stringify(key ? [bucket, key] : [id, role]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (reported) {
        acknowledged++;
        continue;
      }
      const prefix = `u/photography/${id}/`;
      if (scope === "public" && key?.startsWith(prefix) && /^[A-Za-z0-9_-]+\.(webp|mp4|webm)$/.test(key.slice(prefix.length))) {
        reminders.push({ bucket, key });
      } else {
        // Neither a private location nor an unvalidated path can enter browser storage.
        reminders.push({ id, role });
      }
    }
  }
  return { reminders, acknowledged };
}

/** During a connection failure show only a last-known count. Never display
 * a location or enable a recovery action using data read from localStorage. */
export function cachedReminderCount(key: string, storage: () => ReminderStorage = () => window.localStorage) {
  try {
    const rows: unknown = JSON.parse(storage().getItem(key) ?? "null");
    if (!Array.isArray(rows)) return null;
    const seen = new Set<string>();
    for (const row of rows) {
      if (typeof row?.bucket === "string" && typeof row.key === "string" && row.key.startsWith("u/photography/")) {
        seen.add(JSON.stringify([row.bucket, row.key]));
      } else if (typeof row?.id === "string" && typeof row.role === "string") {
        seen.add(JSON.stringify([row.id, row.role]));
      } else return null;
    }
    return seen.size || null;
  } catch {
    return null;
  }
}

/** Replace even corrupt data. Never use browser-supplied paths for display or requests.
 * Avoid redundant writes so a storage event in another tab cannot create a loop. */
export function reconcileReminders(
  key: string, reminders: Reminder[], storage: () => ReminderStorage = () => window.localStorage,
) {
  try {
    const store = storage();
    const previous = store.getItem(key);
    const next = reminders.length ? JSON.stringify(reminders) : null;
    if (previous !== next) {
      if (next === null) store.removeItem(key);
      else store.setItem(key, next);
    }
    return true;
  } catch {
    return false;
  }
}
