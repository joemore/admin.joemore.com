import { body, json, softwareRoute, type RouteId } from "@/lib/software/api";
import { getOrder, manageOrder } from "@/lib/software/orders";

export function GET(request: Request, { params }: RouteId) {
  return softwareRoute(request, async ctx => json({ order: await getOrder(ctx, (await params).id) }));
}

export function POST(request: Request, { params }: RouteId) {
  return softwareRoute(request, async ctx => json({ order: await manageOrder(ctx, (await params).id, await body(request)) }));
}
