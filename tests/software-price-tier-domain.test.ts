import assert from "node:assert/strict";
import test from "node:test";
import { priceWriteInput } from "../src/lib/software/price-tier-input";
import {
  gbpEquivalent,
  marginEstimate,
  movementLevel,
  movementPercent,
  parseFxFeed,
  parsePriceMinor,
  positioningPercent,
  rateStatus,
} from "../src/lib/software/price-tier-domain";

test("prices accept exact minor units through the PostgreSQL integer limit", () => {
  assert.equal(parsePriceMinor("1"), 100);
  assert.equal(parsePriceMinor(" 0001.1 "), 110);
  assert.equal(parsePriceMinor(".01"), 1);
  assert.equal(parsePriceMinor("16.15"), 1615);
  assert.equal(parsePriceMinor("21474836.47"), 2147483647);
  for (const input of ["0", "0.00", "-1", "", ".", "1.000", "1,00", "1e1", "NaN",
    "21474836.48", "9".repeat(400), 1.99, null]) {
    assert.equal(parsePriceMinor(input), null, String(input));
  }
});

test("partial feed accepts valid GBP quotes and uses each currency and observation date once", () => {
  const now = new Date("2026-12-09T14:00:00Z");
  const brl = { base: "GBP", quote: "BRL", date: "2026-12-08", rate: 7.5 };
  const rows = [
    brl, { ...brl, rate: 9 }, { ...brl, date: "2026-12-09", rate: 8.25 },
    { ...brl, quote: "USD", rate: 1.25 }, { ...brl, base: "USD" }, { ...brl, quote: "EUR" },
    { ...brl, date: "2026-02-30" }, { ...brl, date: "2026-12-10" },
    { ...brl, rate: "7.5" }, { ...brl, rate: 0 }, { ...brl, rate: Infinity },
    { ...brl, rate: 1e10 }, { ...brl, rate: 1e-15 }, null,
  ];
  assert.deepEqual(parseFxFeed(rows, ["BRL", "USD"], now), [
    { currency: "BRL", observed_on: "2026-12-08", units_per_gbp: 7.5 },
    { currency: "BRL", observed_on: "2026-12-09", units_per_gbp: 8.25 },
    { currency: "USD", observed_on: "2026-12-08", units_per_gbp: 1.25 },
  ]);
  for (const invalid of [undefined, { error: "unavailable" }, [], [{ ...brl, rate: -1 }]]) {
    assert.throws(() => parseFxFeed(invalid, ["BRL", "USD"], now));
  }
});

test("currency precision governs validation, conversion and positioning", () => {
  assert.equal(parsePriceMinor("1500", 0), 1500);
  assert.equal(parsePriceMinor("2147483647", 0), 2147483647);
  for (const value of ["1500.50", "1500.00", ".1", "2147483648"]) assert.equal(parsePriceMinor(value, 0), null);
  assert.equal(parsePriceMinor("79.90", 2), 7990);
  assert.equal(parsePriceMinor("1.125", 3), 1125);
  assert.equal(gbpEquivalent(1500, 150, 0), 10);
  assert.equal(positioningPercent(1500, 150, 2000, 0), -50);
  assert.equal(marginEstimate(gbpEquivalent(1500, 150, 0), "3", ".20", "1.50")?.contributionGbp, 8);
});

