import { PriceTiers } from "@/components/software/price-tiers";
import { requireAdmin } from "@/lib/auth/access";
import "@/components/software/price-tiers.css";

export const metadata = { title: "Price tiers" };

export default async function PriceTiersPage() {
  await requireAdmin();
  return <PriceTiers />;
}
