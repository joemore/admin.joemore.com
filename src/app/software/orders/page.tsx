import { OrderList } from "@/components/software/orders";
import { requireAdmin } from "@/lib/auth/access";
import { orderFilter } from "@/lib/software/order-types";

export const metadata = { title: "Software orders" };

export default async function OrdersPage({ searchParams }: PageProps<"/software/orders">) {
  await requireAdmin();
  const filter = orderFilter((await searchParams).filter);
  return <OrderList filter={filter} />;
}
