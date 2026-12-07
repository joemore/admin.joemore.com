import { json, softwareRoute } from "@/lib/software/api";

export function POST(request: Request) {
  return softwareRoute(request, async (ctx) =>
    json(await ctx.uploads().cleanup()),
  );
}
