import { body, json, softwareRoute } from "@/lib/software/api";
import { createOrder, listOrders } from "@/lib/software/orders";

export function GET(request: Request) {
  return softwareRoute(request, async ctx => json({ orders: await listOrders(ctx) }));
}

export function POST(request: Request) {
  return softwareRoute(request, async ctx => json({ order: await createOrder(ctx, await body(request)) }, 201));
}
