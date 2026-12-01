import "server-only";

import { headers } from "next/headers";
import { acceptsAccessRequest } from "./cloudflare";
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
      const session = await client.auth.getSession();
      const token = session.data.session?.access_token;
      if (session.error || !token) return { data: null, error: session.error };
      const [identity, claims] = await Promise.all([client.auth.getUser(token), client.auth.getClaims(token)]);
      if (identity.error || claims.error) return { data: null, error: identity.error || claims.error };
      const user = identity.data.user;
      const jwt = claims.data?.claims;
      if (!user || !jwt || jwt.sub !== user.id || !["aal1", "aal2"].includes(jwt.aal)) {
        return { data: null, error: { code: "bad_jwt" } };
      }
      return { data: { id: user.id, email: user.email, is_anonymous: user.is_anonymous, aal: jwt.aal,
        factors: (user.factors ?? []).filter(f => f.status === "verified") }, error: null };
    },
    hasCloudflareAccess: async () => acceptsAccessRequest(await headers()),
    async getMembership(userId) {
      return client
        .from("admin_users")
        .select("user_id, role, is_active, created_at, created_by")
        .eq("user_id", userId)
        .maybeSingle();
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
