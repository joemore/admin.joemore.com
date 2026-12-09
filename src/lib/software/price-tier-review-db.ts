import "server-only";
import { MediaError } from "../media/types";
import { createSoftwareServiceDb } from "./service-db";

/** Use isolated price data with the operator's existing Admin session in next dev. */
export function priceTierReviewDb(defaultDb: ReturnType<typeof createSoftwareServiceDb>) {
  const url = process.env.PRICE_TIER_REVIEW_URL;
  const key = process.env.PRICE_TIER_REVIEW_SERVICE_KEY;
  if (url === undefined && key === undefined) return defaultDb;
  if (process.env.NODE_ENV !== "development" || !url || !key || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(url)) {
    throw new MediaError("Check the local price-tier review database configuration.", 503);
  }
  return createSoftwareServiceDb(url, key);
}
