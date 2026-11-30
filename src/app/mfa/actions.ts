"use server";

import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getClientAccessState } from "@/lib/auth/access";
import { accessRedirect } from "@/lib/auth/policy";
import { totpAttempt, type ChallengeResult, type EnrollmentResult } from "@/lib/auth/mfa";

async function mfaContext() {
  const client = await createServerSupabaseClient({ writableCookies: true });
  if (!client) redirect("/connection-error");
  const state = await getClientAccessState(client);
  if (state.status !== "mfa") redirect(accessRedirect(state) ?? "/dashboard");
  return { client, state };
}

export async function enrollAuthenticator(): Promise<EnrollmentResult> {
  const { client, state } = await mfaContext();
  if (state.pinnedFactorId || state.verifiedTotp.length) {
    return { error: "Use your registered authenticator. Contact the operator if you have lost it." };
  }
  try {
    const { data, error } = await client.auth.mfa.enroll({ factorType: "totp", issuer: "Joemore Admin" });
    if (error || !data) return { error: "Setup could not start. Try again or contact the operator." };
    const prefix = "data:image/svg+xml;utf-8,";
    if (!data.totp.qr_code.startsWith(prefix)) return { error: "The authentication service returned an unreadable QR code." };
    const qrCode = "data:image/svg+xml;base64," + Buffer.from(data.totp.qr_code.slice(prefix.length)).toString("base64");
    return { factorId: data.id, qrCode };
  } catch {
    return { error: "Authenticator setup is temporarily unavailable." };
  }
}

export async function verifyAuthenticator(_previous: ChallengeResult, form: FormData): Promise<ChallengeResult> {
  const { client, state } = await mfaContext();
  const attempt = totpAttempt(form.get("factorId"), form.get("code"), state.pinnedFactorId);
  if (!attempt) return { error: "Select your authenticator and enter its six-digit code." };
  try {
    const { error } = await client.auth.mfa.challengeAndVerify(attempt);
    if (error?.status === 429) return { error: "Too many attempts. Wait before entering a fresh code." };
    if (error) return { error: "That code was invalid or expired. Enter the current code from your authenticator." };
  } catch {
    return { error: "The authentication service is unavailable. Try again shortly." };
  }

  // Authorization is decided again after the cookie is upgraded. A first proof
  // only establishes possession; independent operator approval pins this factor.
  const refreshed = await getClientAccessState(client);
  if (refreshed.status === "mfa" && !refreshed.pinnedFactorId) return { confirmedId: attempt.factorId };
  if (refreshed.status === "mfa") return { error: "The session could not be matched to your approved authenticator. Contact the operator." };
  redirect(accessRedirect(refreshed) ?? "/dashboard");
}
