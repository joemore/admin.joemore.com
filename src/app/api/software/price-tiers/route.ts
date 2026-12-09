import { MediaError } from "@/lib/media/types";
import { body, json, softwareRoute } from "@/lib/software/api";
import { priceTierReviewDb } from "@/lib/software/price-tier-review-db";
import { mutatePriceTier, priceTierHistory, priceTierRateHistory, priceTierSnapshot, productTierOptions, refreshPriceTierRates } from "@/lib/software/price-tiers";

export function GET(request: Request) {
  return softwareRoute(request, async (ctx) => {
    const options = new URL(request.url).searchParams;
    // Product assignments must come from the catalogue database, even during an isolated tier review.
    if (options.get("product_options") === "1") return json(await productTierOptions(ctx.db));
    const db = priceTierReviewDb(ctx.db);
    if (options.get("observations") === "1") {
      return json(await priceTierRateHistory(db, options.get("currency"), options.get("before")));
    }
    const tier = options.get("history");
    if (tier !== null) return json(await priceTierHistory(db, tier, options.get("currency"), options.get("before")));
    return json(await priceTierSnapshot(db));
  });
}

export function POST(request: Request) {
  return softwareRoute(request, async (ctx) => {
    const input = await body(request);
    const db = priceTierReviewDb(ctx.db);
    if (input.action === "refresh") {
      if (typeof input.force !== "boolean") throw new MediaError("Choose an automatic or manual refresh.");
      return json(await refreshPriceTierRates(db, input.force));
    }
    return json(await mutatePriceTier(db, input, ctx.admin.userId), input.action === "create" ? 201 : 200);
  });
}
