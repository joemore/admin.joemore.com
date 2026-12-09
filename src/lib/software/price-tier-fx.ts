import { parseFxFeed, type FxObservation } from "./price-tier-domain";
import type { FxRow } from "./price-tier-types";

const refreshInterval = 20 * 60 * 60 * 1000;
const retryInterval = 5 * 60 * 1000;

type FxStore = {
  latest: () => Promise<FxRow[]>;
  insertObservations: (rows: FxObservation[]) => Promise<void>;
};
type RefreshResult = { rates: FxObservation[]; warning: string | null };

// Every authorised request in this server process shares the same in-flight fetch.
// The database primary key also deduplicates observations across processes.
export function createFxRefresher(request: typeof fetch = fetch, now = Date.now) {
  let lastSet: string | undefined;
  let refresh: ReturnType<typeof createQuoteRefresher>;
  return (store: FxStore, force: boolean, quotes: readonly string[]) => {
    const key = quotes.join(",");
    if (!key) return Promise.resolve({ rates: [], warning: null });
    if (key !== lastSet) {
      lastSet = key;
      refresh = createQuoteRefresher(request, now, quotes);
    }
    return refresh(store, force);
  };
}

function createQuoteRefresher(request: typeof fetch, now: () => number, quotes: readonly string[]) {
  const feed = "https://api.frankfurter.dev/v2/rates?base=GBP&quotes=" + quotes.join(",") + "&providers=ecb";
  let pending: Promise<RefreshResult> | null = null;
  let automaticRetryAfter = 0;
  let lastWarning: string | null = null;

  async function fetchAndStore(store: FxStore, cached: FxRow[], time: number): Promise<RefreshResult> {
    let rows: FxObservation[];
    try {
      const res = await request(feed, {
        cache: "no-store", signal: AbortSignal.timeout(5_000), headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error("Feed unavailable");
      rows = parseFxFeed(await res.json(), quotes, new Date(time));
    } catch {
      lastWarning = "The exchange rate feed is unavailable. Cached rates and manual price editing are available.";
      automaticRetryAfter = time + retryInterval;
      return { rates: cached, warning: lastWarning };
    }

    await store.insertObservations(rows);
    const missing = quotes.filter((currency) => !rows.some((row) => row.currency === currency));
    lastWarning = missing.length ? `The feed omitted ${missing.join(", ")}. Showing the latest available observations.` : null;
    automaticRetryAfter = time + (lastWarning ? retryInterval : refreshInterval);
    return { rates: await store.latest(), warning: lastWarning };
  }

  return async (store: FxStore, force: boolean) => {
    if (pending) return pending;
    const cached = await store.latest();
    if (pending) return pending;
    const time = now();
    if (!force && time < automaticRetryAfter) return { rates: cached, warning: lastWarning };
    if (!force && !lastWarning && quotes.every(currency => cached.some(row =>
        row.currency === currency && time - Date.parse(row.fetched_at) < refreshInterval))) {
      return { rates: cached, warning: null };
    }
    pending = fetchAndStore(store, cached, time).finally(() => { pending = null; });
    return pending;
  };
}
