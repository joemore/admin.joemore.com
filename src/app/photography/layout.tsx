import { requireAdmin } from "@/lib/auth/access";
import { AdminShell } from "@/components/layout/admin-shell";
import { PhotographyTrashProvider } from "@/components/photography/trash";
import "@/components/media/media.css";
import "@/components/photography/photography.css";
import "@/components/photography/trash.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PhotographyLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const adminId = admin.role === "admin" || admin.role === "super_admin" ? admin.userId : null;
  return <AdminShell admin={admin}>
    <PhotographyTrashProvider adminId={adminId} key={adminId}>{children}</PhotographyTrashProvider>
  </AdminShell>;
}
