import { softwareRoute, type RouteId } from "@/lib/software/api";
import { uuid } from "@/lib/software/validation";

export function GET(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const url = await ctx.uploads().download(uuid((await route.params).id));
    return new Response(null, {
      status: 302,
      headers: {
        Location: url,
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  });
}
