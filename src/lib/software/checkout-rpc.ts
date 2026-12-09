import "server-only";
import { MediaError } from "../media/types";
import type { softwareServiceDb } from "./service-db";
import { getSupabaseConfig } from "../supabase/config";

export type OrderDatabase = ReturnType<typeof softwareServiceDb>;
export type CheckoutOperation = "reserve" | "bind" | "status" | "event" | "sale_alert";

export function checkoutEnvironment() {
  const mode = process.env.SOFTWARE_STRIPE_MODE;
  const db = getSupabaseConfig();
  if (!db.configured) return null;
  const localHost = (url: URL | null) => !!url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const origin = URL.parse(process.env.SOFTWARE_ORDER_PUBLIC_ORIGIN || "");
  if (mode === "test" && localHost(URL.parse(db.url)) && localHost(origin) &&
      process.env.SOFTWARE_ORDER_MAIL_MODE === "capture" &&
      localHost(URL.parse(process.env.SOFTWARE_ORDER_MAIL_CAPTURE_ORIGIN || "http://127.0.0.1:8025"))) return mode;
  if (mode === "live" && db.url.startsWith("https://") && !localHost(URL.parse(db.url)) &&
      origin?.href === "https://www.joemore.com/") return mode;
  return null;
}

export async function checkoutRpc(db: OrderDatabase, action: CheckoutOperation | "due" | "retry" | "unfulfilled",
  data: Record<string, unknown>) {
  const result = await db.rpc("software_stripe_order", { p_action: action, p_data: data });
  if (!result.error) return result.data;
  const code = result.error.code;
  if (code === "P0002") throw new MediaError("Checkout could not find this order or product.", 404);
  if (["22023", "22P02", "23514", "23505", "40001", "55000"].includes(code)) {
    throw new MediaError("The checkout details changed. Review the current order and try again.", 409);
  }
  throw new MediaError("Checkout storage is unavailable. Verify the connection and the installed software schemas.", 503);
}
