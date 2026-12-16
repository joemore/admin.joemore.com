import { photographyBody, photographyJson, photographyRoute, photographyViews } from "@/lib/photography/http";
import { validateBulkEdit } from "@/lib/photography/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return photographyRoute(request, async (context) => {
    const input = validateBulkEdit(await photographyBody(request));
    const rows = await context.store.editItems(input);
    const updated = rows.filter((row) => row.updated_at !== input.expectedVersions[row.id]).length;
    return photographyJson({ items: await photographyViews(rows, context), updated });
  });
}
