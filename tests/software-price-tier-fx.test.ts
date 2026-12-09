import test from "node:test";
import assert from "node:assert/strict";
import { createFxRefresher } from "../src/lib/software/price-tier-fx";
import type { FxObservation } from "../src/lib/software/price-tier-domain";
import type { FxRow } from "../src/lib/software/price-tier-types";

const day = "2026-12-08";
const now = Date.parse(day + "T18:00:00Z");
const quotes = ["USD", "AUD", "CAD", "BRL"];
const feedRows = quotes.map((quote, index) => ({
  base: "GBP", quote, date: day, rate: index + 1.25,
}));

function fxStore() {
  const records = new Map<string, FxRow>();
  return {
    latest: async () => [...records.values()],
    async insertObservations(rows: FxObservation[]) {
      for (const row of rows) {
        const key = row.currency + row.observed_on;
        if (!records.has(key)) records.set(key, { ...row, fetched_at: new Date(now).toISOString() });
      }
    },
  };
}

test("concurrent price-tier refreshes share a single bounded, four-currency ECB request", async () => {
  let calls = 0;
  const store = fxStore();
  const refresh = createFxRefresher(async (url, init) => {
    calls++;
    assert.equal(String(url), "https://api.frankfurter.dev/v2/rates?base=GBP&quotes=USD,AUD,CAD,BRL&providers=ecb");
    assert.ok(init?.signal instanceof AbortSignal);
    return Response.json([...feedRows, feedRows[0]]);
  }, () => now);
  const results = await Promise.all([refresh(store, false, quotes), refresh(store, true, quotes), refresh(store, true, quotes)]);
  assert.equal(calls, 1);
  for (const result of results) {
    assert.equal(result.rates.length, 4);
    assert.equal(result.warning, null);
  }
  await refresh(store, false, quotes);
  assert.equal(calls, 1);
  await refresh(store, true, quotes);
  assert.equal(calls, 2);
  assert.equal((await store.latest()).length, 4);
});

test("cached prices can use previous observations during an outage or partial response", async () => {
  let response: "outage" | "partial" | "complete" = "outage";
  let calls = 0;
  const store = fxStore();
  await store.insertObservations([{ currency: "BRL", observed_on: day, units_per_gbp: 7.5 }]);
  const refresh = createFxRefresher(async () => {
    calls++;
    if (response === "outage") throw new Error("offline");
    return Response.json(response === "partial" ? feedRows.slice(0, 2) : feedRows);
  }, () => now);
  const cached = await refresh(store, false, quotes);
  assert.match(cached.warning!, /unavailable/i);
  assert.equal(cached.rates[0].units_per_gbp, 7.5);
  assert.deepEqual(await refresh(store, false, quotes), cached);
  assert.equal(calls, 1);
  response = "partial";
  const partial = await refresh(store, true, quotes);
  assert.match(partial.warning!, /CAD, BRL/);
  assert.equal(partial.rates.length, 3);
  response = "complete";
  const complete = await refresh(store, true, quotes);
  assert.equal(complete.warning, null);
  assert.equal(complete.rates.find((row) => row.currency === "BRL")?.units_per_gbp, 7.5);
  const cold = createFxRefresher(async () => { throw new Error("Unexpected upstream request"); }, () => now);
  assert.deepEqual(await cold(store, false, quotes), complete);
});

test("changing currency availability creates a new quote set and refreshes newly enabled currencies", async () => {
  const store = fxStore();
  const requests: string[] = [];
  const registryCodes = ["EUR", "JPY", "MXN", "NZD"];
  const refresh = createFxRefresher(async (input) => {
    const codes = new URL(String(input)).searchParams.get("quotes")!;
    requests.push(codes);
    return Response.json(codes.split(",").map(quote => ({ base: "GBP", quote, date: day, rate: 2 })));
  }, () => now);
  await refresh(store, false, registryCodes);
  await refresh(store, false, registryCodes);
  const enabled = [...registryCodes, "CNY"];
  const result = await refresh(store, false, enabled);
  assert.equal(result.warning, null);
  assert.equal(result.rates.length, 5);
  assert.deepEqual(requests, ["EUR,JPY,MXN,NZD", "EUR,JPY,MXN,NZD,CNY"]);
  assert.deepEqual(await refresh(store, true, []), { rates: [], warning: null });
});
