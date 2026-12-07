"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { orderMoney, type TestOrder, type TestOrderProduct } from "@/lib/software/order-types";
import { BackToOrders } from "./orders";
import { errorText, Problem, save, useCatalogue } from "./shared";

export function NewOrder() {
  const { data, error, refresh } = useCatalogue<{ products: TestOrderProduct[]; mail_mode: string }>("/api/software/orders/products");
  const router = useRouter();
  const [selected, setSelected] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [recipient, setRecipient] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const request = useRef<{ fields: string; id: string } | null>(null);
  const product = data?.products.find(p => p.product_id === (selected || data.products[0]?.product_id));
  const count = Number(quantity);
  const valid = Number.isSafeInteger(count) && count >= 1 && product && Number.isSafeInteger(count * product.unit_price_minor);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!product || !valid || saving) return;
    const fields = JSON.stringify([recipient.trim().toLowerCase(), product.product_id, count]);
    if (request.current?.fields !== fields) request.current = { fields, id: crypto.randomUUID() };
    setSaving(true);
    setProblem("");
    try {
      const { order } = await save<{ order: TestOrder }>("/api/software/orders", {
        recipient, product_id: product.product_id, quantity: count, request_id: request.current.id,
        expected_version: product.version, expected_unit_price_minor: product.unit_price_minor, expected_currency: product.currency,
      });
      router.replace(`/software/orders/${order.id}`);
    } catch (reason) {
      setProblem(errorText(reason));
      refresh();
      setSaving(false);
    }
  }
  return <section className="software-page">
    <BackToOrders />
    <div className="page-heading"><h1>Create test order</h1></div>
    <Problem error={error} retry={refresh} />
    {!data && !error && <p role="status">Loading eligible products…</p>}
    {data && (data.products.length === 0 ? <p className="panel software-empty">No shop product has a price and a current stable release with a verified primary download.</p> :
      <form className="panel software-form" onSubmit={submit}>
        <fieldset disabled={saving}>
          <div className="software-section-title"><h2>Order details</h2><Badge tone="warning">Test order · No charge</Badge></div>
          <div className="software-fields">
            <label className="wide">Recipient email<input type="email" required maxLength={254} value={recipient} onChange={e => setRecipient(e.target.value)} /></label>
            <label>Product<select value={product?.product_id || ""} onChange={e => setSelected(e.target.value)}>
              {data.products.map(item => <option key={item.product_id} value={item.product_id}>{item.title}</option>)}
            </select></label>
            <label>Project licences<input type="number" min={1} max={product?.unit_price_minor ? Math.floor(Number.MAX_SAFE_INTEGER / product.unit_price_minor) : Number.MAX_SAFE_INTEGER} step={1} required value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
          </div>
          {product && <dl className="order-summary">
            <dt>Stable release</dt><dd>{product.version}</dd>
            <dt>Unit price</dt><dd>{orderMoney(product.unit_price_minor, product.currency)}</dd>
            <dt>Reference total</dt><dd>{valid ? orderMoney(product.unit_price_minor * count, product.currency) : "—"}</dd>
            <dt>Amount charged</dt><dd>{orderMoney(0, product.currency)}</dd>
            <dt>Email delivery</dt><dd>{data.mail_mode}</dd>
          </dl>}
          <Problem error={problem} />
          <button className="button button-primary" disabled={saving || !product || !valid}>{saving ? "Creating order…" : "Create test order"}</button>
        </fieldset>
      </form>)}
  </section>;
}
