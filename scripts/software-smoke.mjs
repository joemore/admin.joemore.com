import assert from "node:assert/strict";

// Run against a configured Admin server; anonymous requests must stop before any writes.
const base = process.env.SOFTWARE_SMOKE_BASE_URL || "http://127.0.0.1:3000";
const id = "52fe722b-32e7-43cb-a734-2562751a5231";
const product = `/products/${id}`,
  release = `/releases/${id}`,
  file = `/files/${id}`;
const routes = [
  ["GET", "/price-tiers"],
  ["GET", "/price-tiers/migration"],
  ["POST", "/price-tiers"],
  ["GET", "/orders"],
  ["GET", "/orders/products"],
  ["POST", "/orders"],
  ["GET", `/orders/${id}`],
  ["POST", `/orders/${id}`],
  ["GET", "/products"],
  ["POST", "/products"],
  ["GET", product],
  ["PATCH", product],
  ["POST", `${product}/releases`],
  ["PATCH", release],
  ["POST", release],
  ["POST", `${release}/files`],
  ...["parts", "complete", "verify", "abort"].map((action) => [
    "POST",
    `${file}/${action}`,
  ]),
  ["GET", `${file}/download`],
  ["POST", "/cleanup"],
];
for (const [method, path] of routes) {
  const response = await fetch(new URL(`/api/software${path}`, base), {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    ...(method === "GET"
      ? {}
      : {
          headers: {
            "content-type": "application/json",
            origin: new URL(base).origin,
          },
          body: "{}",
        }),
  });
  assert.equal(response.status, 401, `${method} ${path}`);
  assert.match(
    response.headers.get("cache-control") || "",
    /private.*no-store/,
  );
}
const pages = ["/software", "/software/price-tiers", "/software/new", `/software/${id}`, "/software/orders", "/software/orders/new", `/software/orders/${id}`];
for (const path of pages) {
  const response = await fetch(new URL(path, base), {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 307, path);
  assert.equal(
    new URL(response.headers.get("location"), base).pathname,
    "/login",
    path,
  );
}
console.log(
  `PASS anonymous access rejected on ${routes.length} API operations and ${pages.length} pages`,
);
