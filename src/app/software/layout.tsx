import { AdminShell } from "@/components/layout/admin-shell";
import { requireAdmin } from "@/lib/auth/access";
import "@/components/media/media.css";
import "@/components/software/software.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SoftwareLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell admin={await requireAdmin()}>{children}</AdminShell>;
}
