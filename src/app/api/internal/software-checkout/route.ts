import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { mediaBody, mediaJson } from "@/lib/media/http";
import { MediaError } from "@/lib/media/types";
import { drainCheckoutMail } from "@/lib/software/checkout-delivery";
import { checkoutEnvironment, checkoutRpc } from "@/lib/software/checkout-rpc";
import { softwareServiceDb } from "@/lib/software/service-db";
import { orderTokenKey } from "@/lib/software/order-mail";

const digest = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: Request) {
  const token = process.env.SOFTWARE_STRIPE_BRIDGE_TOKEN?.trim();
  if (!token || token.length < 32) return mediaJson({ error: "Checkout bridge is unavailable." }, 503);
  if (!timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + token))) {
    return mediaJson({ error: "Unauthorized." }, 401);
  }
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return mediaJson({ error: "JSON required." }, 415);
  }
  try {
    const { action, data } = await mediaBody(request, 128 * 1024);
    if ((action !== "reserve" && action !== "bind" && action !== "status" && action !== "event" && action !== "sale_alert") ||
        !data || typeof data !== "object" || Array.isArray(data)) return mediaJson({ error: "Invalid checkout operation." }, 400);
    const mode = checkoutEnvironment();
    if (!mode || !("mode" in data) || data.mode !== mode) return mediaJson({ error: "Checkout environment mismatch." }, 503);
    if (action === "reserve" && mode === "live" &&
        (process.env.SOFTWARE_ORDER_MAIL_MODE !== "resend" || !process.env.RESEND_API_KEY?.trim())) {
      return mediaJson({ error: "Configure live order delivery before opening checkout." }, 503);
    }
    if (action === "reserve") orderTokenKey();
    const result = await checkoutRpc(softwareServiceDb(), action, data as Record<string, unknown>);
    if (action === "event") after(drainCheckoutMail);
    return mediaJson({ result });
  } catch (error) {
    if (error instanceof MediaError) return mediaJson({ error: error.message }, error.status);
    return mediaJson({ error: "Checkout storage is unavailable." }, 503);
  }
}
