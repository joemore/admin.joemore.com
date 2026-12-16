import { mediaRequest } from "../media/client";
import type { CleanupTask, PhotographyView, TrashItem, TrashResult } from "@/lib/photography/types";

export type TrashAction =
  | { kind: "trash"; item: PhotographyView; onDeleted?: () => void }
  | { kind: "restore"; item: TrashItem }
  | { kind: "purge"; item: TrashItem }
  | { kind: "verify"; item: TrashItem; task: CleanupTask }
  | { kind: "retry"; item: TrashItem; task?: CleanupTask };

/** A location from the recovery view must never be sent back as authority to delete. */
export async function requestTrashAction(action: TrashAction, filename?: string) {
  const { kind, item } = action;
  const task = "task" in action ? action.task : undefined;
  if (kind === "purge" && filename !== item.original_filename) throw new Error("Enter the original filename exactly.");
  const path = `/api/photography/${item.id}${kind === "trash" ? "" : "/" + kind}`;
  return mediaRequest<TrashResult>(path, {
    method: kind === "trash" ? "DELETE" : "POST",
    body: JSON.stringify({
      confirm: true, expected_updated_at: item.updated_at,
      ...(kind === "purge" ? { filename } : {}),
      ...(task ? { role: task.role } : {}),
    }),
  });
}
