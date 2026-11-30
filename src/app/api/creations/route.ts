import { creationJson, creationRoute } from "@/lib/creations/http";
import { creationCursor, creationDatabaseError, creationPage } from "@/lib/creations/policy";

export async function GET(request: Request) {
  return creationRoute(request, "list", async (client, actor) => {
    const cursor = creationCursor(new URL(request.url).searchParams);
    const { data, error } = await client.rpc("admin_creation_list", { ...actor, ...cursor });
    if (error) creationDatabaseError(error.code);
    return creationJson(creationPage(data));
  });
}
