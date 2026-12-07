import { body, json, softwareRoute, type RouteId } from "@/lib/software/api";
import { findRelease, mutateCatalogue } from "@/lib/software/catalogue";
import {
  expectedCurrent,
  releaseInput,
  revision,
  uuid,
} from "@/lib/software/validation";
import { MediaError } from "@/lib/media/types";

export function PATCH(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const input = await body(request);
    const row = await findRelease(ctx.db, uuid((await route.params).id));
    const release = await mutateCatalogue(ctx.db, "edit_release", {
      ...releaseInput(input),
      product_id: row.product_id,
      release_id: row.id,
      expected_updated_at: revision(input),
    });
    return json({ release });
  });
}
export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const input = await body(request);
    const row = await findRelease(ctx.db, uuid((await route.params).id));
    const ids = { product_id: row.product_id, release_id: row.id };
    if (input.action === "publish")
      return json({
        release: await mutateCatalogue(ctx.db, "publish", {
          ...ids,
          expected_updated_at: revision(input),
        }),
      });
    if (input.action === "make_current" || input.action === "withdraw")
      return json({
        release: await mutateCatalogue(ctx.db, input.action, {
          ...ids,
          expected_current_id: expectedCurrent(input),
        }),
      });
    throw new MediaError("Choose a release action.");
  });
}
