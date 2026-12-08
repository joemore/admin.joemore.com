import "server-only";
import type { SoftwareContext } from "./api";
import { orderTotals, type TestOrder, type TestOrderProduct } from "./order-types";
import { MediaError } from "../media/types";
import { orderGrant, orderTokenKey, sendOrderMail } from "./order-mail";
import { uuid } from "./validation";

type Result = {
  eligible: TestOrderProduct[];
  list: TestOrder[];
  get: TestOrder | null;
  create: TestOrder;
  resend: TestOrder;
  revoke: TestOrder;
  begin_delivery: boolean;
  finish_delivery: boolean;
};

async function adminOrder<A extends keyof Result>(ctx: SoftwareContext, action: A, params: Record<string, unknown> = {}) {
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
export function listOrders(ctx: SoftwareContext) { return adminOrder(ctx, "list"); }

export async function getOrder(ctx: SoftwareContext, orderId: string) {
  const order = await adminOrder(ctx, "get", { order_id: uuid(orderId) });
  if (!order) throw new MediaError("Order not found.", 404);
  return order;
}

async function deliver(ctx: SoftwareContext, order: TestOrder, key: Buffer) {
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
  return deliver(ctx, order, key);
}

export async function manageOrder(ctx: SoftwareContext, orderId: string, input: Record<string, unknown>) {
  const order_id = uuid(orderId);
  if (input.action === "revoke") return adminOrder(ctx, "revoke", { order_id });
  if (input.action === "resend") {
    const key = orderTokenKey();
    const order = await adminOrder(ctx, "resend", { order_id, request_id: uuid(input.request_id, "request ID") });
    return deliver(ctx, order, key);
  }
  throw new MediaError("Choose a supported order action.");
}
