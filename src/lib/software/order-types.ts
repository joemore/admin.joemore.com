export type TestOrderProduct = {
  product_id: string;
  title: string;
  version: string;
  unit_price_minor: number;
  currency: string;
};

export type TestOrder = TestOrderProduct & {
  id: string;
  reference: string;
  recipient: string;
  created_at: string;
  licence: string;
  quantity: number;
  total_minor: number;
  release_id: string;
  file_id: string;
  filename: string;
  claimed_at: string | null;
  revoked_at: string | null;
  delivery_id: string;
  delivery_status: "pending" | "sending" | "accepted" | "failed" | "unknown";
  delivery_error: string | null;
  grant_expires_at: string | null;
};

export function orderMoney(minor: number, currency: string) {
  const format = new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "code" });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  const scale = BigInt(10) ** BigInt(digits);
  const amount = BigInt(minor);
  const fraction = (amount % scale).toString().padStart(digits, "0");
  return format.formatToParts(amount / scale).map(part => part.type === "fraction" ? fraction : part.value).join("");
}
