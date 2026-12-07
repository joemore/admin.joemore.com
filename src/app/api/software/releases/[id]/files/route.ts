import { body, json, softwareRoute, type RouteId } from "@/lib/software/api";
import { getFileView } from "@/lib/software/catalogue";
import { uuid } from "@/lib/software/validation";

export function POST(request: Request, route: RouteId) {
  return softwareRoute(request, async (ctx) => {
    const input = await body(request);
    const plan = await ctx.uploads().initiate(uuid((await route.params).id), {
      filename: input.filename,
      sizeBytes: input.size_bytes,
      expectedSha256: input.expected_sha256,
      variant: input.variant,
      platform: input.platform,
      architecture: input.architecture,
      isPrimary: input.is_primary,
    });
    const { fileId, ...transport } = plan;
    return json({ ...transport, file: await getFileView(ctx.db, fileId) }, 201);
  });
}
