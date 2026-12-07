import "server-only";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "../supabase/server";
import { getSupabaseConfig } from "../supabase/config";
import { getClientAccessState } from "../auth/access";
import { supabaseFetch } from "../supabase/fetch";
import type { Database } from "../supabase/database.types";
import { assertMediaAccess, assertMediaOrigin } from "../media/http-policy";
import { mediaBody, mediaJson } from "../media/http";
import { MediaError } from "../media/types";
import { createSoftwareFileStore } from "./file-store";
import { getSoftwareStorageConfig, softwareStorage } from "./storage";
import { createSoftwareUploads } from "./upload-service";
import { getFileView } from "./catalogue";

async function context(request: Request) {
  const session = await createServerSupabaseClient({ writableCookies: true });
  const admin = assertMediaAccess(
    session ? await getClientAccessState(session) : { status: "configuration" },
    "Software Downloads",
  );
  if (!["GET", "HEAD"].includes(request.method)) assertMediaOrigin(request);
  const config = getSupabaseConfig();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!config.configured || !secret)
    throw new MediaError(
      "Configure Supabase and the server-only SUPABASE_SECRET_KEY before using Software Downloads.",
      503,
    );
  const db = createClient<Database>(config.url, secret, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: { fetch: supabaseFetch },
  });
  // Storage is optional for catalogue operations.
  return {
    db,
    admin,
    storageSetup: () => getSoftwareStorageConfig().missing,
    uploads: () =>
      createSoftwareUploads({
        store: createSoftwareFileStore(db),
        storage: softwareStorage(),
        userId: admin.userId,
      }),
  };
}
export type SoftwareContext = Awaited<ReturnType<typeof context>>;
export type RouteId = { params: Promise<{ id: string }> };
export async function softwareRoute(
  request: Request,
  run: (ctx: SoftwareContext) => Promise<Response>,
) {
  try {
    return await run(await context(request));
  } catch (error) {
    if (error instanceof MediaError)
      return mediaJson(
        { error: error.message, code: error.code },
        error.status,
      );
    return mediaJson(
      {
        error:
          "Software Downloads is unavailable. Retry or check the Admin server configuration.",
      },
      503,
    );
  }
}
export { mediaJson as json, mediaBody as body };

export async function verifyFile(ctx: SoftwareContext, id: string) {
  const verification = await ctx.uploads().verify(id);
  if (verification.run) after(verification.run);
  return mediaJson(
    { file: await getFileView(ctx.db, id) },
    verification.state === "verified" ? 200 : 202,
  );
}
