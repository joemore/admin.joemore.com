export type TestOrderProduct = {
  product_id: string;
  title: string;
  version: string;
  unit_price_minor: number;
  currency: string;
};

export type TestOrderLine = TestOrderProduct & {
  line_id: string;
  licence: string;
  quantity: number;
  total_minor: number;
  release_id: string;
  file_id: string;
  filename: string;
};

export type TestOrder = {
  id: string;
  reference: string;
  recipient: string;
  created_at: string;
  lines: TestOrderLine[];
  claimed_at: string | null;
  revoked_at: string | null;
  delivery_id: string;
  delivery_status: "pending" | "sending" | "accepted" | "failed" | "unknown";
  delivery_error: string | null;
  grant_expires_at: string | null;
};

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
