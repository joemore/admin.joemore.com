import "server-only";
import { createHash, createHmac } from "node:crypto";
import { MediaError } from "../media/types";
import { orderLabel, type SoftwareOrder } from "./order-types";

export function orderTokenKey() {
  const secret = process.env.SOFTWARE_ORDER_TOKEN_SECRET?.trim() || "";
  if (!/^[a-f\d]{64}$/i.test(secret)) {
    throw new MediaError("Configure SOFTWARE_ORDER_TOKEN_SECRET with 32 random bytes in hexadecimal.", 503);
  }
  return Buffer.from(secret, "hex");
}

export function orderGrant(deliveryId: string, key: Buffer) {
  // A retry of the same delivery reproduces the same message and Resend key.
  const token = createHmac("sha256", key).update(deliveryId).digest("base64url");
  return { token, digest: createHash("sha256").update(token).digest("hex") };
}

function configuredOrigin(value: string | undefined, localOnly: boolean) {
  try {
    const url = new URL(value || "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((localOnly && !loopback) || (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error();
    return url.origin;
  } catch {
    throw new Error(localOnly ? "Invalid capture origin." : "Invalid public origin.");
  }
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function orderMessage(order: SoftwareOrder, link: string) {
  const simulated = !order.order_kind || order.order_kind === "simulation";
  const subject = `Your JoeMore ${simulated ? "test order" : order.order_kind === "stripe_test" ? "test payment" : "order"} ${order.reference}`;
  const heading = orderLabel(order);
  const instructions = `Use this private link within seven days to download your software and ${simulated ? "sample invoice" : "invoice"}. Sign-in is optional.`;
  const licences = (quantity: number) => `${quantity} project licence${quantity === 1 ? "" : "s"}`;
  const textItems = order.lines.flatMap(line => [`${line.title} · Version ${line.version}`, licences(line.quantity)]);
  // Keep the single-item message identical for provider retries spanning a deployment.
  const htmlItems = order.lines.map(line => `<p style="margin:6px 0 24px"><strong>${escapeHtml(line.title)}</strong><br>
    Version ${escapeHtml(line.version)} · ${licences(line.quantity)}</p>`).join("\n    ");
  const text = [
    "JoeMore", "", "Your software is ready", heading, "",
    order.reference, ...textItems,
    "", "View your order", link, "",
    instructions,
  ].join("\n");
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f3ed;color:#181914;font:16px/1.5 Arial,sans-serif">
    <main style="max-width:520px;margin:auto;padding:28px;background:#fff;border:1px solid #deded6;border-radius:12px">
    <strong style="font-size:22px;letter-spacing:-1px">JoeMore</strong>
    <h1 style="margin:26px 0 4px;font-size:28px;line-height:1.15">Your software is ready</h1>
    <p style="margin:8px 0 24px">${heading}</p>
    <p style="margin:0;color:#51534a">${escapeHtml(order.reference)}</p>
    ${htmlItems}
    <a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;background:#21231d;color:white;text-decoration:none;border-radius:6px;font-weight:bold">View your order</a>
    <p style="margin:24px 0 0;font-size:14px;color:#51534a">${instructions}</p>
    </main></body></html>`;
  return { subject, text, html };
}

type DeliveryOutcome = { success: true; provider_id: string } | { success: false; error: string; unknown?: true };

export async function sendOrderMail(order: SoftwareOrder, token: string): Promise<DeliveryOutcome> {
  const mode = process.env.SOFTWARE_ORDER_MAIL_MODE;
  if ((order.order_kind === "stripe_test" && mode !== "capture") ||
      (order.order_kind === "stripe_live" && mode !== "resend")) {
    return { success: false, error: "Configure the mail transport for this payment environment in Admin." };
  }
  const from = process.env.MAIL_FROM?.trim() || "Joe More <joe@joemore.com>";
  let endpoint: string;
  let payload: object;
  const headers: Record<string, string> = { "Content-Type": "application/json", "Idempotency-Key": order.delivery_id };
  try {
    const site = configuredOrigin(process.env.SOFTWARE_ORDER_PUBLIC_ORIGIN, false);
    const link = `${site}/software/orders/${encodeURIComponent(order.reference)}#token=${token}`;
    const message = orderMessage(order, link);
    if (mode === "capture") {
      endpoint = configuredOrigin(process.env.SOFTWARE_ORDER_MAIL_CAPTURE_ORIGIN || "http://127.0.0.1:8025", true) + "/api/v1/send";
      const sender = /^(.*?)\s*<([^<>]+)>$/.exec(from);
      payload = {
        From: { Name: sender?.[1].trim() || "", Email: sender?.[2] || from },
        To: [{ Email: order.recipient }], Subject: message.subject, HTML: message.html, Text: message.text,
        Headers: { "Message-ID": `<${order.delivery_id}@orders.joemore.com>` },
      };
    } else if (mode === "resend" && process.env.RESEND_API_KEY?.trim()) {
      endpoint = "https://api.resend.com/emails";
      headers.Authorization = `Bearer ${process.env.RESEND_API_KEY.trim()}`;
      payload = { from, to: [order.recipient], ...message };
    } else {
      return { success: false, error: "Configure the order email provider in Admin." };
    }
  } catch {
    return { success: false, error: "Check the public site and mail capture origin settings in Admin." };
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST", headers, body: JSON.stringify(payload), redirect: "error",
      cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok && response.status < 500 && response.status !== 408 && response.status !== 409) {
      return { success: false, error: `The email provider rejected this request (HTTP ${response.status}).` };
    }
    if (response.ok) {
      const data = await response.json();
      const id = mode === "capture" ? data.ID ?? data.Id ?? data.id : data.id;
      if (typeof id === "string" && id.length > 0 && id.length <= 200) return { success: true, provider_id: id };
    }
  } catch {
    // Provider errors can contain a private link, credentials or the recipient.
  }
  return { success: false, unknown: true, error: "Provider acceptance could not be confirmed. Check the provider before resending." };
}
