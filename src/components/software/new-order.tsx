"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { MediaRequestError } from "@/components/media/client";
import { Badge } from "@/components/ui/badge";
import { orderMoney, orderTotals, type SoftwareOrder, type TestOrderProduct } from "@/lib/software/order-types";
import { BackToOrders } from "./orders";
import { errorText, Problem, save, useCatalogue } from "./shared";

type DraftItem = { key: number; productId: string; quantity: string };

type Catalogue = { products: TestOrderProduct[]; mail_mode: string };

export function NewOrder() {
  const { data, error, refresh } = useCatalogue<Catalogue>("/api/software/orders/products");
  return <section className="software-page">
    <BackToOrders />
    <div className="page-heading"><h1>Create test order</h1></div>
    <Problem error={error} retry={refresh} />
    {!data && !error && <p role="status">Loading eligible products…</p>}
    {data && (data.products.length
      ? <OrderForm catalogue={data} refresh={refresh} />
      : <p className="panel software-empty">No shop product has a price and a current stable release with a verified primary download.</p>)}
  </section>;
}

function OrderForm({ catalogue, refresh }: { catalogue: Catalogue; refresh: () => void }) {
  const { products } = catalogue;
  const router = useRouter();
  const [items, setItems] = useState<DraftItem[]>([{ key: 0, productId: products[0].product_id, quantity: "1" }]);
  const nextKey = useRef(1);
  const [recipient, setRecipient] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const request = useRef<{ fields: string; id: string } | null>(null);
  const rows = items.map(item => {
    const product = products.find(candidate => candidate.product_id === item.productId);
    const count = Number(item.quantity);
    const subtotal = product && Number.isSafeInteger(count) && count > 0 ? count * product.unit_price_minor : NaN;
    return { ...item, product, count, subtotal };
  });
  const selected = new Set(rows.map(row => row.productId));
  const available = products.find(product => !selected.has(product.product_id));
  const totals = orderTotals(rows.flatMap(row => row.product ? [{ currency: row.product.currency, total_minor: row.subtotal }] : []));
  const valid = rows.length > 0 && rows.every(row => row.product && Number.isSafeInteger(row.subtotal))
    && selected.size === rows.length && totals.every(total => Number.isSafeInteger(total.total_minor));

  function updateItem(key: number, value: Partial<Pick<DraftItem, "productId" | "quantity">>) {
    setItems(current => current.map(item => item.key === key ? { ...item, ...value } : item));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || saving) return;
    const lines = rows.flatMap(({ product, count }) => product ? [{
      product_id: product.product_id, quantity: count, expected_version: product.version,
      expected_unit_price_minor: product.unit_price_minor, expected_currency: product.currency,
    }] : []);
    const fields = JSON.stringify([recipient.trim().toLowerCase(), lines]);
    if (request.current?.fields !== fields) request.current = { fields, id: crypto.randomUUID() };
    setSaving(true);
    setProblem("");
    try {
      const { order } = await save<{ order: SoftwareOrder }>("/api/software/orders", { recipient, lines, request_id: request.current.id });
      router.replace(`/software/orders/${order.id}`);
    } catch (reason) {
      setProblem(errorText(reason));
      // A timed-out submission may already have committed. Retain its exact preview and retry key.
      if (reason instanceof MediaRequestError && reason.status === 409) refresh();
      setSaving(false);
    }
  }

  return <form className="panel software-form" onSubmit={submit}>
    <fieldset disabled={saving}>
      <div className="software-section-title"><h2>Order details</h2><Badge tone="warning">Test order · No charge</Badge></div>
      <div className="software-fields">
        <label className="wide">Recipient email<input type="email" required maxLength={254} value={recipient} onChange={e => setRecipient(e.target.value)} /></label>
      </div>
      {rows.map((row, index) => <fieldset key={row.key} className="order-item">
        <legend>Item {index + 1}</legend>
        <div className="software-fields">
          <label>Product<select required value={row.product?.product_id || ""} onChange={e => updateItem(row.key, { productId: e.target.value })}>
            {!row.product && <option value="">Choose an available product</option>}
            {products.filter(product => product.product_id === row.productId || !selected.has(product.product_id))
              .map(product => <option key={product.product_id} value={product.product_id}>{product.title}</option>)}
          </select></label>
          <label>Project licences<input type="number" min={1} step={1} required value={row.quantity}
            max={row.product?.unit_price_minor ? Math.floor(Number.MAX_SAFE_INTEGER / row.product.unit_price_minor) : Number.MAX_SAFE_INTEGER}
            onChange={e => updateItem(row.key, { quantity: e.target.value })} /></label>
        </div>
        {row.product && <dl className="order-summary">
          <dt>Stable release</dt><dd>{row.product.version}</dd>
          <dt>Unit price</dt><dd>{orderMoney(row.product.unit_price_minor, row.product.currency)}</dd>
          <dt>Line subtotal</dt><dd>{Number.isSafeInteger(row.subtotal) ? orderMoney(row.subtotal, row.product.currency) : "—"}</dd>
        </dl>}
        {rows.length > 1 && <button type="button" className="media-button" onClick={() => setItems(items.filter(item => item.key !== row.key))}>Remove item</button>}
      </fieldset>)}
      <button type="button" className="media-button" disabled={!available} onClick={() => {
        if (available) setItems([...items, { key: nextKey.current++, productId: available.product_id, quantity: "1" }]);
      }}>Add item</button>
      <dl className="order-summary">
        <dt>Reference total</dt><dd>{valid ? totals.map(total => orderMoney(total.total_minor, total.currency)).join(" · ") : "—"}</dd>
        <dt>Amount charged</dt><dd>{totals.map(total => orderMoney(0, total.currency)).join(" · ") || "—"}</dd>
        <dt>Email delivery</dt><dd>{catalogue.mail_mode}</dd>
      </dl>
      <Problem error={problem} />
      <button className="button button-primary" disabled={saving || !valid}>{saving ? "Creating order…" : "Create test order"}</button>
    </fieldset>
  </form>;
}
