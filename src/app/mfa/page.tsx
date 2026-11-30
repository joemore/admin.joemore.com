import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAccessState } from "@/lib/auth/access";
import { accessRedirect } from "@/lib/auth/policy";
import { AuthFrame } from "@/components/auth/auth-frame";
import { MfaForm } from "@/components/auth/mfa-form";
import { SignOutButton } from "@/components/auth/sign-out-button";

export const metadata: Metadata = { title: "Verify your authenticator" };
export const dynamic = "force-dynamic";

export default async function MfaPage() {
  const state = await getAccessState();
  if (state.status !== "mfa") redirect(accessRedirect(state) ?? "/dashboard");
  return (
    <AuthFrame>
      <h2>Verify your authenticator</h2>
      <MfaForm pinnedFactorId={state.pinnedFactorId} verifiedTotp={state.verifiedTotp} />
      <div className="state-actions"><SignOutButton /></div>
    </AuthFrame>
  );
}
