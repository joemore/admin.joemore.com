import { body, json, softwareRoute, type RouteId } from "@/lib/software/api";
import { uuid } from "@/lib/software/validation";

export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const input = await body(request);
    const upload = await ctx
      .uploads()
      .signPart(uuid((await route.params).id), input.partNumber);
    return json({ upload });
  });
}
