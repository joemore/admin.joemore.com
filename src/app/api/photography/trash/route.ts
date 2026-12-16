import { photographyJson, photographyRoute, trashService } from "@/lib/photography/http";

export const runtime = "nodejs";
export async function GET(request: Request) {
  return photographyRoute(request, async (context) => photographyJson(await trashService(context).list()));
}
