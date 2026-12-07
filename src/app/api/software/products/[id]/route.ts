import { body, json, softwareRoute, type RouteId } from "@/lib/software/api";
import { productDetail, mutateCatalogue } from "@/lib/software/catalogue";
import { productDetailsInput, revision, uuid } from "@/lib/software/validation";

export function GET(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) =>
    json({
      ...(await productDetail(ctx.db, uuid((await route.params).id))),
      storage_setup: ctx.storageSetup(),
    }),
  );
}
export function PATCH(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const input = await body(request);
    const product = await mutateCatalogue(ctx.db, "edit_product", {
      ...productDetailsInput(input),
      product_id: uuid((await route.params).id),
      expected_updated_at: revision(input),
    });
    return json({ product });
  });
}
