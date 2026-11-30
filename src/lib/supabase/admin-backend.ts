import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./config";
import { supabaseFetch } from "./fetch";
import type { AdminActor, Database } from "./database.types";

/** PostgREST receives a dedicated database role. No user session or Auth admin key. */
export function createAdminDatabaseClient(actor?: AdminActor) {
  const config = getSupabaseConfig();
  const jwt = process.env.ADMIN_DATABASE_JWT?.trim();
  if (!config.configured || !jwt) throw new Error("Admin database credential is unavailable.");
  return createClient<Database>(config.url, config.publishableKey, {
    accessToken: async () => jwt,
    global: {
      fetch: supabaseFetch,
      headers: actor ? {
        "x-admin-user-id": actor.p_user_id,
        "x-admin-session-id": actor.p_session_id,
        "x-admin-access-subject": actor.p_access_subject,
      } : {},
    },
  });
}
