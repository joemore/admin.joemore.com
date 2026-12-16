import type { AdminIdentity } from "../auth/policy";
import { assertAssetId } from "../media/http-policy";
import { publicUrl } from "../media/keys";
import { MediaError } from "../media/types";
import { assertPhotographyOwner, fileColumns, isPublicRole, publicColumns, safePhotographyKey } from "./object-keys";
import type { PhotographyStorage } from "./storage";
import type { CleanupRole, CleanupTask, DeletionState, PendingFile, PhotographyItem, TrashItem, TrashResult } from "./types";

export type TrashOperation = "trash" | "restore" | "purge" | "retry" | "verify";
export interface TrashStore {
  getForDeletion(id: string): Promise<PhotographyItem | null>;
  trash(): Promise<PhotographyItem[]>;
  updateDeletion(row: PhotographyItem, patch: Partial<PhotographyItem>): Promise<PhotographyItem | null>;
  removeTrashed(row: PhotographyItem): Promise<boolean>;
}

type Operator = Pick<AdminIdentity, "role" | "userId">;
type Dependencies = PhotographyStorage & { store: TrashStore; admin: Operator; now?: () => Date };
const messages = {
  pending: "Cleanup was started. Check the object before assuming it is gone.",
  unsafe: "Unexpected object path or role. Do not delete. Investigate this record.",
  ownership: "The asset-id marker does not match. Do not delete this object. Investigate ownership.",
  read: "R2 could not verify the object. Check access and confirm its asset-id before taking any action.",
  delete: "R2 did not confirm removal. Check the object or retry.",
  exists: "The object still exists. It remains pending.",
};
const roles = Object.keys(fileColumns) as CleanupRole[];

export function assertCleanupAccess(admin: Operator) {
  if (!admin.userId || !["admin", "super_admin"].includes(admin.role)) {
    throw new MediaError("Administrator access is required for photography cleanup.", 403);
  }
}

function conflict(message = "This item changed or is busy. Refresh before trying again."): never {
  throw new MediaError(message, 409, "state_conflict");
}

function validateOperation(operation: TrashOperation, body: Record<string, unknown>) {
  const allowed = ["confirm", "expected_updated_at"];
  if (operation === "purge") allowed.push("filename");
  if (operation === "retry" || operation === "verify") allowed.push("role");
  if (Object.keys(body).some((key) => !allowed.includes(key)) || body.confirm !== true ||
    typeof body.expected_updated_at !== "string" || !Number.isFinite(Date.parse(body.expected_updated_at))) {
    throw new MediaError("Confirm this operation with the item's last-saved timestamp.");
  }
  if (("role" in body || operation === "verify") && !roles.includes(body.role as CleanupRole)) {
    throw new MediaError("Choose a pending file role.");
  }
  return body.role as CleanupRole | undefined;
}

function stateOf(row: PhotographyItem): DeletionState {
  const state = row.deletion_state;
  if (!row.trashed_at || !Array.isArray(state.pending) || typeof state.purging !== "boolean" ||
    state.pending.some((file) => !roles.includes(file.role) || isPublicRole(file.role) === state.purging) ||
    new Set(state.pending.map((file) => file.role)).size !== state.pending.length) {
    conflict("The cleanup record needs investigation. Do not remove files.");
  }
  return state as DeletionState;
}

function pendingFiles(row: PhotographyItem, purging: boolean, timestamp: string): PendingFile[] {
  return roles.flatMap((role) => {
    const key = row[fileColumns[role]];
    return isPublicRole(role) !== purging && key !== null ? [{ role, key, code: "pending" as const, timestamp }] : [];
  });
}

function waiting(file: PendingFile, state: DeletionState) {
  return file.role === "original" && state.pending.length > 1;
}

