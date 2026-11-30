import assert from "node:assert/strict";
import { test } from "node:test";
import { localInputValue, localInstants, sceneName, timeRemaining } from "../src/components/creations/time";

test("local input preserves the chosen date and offset across day boundaries and DST", () => {
  const originalZone = process.env.TZ;
  try {
    process.env.TZ = "America/Sao_Paulo";
    assert.equal(localInputValue(new Date("2026-12-02T01:30:20Z")), "2026-12-01T22:30:20");
    assert.deepEqual(localInstants("2026-12-01T22:30"), ["2026-12-02T01:30:00.000Z"]);
    process.env.TZ = "America/New_York";
    assert.deepEqual(localInstants("2026-03-08T02:30"), []);
    assert.deepEqual(localInstants("2026-11-01T01:30"), ["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
    process.env.TZ = "Australia/Lord_Howe";
    assert.deepEqual(localInstants("2026-04-05T01:45"), ["2026-04-04T14:45:00.000Z", "2026-04-04T15:15:00.000Z"]);
    assert.deepEqual(localInstants("2026-02-30T01:00"), []);
    assert.deepEqual(localInstants("not a date"), []);
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
});

test("the shared clock formats hours, minutes, the last seconds, and the expiry boundary", () => {
  const expiry = "2026-11-30T12:00:00.000Z";
  const end = Date.parse(expiry);
  for (const [ms, label] of [[(48 * 60 + 17) * 60_000, "48h 17m"], [3600_000, "1h 0m"],
    [60_000, "1m"], [59_000, "59s"], [1, "1s"], [0, "Expired"], [-5, "Expired"]] as const) {
    assert.equal(timeRemaining(expiry, end - ms), label);
  }
});

test("display titles match the Viewer catalogue and support additional scene IDs", () => {
  assert.equal(sceneName("gallery-of-you"), "Gallery of You");
  assert.equal(sceneName("command-center"), "Command Center");
  assert.equal(sceneName("kitchen-sink"), "Kitchen Sink");
  assert.equal(sceneName("another-scene"), "Another Scene");
});
