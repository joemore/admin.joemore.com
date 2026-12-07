import { NewProduct } from "@/components/software/product-form";
import { requireAdmin } from "@/lib/auth/access";

export const metadata = { title: "New software product" };

export default async function NewSoftwareProductPage() {
  await requireAdmin();
  return <NewProduct />;
}
