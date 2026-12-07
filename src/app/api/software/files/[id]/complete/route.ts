import {
  json,
  softwareRoute,
  verifyFile,
  type RouteId,
} from "@/lib/software/api";
import { getFileView } from "@/lib/software/catalogue";
import { uuid } from "@/lib/software/validation";

export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const id = uuid((await route.params).id);
    const result = await ctx.uploads().complete(id);
    if (result.state === "completing")
      return json({ file: await getFileView(ctx.db, id) }, 202);
    return verifyFile(ctx, id);
  });
}
