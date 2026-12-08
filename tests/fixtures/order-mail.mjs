import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createOrder } from "../../src/lib/software/orders.ts";
import { orderGrant, orderTokenKey, sendOrderMail } from "../../src/lib/software/order-mail.ts";

const order = {
  id: randomUUID(), delivery_id: randomUUID(), product_id: randomUUID(), reference: "TEST-EXAMPLE",
  title: "Command <Center>", recipient: "guest@example.invalid", quantity: 1, version: "1.0.0",
};
order.lines = [{ title: order.title, version: order.version, quantity: order.quantity }];
process.env.SOFTWARE_ORDER_TOKEN_SECRET = randomBytes(32).toString("hex");
process.env.SOFTWARE_ORDER_PUBLIC_ORIGIN = "http://localhost:3000";
const { token } = orderGrant(order.delivery_id, orderTokenKey());

test("capture uses the stored recipient, an escaped HTML template and a matching text link", async t => {
  process.env.SOFTWARE_ORDER_MAIL_MODE = "capture";
  process.env.SOFTWARE_ORDER_MAIL_CAPTURE_ORIGIN = "http://127.0.0.1:8025";
  process.env.MAIL_TO = "contact-only@example.invalid";
  let captured;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "http://127.0.0.1:8025/api/v1/send");
    assert.equal(init.headers.Authorization, undefined);
    captured = JSON.parse(init.body);
    return Response.json({ ID: "fixture-message" });
  });
  assert.deepEqual(await sendOrderMail(order, token), { success: true, provider_id: "fixture-message" });
  assert.deepEqual(captured.To, [{ Email: order.recipient }]);
  assert.equal(captured.Headers["Message-ID"], `<${order.delivery_id}@orders.joemore.com>`);
  assert.ok(captured.HTML.includes("Command &lt;Center&gt;"));
  assert.ok(captured.HTML.includes("View your order"));
  assert.ok(captured.Text.includes("Test order · No charge"));
  const href = captured.HTML.match(/href="([^"]+)"/)[1];
  const url = new URL(href);
  assert.ok(captured.Text.includes(href));
  assert.equal(url.pathname, "/software/orders/" + order.reference);
  assert.equal(url.search, "");
  assert.ok(url.hash === "#token=" + token);
  process.env.SOFTWARE_ORDER_MAIL_CAPTURE_ORIGIN = "https://example.invalid";
  assert.equal((await sendOrderMail(order, token)).success, false);
  assert.equal(globalThis.fetch.mock.callCount(), 1);
});

test("a two-line order delivers one message, one guest link and each licence quantity", async t => {
  process.env.SOFTWARE_ORDER_MAIL_MODE = "capture";
  process.env.SOFTWARE_ORDER_MAIL_CAPTURE_ORIGIN = "http://127.0.0.1:8025";
  const capture = t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.equal((body.HTML.match(/href="/g) || []).length, 1);
    assert.match(body.HTML, /Command &lt;Center&gt;[\s\S]*1 project licence</);
    assert.match(body.HTML, /Gallery of You[\s\S]*2 project licences</);
    assert.match(body.Text, /Command <Center> · Version 1.0.0\n1 project licence\nGallery of You · Version 1.0.0\n2 project licences/);
    return Response.json({ ID: "fixture-message" });
  });
  const multi = { ...order, lines: [...order.lines, { title: "Gallery of You", version: "1.0.0", quantity: 2 }] };
  assert.equal((await sendOrderMail(multi, token)).success, true);
  assert.equal(capture.mock.callCount(), 1);
});

test("definite rejection and ambiguous provider acknowledgement are distinguished without logging provider bodies", async t => {
  process.env.SOFTWARE_ORDER_MAIL_MODE = "resend";
  process.env.RESEND_API_KEY = "unused-fixture";
  for (const [status, unknown] of [[422, false], [409, true], [500, true], [200, true], [0, true]]) {
    const capture = t.mock.method(globalThis, "fetch", async (url, init) => {
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(init.headers["Idempotency-Key"], order.delivery_id);
      assert.deepEqual(JSON.parse(init.body).to, [order.recipient]);
      if (!status) throw new Error("simulated lost acknowledgement");
      return Response.json({ message: "private provider body" }, { status });
    });
    const result = await sendOrderMail(order, token);
    assert.equal(result.success, false);
    assert.equal(!!result.unknown, unknown);
    assert.ok(!result.error.includes("private provider body"));
    capture.mock.restore();
  }
});

test("an interrupted acceptance write reuses the same grant and provider key; a successful automatic retry is skipped", async t => {
  process.env.SOFTWARE_ORDER_MAIL_MODE = "resend";
  process.env.RESEND_API_KEY = "unused-fixture";
  const messages = new Set();
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    messages.add(init.headers["Idempotency-Key"] + init.body);
    return Response.json({ id: "provider-ack" });
  });
  let accepted = false;
  let simulateLostWrite = true;
  const digests = new Set();
  const db = { async rpc(_name, { p_action, p_data }) {
    switch (p_action) {
      case "create":
      case "get": return { data: order };
      case "begin_delivery": digests.add(p_data.token_digest); return { data: !accepted };
      case "finish_delivery":
        assert.equal(p_data.provider_id, "provider-ack");
        if (simulateLostWrite) return { error: { code: "503" } };
        accepted = true;
        return { data: true };
      default: throw new Error("Unexpected fixture RPC");
    }
  } };
  const ctx = { db, admin: { userId: randomUUID() } };
  const input = { request_id: randomUUID(), product_id: order.product_id, quantity: 100, recipient: order.recipient,
    expected_unit_price_minor: 2500, expected_version: order.version, expected_currency: "USD" };
  await assert.rejects(createOrder(ctx, { ...input, recipient: "invalid" }), /recipient email/);
  await assert.rejects(createOrder(ctx, { ...input, quantity: Number.MAX_SAFE_INTEGER }), /order total is too large/);
  await assert.rejects(createOrder(ctx, { ...input, lines: [input, { ...input, quantity: 0 }] }), /positive whole/);
  await assert.rejects(createOrder(ctx, { ...input, lines: [input, input] }), /each product once/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  await assert.rejects(createOrder(ctx, input), /Order data is unavailable/);
  simulateLostWrite = false;
  assert.equal((await createOrder(ctx, input)).id, order.id);
  assert.equal((await createOrder(ctx, input)).id, order.id);
  assert.equal(globalThis.fetch.mock.callCount(), 2);
  assert.equal(messages.size, 1);
  assert.equal(digests.size, 1);
});
