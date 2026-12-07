import { OrderDetails } from "@/components/software/orders";
import { requireAdmin } from "@/lib/auth/access";

export const metadata = { title: "Order details" };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  return <OrderDetails key={id} id={id} />;
}
