import { softwareRoute, verifyFile, type RouteId } from "@/lib/software/api";
import { uuid } from "@/lib/software/validation";

export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) =>
    verifyFile(ctx, uuid((await route.params).id)),
  );
}
