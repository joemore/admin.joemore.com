import { NewOrder } from "@/components/software/new-order";
import { requireAdmin } from "@/lib/auth/access";

export const metadata = { title: "Create test order" };

export default async function NewOrderPage() {
  await requireAdmin();
  return <NewOrder />;
}
