import { body, json, softwareRoute } from "@/lib/software/api";
import { createOrder, listOrders } from "@/lib/software/orders";
import { orderFilter } from "@/lib/software/order-types";

export function GET(request: Request) {
  return softwareRoute(request, async ctx => {
    const values = new URL(request.url).searchParams.getAll("filter");
    return json(await listOrders(ctx, orderFilter(values.length === 1 ? values[0] : undefined)));
  });
}

export function POST(request: Request) {
  return softwareRoute(request, async ctx => json({ order: await createOrder(ctx, await body(request)) }, 201));
}
