import { body, json, softwareRoute } from "@/lib/software/api";
import { listProducts, mutateCatalogue } from "@/lib/software/catalogue";
import { productInput } from "@/lib/software/validation";

export function GET(request: Request) {
  return softwareRoute(request, async (ctx) =>
    json({
      products: await listProducts(ctx.db),
      storage_setup: ctx.storageSetup(),
    }),
  );
}
export function POST(request: Request) {
  return softwareRoute(request, async (ctx) => {
    const product = await mutateCatalogue(ctx.db, "create_product", {
      ...productInput(await body(request)),
      created_by: ctx.admin.userId,
    });
    return json({ product }, 201);
  });
}
