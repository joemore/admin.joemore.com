import { OrderList } from "@/components/software/orders";
import { requireAdmin } from "@/lib/auth/access";

export const metadata = { title: "Software orders" };

export default async function OrdersPage() {
  await requireAdmin();
  return <OrderList />;
}
