"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getClientAccessState } from "@/lib/auth/access";
import { accessRedirect } from "@/lib/auth/policy";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function verifyAuthenticator(_previous: string, form: FormData): Promise<string> {
  const client = await createServerSupabaseClient({ writableCookies: true });
  if (!client) redirect("/connection-error");
  const state = await getClientAccessState(client);
  if (state.status !== "mfa") redirect(accessRedirect(state) ?? "/dashboard");
  const code = form.get("code");
  const factorId = form.get("factorId");
  if (typeof code !== "string" || !/^[0-9]{6}$/.test(code) ||
      typeof factorId !== "string" || !state.factors.some(f => f.id === factorId)) {
    return "Select an authenticator and enter its six-digit code.";
  }

  try {
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
    if (error?.status === 429) return "Too many attempts. Wait a moment before trying again.";
    if (error && (!error.status || error.status >= 500)) return "Verification is unavailable. Try again shortly.";
    if (error) return "That code was invalid or expired. Enter the current code from your authenticator.";
  } catch {
    return "Verification is unavailable. Try again shortly.";
  }

  const refreshed = await getClientAccessState(client);
  if (refreshed.status === "mfa") return "Your session could not be verified. Please sign in again.";
  revalidatePath("/", "layout");
  redirect(accessRedirect(refreshed) ?? "/dashboard");
}
