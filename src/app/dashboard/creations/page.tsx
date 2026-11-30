import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth/access";
import { CreationsDashboard } from "@/components/creations/dashboard";
import "@/components/creations/creations.css";

export const metadata: Metadata = { title: "Creations" };

export default async function CreationsPage() {
  const admin = await requireAdmin();
  return <CreationsDashboard canEdit={admin.role === "admin" || admin.role === "super_admin"} />;
}
