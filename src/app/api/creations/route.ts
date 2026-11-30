import { creationJson, creationRoute } from "@/lib/creations/http";
import { creationCursor, creationDatabaseError, creationPage } from "@/lib/creations/policy";

export async function GET(request: Request) {
  return creationRoute(request, "list", async (client) => {
    const cursor = creationCursor(new URL(request.url).searchParams);
    const { data, error } = await client.rpc("s2v__admin_creations", cursor);
    if (error) creationDatabaseError(error.code);
    return creationJson(creationPage(data));
  });
}
