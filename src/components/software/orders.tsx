"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/components/media/client";
import { orderMoney, type TestOrder } from "@/lib/software/order-types";
import { BackToLibrary, errorText, Problem, save, useCatalogue } from "./shared";

const deliveryLabels = {
  pending: "Pending", sending: "Sending", accepted: "Accepted by provider", failed: "Failed", unknown: "Acceptance unknown",
};

export function BackToOrders() {
  return <Link href="/software/orders" className="software-back"><ArrowLeft size={14} />Orders</Link>;
}

export function OrderList() {
  const { data, error, refresh } = useCatalogue<{ orders: TestOrder[] }>("/api/software/orders");
  return <section className="software-page">
    <BackToLibrary />
    <div className="page-heading"><h1>Orders</h1>
      <Link href="/software/orders/new" className="button button-primary"><Plus size={16} />Create test order</Link>
    </div>
    <Problem error={error} retry={refresh} />
    <div className="panel">
      {!data && !error && <p className="software-empty" role="status">Loading orders…</p>}
      {data?.orders.length === 0 && <p className="software-empty">No test orders yet.</p>}
      {data && data.orders.length > 0 && <ul className="order-list">{data.orders.map(order =>
        <li key={order.id}><Link href={`/software/orders/${order.id}`}>
          <div><strong>{order.reference}</strong><span>{order.recipient}</span></div>
          <div>{order.title}<span>{formatDate(order.created_at)} · {order.revoked_at ? "Access revoked" : deliveryLabels[order.delivery_status]}</span></div>
        </Link></li>)}</ul>}
    </div>
  </section>;
}

export function OrderDetails({ id }: { id: string }) {
  const endpoint = `/api/software/orders/${encodeURIComponent(id)}`;
  const { data, error, refresh } = useCatalogue<{ order: TestOrder }>(endpoint);
  const [updated, setUpdated] = useState<TestOrder | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [confirming, setConfirming] = useState(false);
  const requestId = useRef<string | null>(null);
  const order = updated || data?.order;
  async function change(action: "resend" | "revoke") {
    if (busy) return;
    setBusy(action);
    setProblem("");
    try {
      if (action === "resend") requestId.current ??= crypto.randomUUID();
      const result = await save<{ order: TestOrder }>(endpoint, { action, request_id: requestId.current });
      setUpdated(result.order);
      requestId.current = null;
      setConfirming(false);
    } catch (reason) { setProblem(errorText(reason)); }
    finally { setBusy(""); }
  }
  return <section className="software-page">
    <BackToOrders />
    <div className="page-heading"><h1>{order?.reference || "Order details"}</h1>
      <Badge tone="warning">Test order · No charge</Badge>
    </div>
    <Problem error={error} retry={refresh} />
    {!order && !error && <p role="status">Loading order…</p>}
    {order && <>
      <div className="panel software-form">
        <div className="software-section-title"><h2>{order.title}</h2></div>
        <dl className="order-summary">
          <dt>Recipient</dt><dd>{order.recipient}</dd>
          <dt>Order date</dt><dd>{formatDate(order.created_at)}</dd>
          <dt>Release</dt><dd>{order.version}</dd>
          <dt>Software file</dt><dd>{order.filename}</dd>
          <dt>Licence</dt><dd>{order.licence}</dd>
          <dt>Quantity</dt><dd>{order.quantity}</dd>
          <dt>Unit price</dt><dd>{orderMoney(order.unit_price_minor, order.currency)}</dd>
          <dt>Reference total</dt><dd>{orderMoney(order.total_minor, order.currency)}</dd>
          <dt>Amount charged</dt><dd>{orderMoney(0, order.currency)}</dd>
        </dl>
      </div>
      <div className="panel software-form">
        <div className="software-section-title"><h2>Delivery and access</h2></div>
        <dl className="order-summary" aria-live="polite">
          <dt>Email delivery</dt><dd>{deliveryLabels[order.delivery_status]}{order.delivery_error && <p>{order.delivery_error}</p>}</dd>
          <dt>Entitlement</dt><dd>{order.revoked_at ? "Revoked" : "Active"}</dd>
          <dt>Guest link expiry</dt><dd>{order.grant_expires_at ? new Date(order.grant_expires_at).toLocaleString() : "—"}</dd>
          <dt>Account</dt><dd>{order.claimed_at ? `Claimed on ${formatDate(order.claimed_at)}` : "Unclaimed"}</dd>
        </dl>
        <Problem error={problem} />
        {!order.revoked_at && (confirming ? <div className="media-actions">
          <p>Revoke guest and account access to this test order?</p>
          <button className="media-button" disabled={!!busy} onClick={() => change("revoke")}>Confirm revocation</button>
          <button className="media-button" disabled={!!busy} onClick={() => setConfirming(false)}>Cancel</button>
        </div> : <div className="media-actions">
          <button className="media-button" disabled={!!busy} onClick={() => change("resend")}>{busy === "resend" ? "Sending…" : "Resend email"}</button>
          <button className="media-button" disabled={!!busy} onClick={() => setConfirming(true)}>Revoke test access</button>
        </div>)}
      </div>
    </>}
  </section>;
}
