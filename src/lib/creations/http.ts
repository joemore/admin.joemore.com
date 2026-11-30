import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getClientAccessState } from "../auth/access";
import { mediaJson } from "../media/http";
import { assertAdminOrigin } from "../media/http-policy";
import { MediaError } from "../media/types";
import { createAdminDatabaseClient } from "../supabase/admin-backend";
import type { AdminActor, Database } from "../supabase/database.types";
import { createServerSupabaseClient } from "../supabase/server";
import { authorizeCreation } from "./policy";

export { mediaJson as creationJson, mediaBody as creationBody } from "../media/http";

export async function creationRoute(
  request: Request,
  operation: "list" | "preview" | "edit",
  work: (client: SupabaseClient<Database>, actor: AdminActor) => Promise<Response>,
) {
  try {
    const client = await createServerSupabaseClient({ writableCookies: true });
    if (!client) throw new MediaError("Configure Supabase before using Creations.", 503);
    const { actor } = authorizeCreation(await getClientAccessState(client), operation === "edit");
    if (operation !== "list") assertAdminOrigin(request);
    if (operation === "edit" && request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new MediaError("Send the deadline as JSON.", 415);
    }
    return await work(createAdminDatabaseClient(actor), actor);
  } catch (error) {
    // Never send or log raw upstream responses, which can contain a preview grant.
    const safe = error instanceof MediaError ? error : new MediaError("Creations is unavailable. Please retry.", 503);
    if (operation === "preview") {
      return new Response(safe.message, {
        status: safe.status,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
      });
    }
    return mediaJson({ error: safe.message }, safe.status);
  }
}
