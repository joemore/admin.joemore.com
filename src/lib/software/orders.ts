import "server-only";
import type { SoftwareContext } from "./api";
import { orderTotals, type OrderFilter, type SoftwareOrder, type TestOrderProduct } from "./order-types";
import { checkoutEnvironment, checkoutRpc } from "./checkout-rpc";
import { MediaError } from "../media/types";
import { orderGrant, orderTokenKey, sendOrderMail } from "./order-mail";
import { uuid } from "./validation";

type Result = {
  eligible: TestOrderProduct[];
  get: SoftwareOrder | null;
  create: SoftwareOrder;
  resend: SoftwareOrder;
  revoke: SoftwareOrder;
  begin_delivery: boolean;
  finish_delivery: boolean;
};

type OrderContext = Pick<SoftwareContext, "db">;

async function adminOrder<A extends keyof Result>(ctx: OrderContext, action: A, params: Record<string, unknown> = {}) {
  const args: { p_action: string; p_data: Record<string, unknown> } = { p_action: action, p_data: params };
  const { data, error } = await ctx.db.rpc("software_test_order_admin", args);
  if (!error) return data as Result[A];
  if (["PGRST202", "42P01", "42883"].includes(error.code)) {
    throw new MediaError("Apply the numbered software order schemas through 009 and reload the Supabase schema cache.", 503);
  }
  if (error.code === "P0002") throw new MediaError("This order or product is unavailable.", 404);
  if (["22023", "23514", "23505", "40001", "55000"].includes(error.code)) {
    throw new MediaError("The order or product has changed. Refresh the details and try again.", 409);
  }
  throw new MediaError("Order data is unavailable. Check the Admin database connection.", 503);
}

export function eligibleProducts(ctx: SoftwareContext) { return adminOrder(ctx, "eligible"); }
export async function listOrders(ctx: OrderContext, filter: OrderFilter) {
  const { data, error } = await ctx.db.rpc("software_order_activity", { p_filter: filter });
  if (error || !data) {
    throw new MediaError("Order activity is unavailable. Check the Admin database connection and software schema 011.", 503);
  }
  return data;
}

export async function getOrder(ctx: OrderContext, orderId: string) {
  const order = await adminOrder(ctx, "get", { order_id: uuid(orderId) });
  if (!order) throw new MediaError("Order not found.", 404);
  return order;
}

export async function deliverOrder(ctx: OrderContext, order: SoftwareOrder, key: Buffer) {
  const attempt = { order_id: order.id, delivery_id: order.delivery_id };
  const grant = orderGrant(order.delivery_id, key);
  if (await adminOrder(ctx, "begin_delivery", { ...attempt, token_digest: grant.digest })) {
    const result = await sendOrderMail(order, grant.token);
    await adminOrder(ctx, "finish_delivery", { ...attempt, ...result });
  }
  return getOrder(ctx, order.id);
}

function orderLine(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new MediaError("Choose a product.");
  const input = value as Record<string, unknown>;
  const { quantity, expected_unit_price_minor: price, expected_currency: currency, expected_version: version } = input;
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) {
    throw new MediaError("Enter a positive whole number of project licences.");
  }
  if (typeof price !== "number" || !Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(quantity * price)) {
    throw new MediaError("The order total is too large or the price has changed. Check the quantity and price.");
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency) || typeof version !== "string" || !version) {
    throw new MediaError("Refresh the catalogue and check the release and currency.");
  }
  return { product_id: uuid(input.product_id, "product ID").toLowerCase(), quantity,
    expected_unit_price_minor: price, expected_currency: currency, expected_version: version };
}

export async function createOrder(ctx: SoftwareContext, input: Record<string, unknown>) {
  const recipient = typeof input.recipient === "string" ? input.recipient.trim() : "";
  if (recipient.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(recipient)) {
    throw new MediaError("Enter one recipient email address.");
  }
  const items = Object.hasOwn(input, "lines") ? input.lines : [input];
  if (!Array.isArray(items) || items.length === 0) throw new MediaError("Choose at least one product.");
  const lines = items.map(orderLine);
  if (new Set(lines.map(line => line.product_id)).size !== lines.length) {
    throw new MediaError("Choose each product once and set its licence quantity.");
  }
  const totals = orderTotals(lines.map(line => ({
    currency: line.expected_currency, total_minor: line.quantity * line.expected_unit_price_minor,
  })));
  if (totals.some(total => !Number.isSafeInteger(total.total_minor))) throw new MediaError("The order total is too large.");
  const key = orderTokenKey();
  const order = await adminOrder(ctx, "create", {
    request_id: uuid(input.request_id, "request ID"), recipient, lines, created_by: ctx.admin.userId,
  });
  return deliverOrder(ctx, order, key);
}

export async function manageOrder(ctx: SoftwareContext, orderId: string, input: Record<string, unknown>) {
  const order_id = uuid(orderId);
  if (input.action === "revoke") return adminOrder(ctx, "revoke", { order_id });
  if (input.action !== "resend" && input.action !== "retry") throw new MediaError("Choose a supported order action.");
  const current = await getOrder(ctx, order_id);
  if (current.order_kind?.startsWith("stripe_") && current.order_kind !== "stripe_" + checkoutEnvironment()) {
    throw new MediaError("Use Admin in this order’s payment environment for email delivery.", 409);
  }
  if (input.action === "resend") {
    const key = orderTokenKey();
    const order = await adminOrder(ctx, "resend", { order_id, request_id: uuid(input.request_id, "request ID") });
    return deliverOrder(ctx, order, key);
  }
  if (current.order_kind !== "stripe_live" && current.order_kind !== "stripe_test") throw new MediaError("Choose a Stripe order.");
  const queued = await checkoutRpc(ctx.db, "retry", { order_id, delivery_id: uuid(input.delivery_id) });
  if (!queued) throw new MediaError("Check the provider acceptance and refresh this delivery before retrying.", 409);
  return deliverOrder(ctx, current, orderTokenKey());
}