test("RPC payloads whitelist pricing fields, preserve comparison tokens and exclude user-supplied identities", () => {
  const registry = ["GBP", "JPY", "CNY"].map((code, display_position) => ({
    code, display_name: code, minor_units: code === "JPY" ? 0 : 2, display_position, enabled: code !== "CNY", revision: 1,
  }));
  const id = "2309485a-3e39-46e3-bbaa-3f52376e318f";
  const source = { action: "price", id, currency: "JPY", revision: null, updated_at: null, amount: "1500",
    p_actor: "spoof", actor_id: "spoof", p_data: { amount_minor: 900 }, expected_minor_units: 7 };
  const expected = { id, currency: "JPY", revision: null, updated_at: null, amount_minor: 1500, expected_minor_units: 0 };
  assert.deepEqual(priceWriteInput(source, registry), { action: "price", data: expected });
  assert.throws(() => priceWriteInput({ ...source, amount: "1500.50" }, registry), { status: 400 });
  assert.throws(() => priceWriteInput({ ...source, currency: "CNY" }, registry), { status: 409 });
  assert.throws(() => priceWriteInput({ ...source, revision: 1 }, registry), { status: 409 });
  assert.throws(() => priceWriteInput({ ...source, action: "currency", currency: "GBP", revision: 1, enabled: false }, registry));
  const updated_at = "2026-12-08T12:00:00.123456Z";
  assert.deepEqual(priceWriteInput({ ...source, action: "review", updated_at, revision: 1, reviewed_rate_on: "2026-12-08" }, registry),
    { action: "review", data: { id, currency: "JPY", updated_at, revision: 1, reviewed_rate_on: "2026-12-08" } });
});

test("Friday's observation covers the weekend and Monday before a new publication", () => {
  const friday = "2026-12-04";
  const on = (date: string) => new Date(date + "T13:37:00Z");
  assert.equal(rateStatus(friday, on(friday)), "current");
  for (const day of ["2026-12-05", "2026-12-06", "2026-12-07"]) {
    assert.equal(rateStatus(friday, on(day)), "weekend");
  }
  assert.equal(rateStatus(friday, on("2026-12-08")), "stale");
  assert.equal(rateStatus("2026-12-07", on("2026-12-08")), "current");
  for (const date of [null, undefined, "2026-02-30", "2026-12-09"]) {
    assert.equal(rateStatus(date, on("2026-12-08")), "missing");
  }
});

test("a fixed BRL price changes GBP value in both directions independently of regional positioning", () => {
  const fixedMinor = 7500;
  const reviewed = 7.50;
  const latest = 8.25;
  assert.equal(gbpEquivalent(fixedMinor, reviewed), 10);
  assert.equal(gbpEquivalent(fixedMinor, latest).toFixed(2), "9.09");
  const loss = movementPercent(reviewed, latest);
  assert.equal(loss.toFixed(1), "-9.1");
  assert.equal(movementLevel(loss), "review");
  assert.equal(movementPercent(latest, reviewed), 10);
  assert.equal(movementLevel(movementPercent(latest, reviewed)), "priority");
  assert.equal(movementPercent(latest, latest), 0);
  assert.equal(positioningPercent(fixedMinor, reviewed, 2000), -50);
  assert.equal(positioningPercent(fixedMinor, latest, 2000).toFixed(1), "-54.5");
  for (const sign of [-1, 1]) {
    assert.equal(movementLevel(sign * 4.9999), "none");
    assert.equal(movementLevel(sign * 5), "review");
    assert.equal(movementLevel(sign * 9.9999), "review");
    assert.equal(movementLevel(sign * 10), "priority");
  }
});

test("the margin estimate requires explicit assumptions and allows zeros and negative contribution", () => {
  assert.deepEqual(marginEstimate(10, "3", ".20", "1.50"), {
    grossGbp: 10, paymentFeesGbp: 0.5, variableCostGbp: 1.5, contributionGbp: 8, marginPercent: 80,
  });
  assert.equal(marginEstimate(10, "0", "0", "0")?.marginPercent, 100);
  assert.equal(marginEstimate(10, "0", "0", "15")?.contributionGbp, -5);
  assert.equal(marginEstimate(10, "0", "0", "15")?.marginPercent, -50);
  assert.equal(marginEstimate(10, "3.125", ".001", ".0004")?.paymentFeesGbp, .3135);
  for (const invalid of ["", " ", "-1", "NaN", "Infinity", "3%"]) {
    assert.equal(marginEstimate(10, invalid, "0", "0"), null);
    assert.equal(marginEstimate(10, "0", invalid, "0"), null);
    assert.equal(marginEstimate(10, "0", "0", invalid), null);
  }
  for (const invalid of [0, -10, Infinity, NaN]) {
    assert.equal(marginEstimate(invalid, "0", "0", "0"), null);
  }
});
