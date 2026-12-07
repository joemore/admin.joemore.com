import { body, json, softwareRoute, type RouteId } from "@/lib/software/api";
import { mutateCatalogue } from "@/lib/software/catalogue";
import { releaseInput, uuid } from "@/lib/software/validation";

export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const release = await mutateCatalogue(ctx.db, "create_release", {
      ...releaseInput(await body(request)),
      product_id: uuid((await route.params).id),
      created_by: ctx.admin.userId,
    });
    return json({ release }, 201);
  });
}
