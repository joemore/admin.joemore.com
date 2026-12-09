import "server-only";
import { createClient } from "@supabase/supabase-js";
import { MediaError } from "../media/types";
import { getSupabaseConfig } from "../supabase/config";
import type { Database } from "../supabase/database.types";
import { supabaseFetch } from "../supabase/fetch";

export function softwareServiceDb() {
  const config = getSupabaseConfig();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!config.configured || !secret) {
    throw new MediaError("Configure Supabase and the server-only SUPABASE_SECRET_KEY before using Software Downloads.", 503);
  }
  return createSoftwareServiceDb(config.url, secret);
}

export function createSoftwareServiceDb(url: string, secret: string) {
  return createClient<Database>(url, secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: supabaseFetch },
  });
}
