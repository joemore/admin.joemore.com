import { json, softwareRoute } from "@/lib/software/api";
import { eligibleProducts } from "@/lib/software/orders";

export function GET(request: Request) {
  return softwareRoute(request, async ctx => json({
    products: await eligibleProducts(ctx),
    mail_mode: process.env.SOFTWARE_ORDER_MAIL_MODE === "capture" ? "Local email capture" :
      process.env.SOFTWARE_ORDER_MAIL_MODE === "resend" ? "Resend" : "Unconfigured",
  }));
}
