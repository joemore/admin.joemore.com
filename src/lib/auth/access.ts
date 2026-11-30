import "server-only";

import { headers } from "next/headers";
import { accessSubject } from "./cloudflare";
import { createAdminDatabaseClient } from "../supabase/admin-backend";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "../supabase/server";
import type { Database } from "../supabase/database.types";
import {
  accessRedirect,
  resolveAccess,
  type AccessState,
  type AdminIdentity,
} from "./policy";

export type { AccessState, AdminIdentity } from "./policy";

/** Fresh identity and live membership on every check; no persistent caching. */
export async function getClientAccessState(
  client: SupabaseClient<Database>,
): Promise<AccessState> {
  return resolveAccess({
    async getVerifiedUser() {
      // The cookie supplies only a bearer token. Both verifiers operate on this exact token.
      const session = await client.auth.getSession();
      const token = session.data.session?.access_token;
      if (session.error || !token) return { data: null, error: session.error };
      const [identity, claimsResult] = await Promise.all([client.auth.getUser(token), client.auth.getClaims(token)]);
      if (identity.error || claimsResult.error) return { data: null, error: identity.error || claimsResult.error };
      const user = identity.data.user;
      const claims = claimsResult.data?.claims;
      if (!user || !claims || claims.sub !== user.id || claims.role !== "authenticated" ||
          ![claims.aud].flat().includes("authenticated") || typeof claims.session_id !== "string") {
        return { data: null, error: { code: "bad_jwt" } };
      }
      const verifiedTotp = (user.factors ?? []).filter(f => f.factor_type === "totp" && f.status === "verified")
        .map(f => ({ id: f.id, label: f.friendly_name || "Authenticator" }));
      return { data: { id: user.id, email: user.email, is_anonymous: user.is_anonymous,
        sessionId: claims.session_id, aal: claims.aal, verifiedTotp }, error: null };
    },
    getAccessSubject: async () => accessSubject((await headers()).get("cf-access-jwt-assertion")),
    async getContext(actor) {
      return createAdminDatabaseClient().rpc("admin_session_context", actor);
    },
  });
}

export async function getAccessState(): Promise<AccessState> {
  const client = await createServerSupabaseClient();
  return client ? getClientAccessState(client) : { status: "configuration" };
}

/** Call in every protected page, action, and route handler that reads private data. */
export async function requireAdmin(): Promise<AdminIdentity> {
  const state = await getAccessState();
  if (state.status === "admin") return state.admin;
  redirect(accessRedirect(state)!);
}
