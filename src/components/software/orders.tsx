"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/components/media/client";
import { orderMoney, receiptTotal, type OrderActivity, type OrderFilter, type SoftwareOrder } from "@/lib/software/order-types";
import { BackToLibrary, errorText, Problem, save, useCatalogue } from "./shared";

const deliveryLabels = {
  pending: "Pending", sending: "Sending", accepted: "Accepted by provider", failed: "Failed", unknown: "Acceptance unknown",
};

const activityLabels = { live: "Live", test: "Test activity", all: "All" } as const;

function OrderBadge({ kind }: { kind: SoftwareOrder["order_kind"] }) {
  if (kind === "stripe_live") return <Badge tone="success">Stripe live</Badge>;
  if (kind === "stripe_test") return <Badge tone="warning">Stripe sandbox</Badge>;
  return <Badge>Manual simulation</Badge>;
}

export function BackToOrders({ filter }: { filter?: OrderFilter }) {
  return <Link href={filter ? `/software/orders?filter=${filter}` : "/software/orders"} className="software-back"><ArrowLeft size={14} />Orders</Link>;
}

export function OrderList({ filter }: { filter: OrderFilter }) {
  return <section className="software-page">
    <BackToLibrary />
    <div className="page-heading"><h1>Orders</h1>
      <Link href="/software/orders/new" className="button button-primary"><Plus size={16} />Create test order</Link>
    </div>
    <nav aria-label="Order activity" className="order-filters">
      {Object.entries(activityLabels).map(([value, label]) =>
        <Link key={value} href={`/software/orders?filter=${value}`} scroll={false}
          aria-current={value === filter ? "page" : undefined}>{label}</Link>)}
    </nav>
    <OrderResults key={filter} filter={filter} />
  </section>;
}

function OrderResults({ filter }: { filter: OrderFilter }) {
  const { data, error, refresh } = useCatalogue<OrderActivity>(`/api/software/orders?filter=${filter}`);
  return <>
    <Problem error={error} retry={refresh} />
    <div className="panel">
      {!data && !error && <p className="software-empty" role="status">Loading orders…</p>}
      {data?.orders.length === 0 && <p className="software-empty">{filter === "live" ? "No live orders yet." : "No fulfilled orders yet."}</p>}
      {data && data.orders.length > 0 && <ul className="order-list">{data.orders.map(order =>
        <li key={order.id}><Link href={`/software/orders/${order.id}?filter=${filter}`}>
          <div><div className="software-line"><strong>{order.reference}</strong><OrderBadge kind={order.order_kind} /></div><span>{order.recipient}</span></div>
          <div>{order.lines.map(line => line.title).join(", ")}<span>{formatDate(order.created_at)} · {order.revoked_at ? "Access revoked" : deliveryLabels[order.delivery_status]}</span></div>
        </Link></li>)}</ul>}
    </div>
    {!!data?.checkouts.length && <div className="panel order-unpaid"><h2>Unpaid checkouts</h2>
      <ul className="order-list">{data.checkouts.map(item => <li key={item.reference}>
        <div className="software-line"><strong>{item.reference}</strong><OrderBadge kind={item.mode === "test" ? "stripe_test" : "stripe_live"} />
          {item.status === "pending" ? "Pending" : "Expired"}</div>
        <span>{formatDate(item.created_at)} · {orderMoney(item.amount_total, item.currency)}</span>
      </li>)}</ul></div>}
  </>;
}

export function OrderDetails({ id, filter }: { id: string; filter: OrderFilter }) {
  const endpoint = `/api/software/orders/${encodeURIComponent(id)}`;
  const { data, error, refresh } = useCatalogue<{ order: SoftwareOrder }>(endpoint);
  const [updated, setUpdated] = useState<SoftwareOrder | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [confirming, setConfirming] = useState(false);
  const requestId = useRef<string | null>(null);
  const order = updated || data?.order;
  async function change(action: "resend" | "revoke" | "retry") {
    if (busy) return;
    setBusy(action);
    setProblem("");
    try {
      if (action === "resend") requestId.current ??= crypto.randomUUID();
      const result = await save<{ order: SoftwareOrder }>(endpoint, {
        action, request_id: requestId.current, delivery_id: order?.delivery_id,
      });
      setUpdated(result.order);
      requestId.current = null;
      setConfirming(false);
    } catch (reason) { setProblem(errorText(reason)); }
    finally { setBusy(""); }
  }
  return <section className="software-page">
    <BackToOrders filter={filter} />
    <div className="page-heading"><h1>{order?.reference || "Order details"}</h1>
      {order && <OrderBadge kind={order.order_kind} />}
    </div>
    <Problem error={error} retry={refresh} />
    {!order && !error && <p role="status">Loading order…</p>}
    {order && <>
      <div className="panel software-form">
        <div className="software-section-title"><h2>Order details</h2></div>
        <dl className="order-summary">
          <dt>Recipient</dt><dd>{order.recipient}</dd>
          <dt>Order date</dt><dd>{formatDate(order.created_at)}</dd>
        </dl>
        {order.lines.map(line => <section className="order-item" key={line.line_id}>
          <h3>{line.title}</h3>
          <dl className="order-summary">
            <dt>Release</dt><dd>{line.version}</dd>
            <dt>Software file</dt><dd>{line.filename}</dd>
            <dt>Licence</dt><dd>{line.licence}</dd>
            <dt>Quantity</dt><dd>{line.quantity}</dd>
            <dt>Unit price</dt><dd>{orderMoney(line.unit_price_minor, line.currency)}</dd>
            <dt>Line subtotal</dt><dd>{orderMoney(line.total_minor, line.currency)}</dd>
          </dl>
        </section>)}
        <dl className="order-summary">
          <dt>{order.order_kind === "stripe_test" ? "Sandbox transaction" : order.order_kind === "stripe_live" ? "Order total" : "Reference total"}</dt>
          <dd>{receiptTotal(order.lines, order.order_kind === "stripe_test" ? "transaction_minor" : "total_minor")}</dd>
          <dt>{order.order_kind === "stripe_test" ? "Real funds collected" : "Amount charged"}</dt>
          <dd>{receiptTotal(order.lines, "amount_charged_minor")}</dd>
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
          <p>Revoke guest and account access to this order?</p>
          <button className="media-button" disabled={!!busy} onClick={() => change("revoke")}>Confirm revocation</button>
          <button className="media-button" disabled={!!busy} onClick={() => setConfirming(false)}>Cancel</button>
        </div> : <div className="media-actions">
          <button className="media-button" disabled={!!busy} onClick={() => change("resend")}>{busy === "resend" ? "Sending…" : "Resend email"}</button>
          {order.order_kind?.startsWith("stripe_") && ["failed", "unknown"].includes(order.delivery_status) &&
            <button className="media-button" disabled={!!busy} onClick={() => change("retry")}>Retry this delivery</button>}
          <button className="media-button" disabled={!!busy} onClick={() => setConfirming(true)}>{order.order_kind?.startsWith("stripe_") ? "Revoke access" : "Revoke test access"}</button>
        </div>)}
      </div>
    </>}
  </section>;
}
