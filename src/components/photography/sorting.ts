import type { PhotographyView } from "@/lib/photography/types";

export const sortLabels = {
  taken: "Date taken · Newest first",
  taken_oldest: "Date taken · Oldest first",
  newest: "Date added · Newest first",
  oldest: "Date added · Oldest first",
  title: "Title A–Z",
};

export function photographySort(value: string | null) {
  return value && Object.hasOwn(sortLabels, value) ? value as keyof typeof sortLabels : "taken";
}

const preference = "photography.sort.v1";
export function readSort() {
  try { return photographySort(localStorage.getItem(preference)); }
  catch { return "taken"; }
}

export function saveSort(value: string) {
  try { localStorage.setItem(preference, photographySort(value)); }
  catch { /* The in-memory choice still works without browser storage. */ }
}

// Match photography_list's wall-clock / UTC fallback, including year boundaries.
export function captureLabel(item: Pick<PhotographyView, "capture_local" | "date_taken">) {
  if (item.capture_local) return item.capture_local.slice(0, 10);
  if (item.date_taken) return new Date(item.date_taken).toISOString().slice(0, 10);
  return "Capture date unknown";
}