export function createTrashService({ store, admin, config, privateBucket, privateR2, publicR2, now = () => new Date() }: Dependencies) {
  assertCleanupAccess(admin);
  const lease = () => new Date(now().getTime() + 120_000).toISOString();
  const uploadDeadline = (row: PhotographyItem) => Date.parse(row.upload_expires_at) + (config.signedUrlSeconds + 120) * 1000;
  const busyUntil = (state: DeletionState) => state.leaseUntil && Date.parse(state.leaseUntil) > now().getTime() ? state.leaseUntil : null;

  async function view(row: PhotographyItem): Promise<TrashItem> {
    const state = stateOf(row);
    const tasks = state.pending.map((file): CleanupTask => {
      const cdn = isPublicRole(file.role);
      const key = safePhotographyKey(row, file.role, file.key) ? file.key : null;
      const code = key ? file.code : "unsafe";
      return {
        role: file.role, scope: cdn ? "public" : "private", bucket: cdn ? config.bucket : privateBucket,
        key, url: cdn && key ? publicUrl(config.publicBaseUrl, key) : null,
        reason: messages[code], timestamp: file.timestamp, blocked: !key || code === "ownership" || code === "unsafe",
        acknowledged: !!file.acknowledgedBy?.includes(admin.userId), waiting: waiting(file, state),
      };
    });
    const { id, title, original_filename, media_type, width, height, updated_at } = row;
    const expires = uploadDeadline(row);
    return {
      id, title, original_filename, media_type, width, height, updated_at, trashed_at: row.trashed_at!,
      purging: state.purging, tasks, retry_at: busyUntil(state),
      purge_after: expires > now().getTime() ? new Date(expires).toISOString() : null,
      thumbnail_url: !state.purging && safePhotographyKey(row, "thumbnail", row.thumbnail_key)
        ? await privateR2.previewUrl(row.thumbnail_key).catch(() => null) : null,
    };
  }

  async function save(row: PhotographyItem, patch: Partial<PhotographyItem>) {
    // The touch trigger supplies a *new* microsecond version on every write.
    // Always pass that exact value to the next CAS, never a JS Date round trip.
    const next = await store.updateDeletion(row, patch);
    if (!next) conflict();
    return next;
  }

  async function attempt(row: PhotographyItem, file: PendingFile, manual: boolean): Promise<PendingFile | null> {
    const { key, role } = file;
    const failed = (code: PendingFile["code"]): PendingFile => ({
      key, role, code, timestamp: now().toISOString(),
      ...(code === "read" ? { acknowledgedBy: [...new Set([...(file.acknowledgedBy || []), ...(manual ? [admin.userId] : [])])] } : {}),
    });
    if (!busyUntil(stateOf(row))) conflict("Cleanup lease expired. Refresh and retry.");
    if (!safePhotographyKey(row, role, key)) return failed("unsafe");
    const r2 = isPublicRole(role) ? publicR2 : privateR2;
    let head;
    try { head = await r2.head(key); }
    catch {
      // A subsequent outage cannot erase a known conflict or turn a blocked
      // object into a candidate for manual removal.
      return failed(file.code === "ownership" || file.code === "unsafe" ? file.code : "read");
    }
    if (!head) return null; // The adapter maps only an explicit 404 to null.
    try { assertPhotographyOwner(row.id, head.metadata); }
    catch { return failed("ownership"); }
    // A former mismatch needs an inspection-only pass before deletion is allowed.
    if (manual || file.code === "ownership" || file.code === "unsafe") return failed("exists");
    if (!busyUntil(stateOf(row))) conflict("Cleanup lease expired. Refresh and retry.");
    try { await r2.remove(key); }
    catch { return failed("delete"); }
    return null;
  }

  async function run(id: string, operation: TrashOperation, body: Record<string, unknown>): Promise<TrashResult> {
    const role = validateOperation(operation, body);
    let row = await store.getForDeletion(assertAssetId(id));
    if (!row) throw new MediaError("Photograph or video not found.", 404);
    if (row.updated_at !== body.expected_updated_at || row.storage_status !== "ready") conflict();
    if (row.publish_until && Date.parse(row.publish_until) > now().getTime()) {
      conflict(`A publication copy may still be finishing. Refresh and retry after ${row.publish_until}.`);
    }
    const timestamp = now().toISOString();
    if (operation === "trash") {
      if (row.trashed_at) conflict();
      row = await save(row, {
        status: "draft", published_at: null, allow_original_download: false, error_message: null,
        trashed_at: timestamp, publish_until: null,
        deletion_state: { purging: false, pending: pendingFiles(row, false, timestamp), leaseUntil: lease() },
      });
    } else {
      if (!row.trashed_at) conflict("This item is no longer in Trash.");
      const state = stateOf(row);
      if (busyUntil(state)) conflict(`Cleanup is in progress. Retry after ${state.leaseUntil}.`);
      if (operation === "restore" || operation === "purge") {
        if (state.purging || state.pending.length || row.public_key || row.public_thumbnail_key || row.public_poster_key) {
          conflict("Finish pending cleanup first. Permanent deletion cannot be reversed.");
        }
        if (operation === "restore") {
          await save(row, { trashed_at: null, deletion_state: {}, status: "draft", published_at: null, allow_original_download: false });
          return { status: "restored", item: null, message: "Restored as a draft. Downloads remain disabled." };
        }
        if (row.original_filename !== body.filename) throw new MediaError("Enter the exact original filename to delete permanently.");
        const expires = uploadDeadline(row);
        if (!Number.isFinite(expires) || expires > now().getTime()) {
          conflict("Wait for signed upload permissions to expire before permanent deletion.");
        }
        row = await save(row, { deletion_state: { purging: true, pending: pendingFiles(row, true, timestamp), leaseUntil: lease() } });
      } else {
        if (role && !state.pending.some((file) => file.role === role && !waiting(file, state))) {
          conflict("That file is not waiting for action or earlier files are still pending.");
        }
        row = await save(row, { deletion_state: { ...state, leaseUntil: lease() } });
      }
    }

    // Checkpoint each outcome before attempting the next role. A crash between
    // R2 and Postgres leaves the old key pending for a harmless HEAD on retry.
    let message = "";
    for (const target of roles) {
      const state = stateOf(row);
      const file = state.pending.find((entry) => entry.role === target);
      if (!file || (role && role !== target) || waiting(file, state)) continue;
      const result = await attempt(row, file, operation === "verify");
      if (result && role) message = messages[result.code];
      const pending = state.pending.filter((entry) => entry.role !== target);
      if (result) pending.push(result);
      row = await save(row, {
        deletion_state: { ...state, pending, leaseUntil: lease() },
        ...(!result && isPublicRole(target) ? { [publicColumns[target]]: null } : {}),
      });
    }
    const state = stateOf(row);
    if (state.purging && !state.pending.length) {
      if (!await store.removeTrashed(row)) conflict();
      return { status: "purged", item: null, message: "Private files and library metadata deleted permanently. NAS files are unaffected." };
    }
    row = await save(row, { deletion_state: { ...state, leaseUntil: null } });
    const item = await view(row);
    if (item.tasks.length) {
      const warning = item.purging ? "Private cleanup is incomplete. Resume it in R2 cleanup." : "In Trash. An old public URL may still work. Review R2 cleanup.";
      return { status: "pending", item, message: [message, warning].filter(Boolean).join(" ") };
    }
    return { status: "trashed", item, message: "In Trash. Public storage is clear. Cached copies may still be available." };
  }

  return {
    run,
    async list() {
      const rows = await store.trash();
      const items = await Promise.all(rows.sort((a, b) => Date.parse(b.trashed_at!) - Date.parse(a.trashed_at!)).map(view));
      return { adminId: admin.userId, items };
    },
  };
}
