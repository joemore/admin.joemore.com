export type TestOrderProduct = {
  product_id: string;
  title: string;
  version: string;
  unit_price_minor: number;
  currency: string;
};

export type SoftwareOrderLine = TestOrderProduct & {
  line_id: string;
  licence: string;
  quantity: number;
  total_minor: number;
  transaction_minor?: number;
  amount_charged_minor?: number;
  release_id: string;
  file_id: string;
  filename: string;
};

export type SoftwareOrder = {
  id: string;
  reference: string;
  recipient: string;
  created_at: string;
  order_kind?: "simulation" | "stripe_test" | "stripe_live";
  paid_at?: string | null;
  lines: SoftwareOrderLine[];
  claimed_at: string | null;
  revoked_at: string | null;
  delivery_id: string;
  delivery_status: "pending" | "sending" | "accepted" | "failed" | "unknown";
  delivery_error: string | null;
  grant_expires_at: string | null;
};

export type UnfulfilledCheckout = {
  reference: string;
  status: "pending" | "expired";
  mode: "test" | "live";
  created_at: string;
  amount_total: number;
  currency: string;
};

export type OrderActivity = { orders: SoftwareOrder[]; checkouts: UnfulfilledCheckout[] };
export type OrderFilter = "live" | "test" | "all";

export function orderFilter(value: unknown): OrderFilter {
  return value === "test" || value === "all" ? value : "live";
}

export function orderLabel(order: SoftwareOrder) {
  if (order.order_kind === "stripe_test") return "Test payment";
  if (order.order_kind === "stripe_live") return "Paid";
  return "Test order · No charge";
}

export function orderTotals(lines: { currency: string; total_minor: number }[]) {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.currency, (totals.get(line.currency) ?? 0) + line.total_minor);
  }
  return Array.from(totals, ([currency, total_minor]) => ({ currency, total_minor }));
}

export function orderMoney(minor: number, currency: string) {
  const format = new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "code" });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  const scale = BigInt(10) ** BigInt(digits);
  const amount = BigInt(minor);
  const fraction = (amount % scale).toString().padStart(digits, "0");
  return format.formatToParts(amount / scale).map(part => part.type === "fraction" ? fraction : part.value).join("");
}

export function receiptTotal(lines: SoftwareOrderLine[], field: "total_minor" | "transaction_minor" | "amount_charged_minor") {
  const amounts = lines.map(line => ({ currency: line.currency, total_minor: line[field] ?? 0 }));
  return orderTotals(amounts).map(({ total_minor, currency }) => orderMoney(total_minor, currency)).join(" · ");
}
