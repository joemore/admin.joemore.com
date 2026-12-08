import "server-only";
import { checkoutEnvironment, checkoutRpc } from "./checkout-rpc";
import { orderTokenKey } from "./order-mail";
import { deliverOrder, getOrder } from "./orders";
import { softwareServiceDb } from "./service-db";
import type { SoftwareOrder } from "./order-types";

type DueDelivery = { order_id: string; delivery_id: string; delivery_status: SoftwareOrder["delivery_status"] };

// The database lease serializes multiple containers. The process guard also covers dev reloads.
const worker = globalThis as typeof globalThis & {
  softwareOrderTimer?: NodeJS.Timeout;
  softwareOrderDrain?: Promise<void>;
  softwareOrderQueueUnavailable?: boolean;
};

async function drain() {
  const mode = checkoutEnvironment();
  if (!mode) return;
  const ctx = { db: softwareServiceDb() };
  const due = await checkoutRpc(ctx.db, "due", { mode }) as DueDelivery[];
  if (!due.length) return;
  const key = orderTokenKey();
  let failed = false;
  for (const item of due) {
    try {
      const order = await getOrder(ctx, item.order_id);
      if (order.revoked_at || order.delivery_id !== item.delivery_id) continue;
      if (item.delivery_status === "failed" || item.delivery_status === "unknown") {
        if (!await checkoutRpc(ctx.db, "retry", { order_id: item.order_id, delivery_id: item.delivery_id, automatic: true })) continue;
      }
      await deliverOrder(ctx, order, key);
    } catch { failed = true; }
  }
  if (failed) throw new Error("Order delivery needs another attempt.");
}

export function drainCheckoutMail() {
  if (!worker.softwareOrderDrain) {
    worker.softwareOrderDrain = drain().then(() => { worker.softwareOrderQueueUnavailable = false; })
      .catch(() => {
        if (!worker.softwareOrderQueueUnavailable) console.error("Software order delivery queue is unavailable. Check Admin configuration and schema 010.");
        worker.softwareOrderQueueUnavailable = true;
      }).finally(() => { delete worker.softwareOrderDrain; });
  }
  return worker.softwareOrderDrain;
}

export function startCheckoutDeliveryWorker() {
  if (worker.softwareOrderTimer || (process.env.SOFTWARE_STRIPE_BRIDGE_TOKEN?.trim().length ?? 0) < 32) return;
  worker.softwareOrderTimer = setInterval(() => { void drainCheckoutMail(); }, 30_000);
  worker.softwareOrderTimer.unref();
  void drainCheckoutMail();
}
