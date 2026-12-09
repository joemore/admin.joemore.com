import { PriceTiers } from "@/components/software/price-tiers";
import { requireAdmin } from "@/lib/auth/access";
import { getSupabaseConfig } from "@/lib/supabase/config";
import "@/components/software/price-tiers.css";

export const metadata = { title: "Price tiers" };

export default async function PriceTiersPage() {
  await requireAdmin();
  const catalogue = getSupabaseConfig();
  const reviewUrl = process.env.PRICE_TIER_REVIEW_URL;
  const isolatedReview = process.env.NODE_ENV === "development" && Boolean(reviewUrl && catalogue.configured && catalogue.url !== reviewUrl);
  return <PriceTiers isolatedReview={isolatedReview} />;
}
