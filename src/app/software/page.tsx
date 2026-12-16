import { SoftwareLibrary } from "@/components/software/library";
import { registry } from "@/lib/software/release-guide/registry";
import { requireAdmin } from "@/lib/auth/access";

export const metadata = { title: "Software Downloads" };

export default async function SoftwarePage() {
  await requireAdmin();
  return <SoftwareLibrary registry={registry} />;
}
