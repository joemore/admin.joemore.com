import { json, softwareRoute, type RouteId } from "@/lib/software/api";
import { getFileView } from "@/lib/software/catalogue";
import { uuid } from "@/lib/software/validation";

export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const id = uuid((await route.params).id);
    await ctx.uploads().cancel(id);
    return json({ file: await getFileView(ctx.db, id) });
  });
}
