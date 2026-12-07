import { SoftwareProduct } from "@/components/software/product";
import { requireAdmin } from "@/lib/auth/access";

export const metadata = { title: "Software product" };

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  return <SoftwareProduct key={id} id={id} />;
}
