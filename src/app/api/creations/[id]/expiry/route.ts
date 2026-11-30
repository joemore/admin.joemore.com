import { creationBody, creationJson, creationRoute } from "@/lib/creations/http";
import { creationDatabaseError, creationId, creationRow, creationTimestamp } from "@/lib/creations/policy";

export async function PATCH(request: Request, context: RouteContext<"/api/creations/[id]/expiry">) {
  return creationRoute(request, "edit", async (client, actor) => {
    const { id } = await context.params;
    const body = await creationBody(request, 2048);
    const { data, error } = await client.rpc("admin_creation_edit_expiry", {
      ...actor,
      p_creation_id: creationId(id),
      p_expected_expires_at: creationTimestamp(body.expectedExpiresAt),
      p_expires_at: creationTimestamp(body.expiresAt),
    });
    if (error) creationDatabaseError(error.code);
    return creationJson({ row: creationRow(data), serverNow: data.server_now });
  });
}
