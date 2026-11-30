import { creationRoute } from "@/lib/creations/http";
import { creationDatabaseError, creationId, previewUrl, viewerOrigin } from "@/lib/creations/policy";

export async function POST(request: Request, context: RouteContext<"/api/creations/[id]/preview">) {
  return creationRoute(request, "preview", async (client, actor) => {
    const { id } = await context.params;
    const origin = viewerOrigin();
    const { data, error } = await client.rpc("admin_creation_preview", { ...actor, p_creation_id: creationId(id) });
    if (error) creationDatabaseError(error.code);
    return new Response(null, {
      status: 303,
      headers: {
        Location: previewUrl(origin, data),
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  });
}
