import { categories, checklist } from "./checklist";
import type { Change } from "./types";
import type { Product } from "./reference";

// One resumable update per product. A new ID prevents an old tab from
// overwriting a more recent job. Never save request text, scope or evidence.
export type Progress = { started: number; changes: Change[]; ticks: string[] };

export function progressKey(p: Product) {
  return "software:guide:v1:" + p.id + ":" + (p.studio_scene_id ?? "");
}

export function newUpdate(started = Date.now()): Progress {
  return { started, changes: [], ticks: [] };
}

export function readProgress(raw: string | null): Progress | null {
  try {
    const data = JSON.parse(raw ?? "null");
    if (!data || !Number.isSafeInteger(data.started) || !Array.isArray(data.changes) || !Array.isArray(data.ticks)) return null;
    return {
      started: data.started,
      changes: categories.map(c => c.id).filter(id => data.changes.includes(id)),
      ticks: checklist([]).map(c => c.id).filter(id => data.ticks.includes(id)),
    };
  } catch {
    return null;
  }
}

export function toggle<T>(items: T[], id: T): T[] {
  return items.includes(id) ? items.filter(v => v !== id) : [...items, id];
}
