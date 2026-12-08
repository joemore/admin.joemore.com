export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build" && process.env.SOFTWARE_STRIPE_BRIDGE_TOKEN) {
    const { startCheckoutDeliveryWorker } = await import("./lib/software/checkout-delivery");
    startCheckoutDeliveryWorker();
  }
}
