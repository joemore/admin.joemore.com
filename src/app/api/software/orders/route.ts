import { body, json, softwareRoute } from "@/lib/software/api";
import { createOrder, listOrders, unfulfilledOrders } from "@/lib/software/orders";

export function GET(request: Request) {
  return softwareRoute(request, async ctx => {
    const [orders, checkouts] = await Promise.all([listOrders(ctx), unfulfilledOrders(ctx)]);
    return json({ orders, checkouts });
  });
}

export function POST(request: Request) {
  return softwareRoute(request, async ctx => json({ order: await createOrder(ctx, await body(request)) }, 201));
}
