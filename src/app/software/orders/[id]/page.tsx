import { OrderDetails } from "@/components/software/orders";
import { requireAdmin } from "@/lib/auth/access";
import { orderFilter } from "@/lib/software/order-types";

export const metadata = { title: "Order details" };

export default async function OrderPage({ params, searchParams }: PageProps<"/software/orders/[id]">) {
  await requireAdmin();
  const { id } = await params;
  return <OrderDetails key={id} id={id} filter={orderFilter((await searchParams).filter)} />;
}
