import test from "node:test";
import assert from "node:assert/strict";
import { captureLabel, photographySort, readSort, saveSort, sortLabels } from "../src/components/photography/sorting";

test("validated photography sorting works without writable storage", () => {
  for (const sort of Object.keys(sortLabels)) assert.equal(photographySort(sort), sort);
  for (const bad of [null, "toString", "__proto__", "bad", ""]) assert.equal(photographySort(bad), "taken");
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    let choice = "";
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      setItem(_key: string, value: string) { choice = value; }, getItem() { return choice; },
    } });
    saveSort("taken_oldest");
    assert.equal(readSort(), "taken_oldest");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
    assert.equal(readSort(), "taken");
    assert.doesNotThrow(() => saveSort("oldest"));
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("capture label keeps a wall clock unchanged and uses UTC for an instant alone", () => {
  const date_taken = "2026-01-01T00:10:00+02:00";
  assert.equal(captureLabel({ date_taken, capture_local: "2026-01-01T00:10:00" }), "2026-01-01");
  assert.equal(captureLabel({ date_taken, capture_local: null }), "2025-12-31");
  assert.equal(captureLabel({ date_taken: "2025-12-31T23:45:00-01:00", capture_local: null }), "2026-01-01");
  assert.equal(captureLabel({ date_taken: null, capture_local: null }), "Capture date unknown");
});
