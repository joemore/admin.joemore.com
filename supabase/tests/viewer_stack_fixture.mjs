// Called by stack_rehearsal.py --viewer-schema. Uses only disposable loopback services.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const env = process.env;
const { VIEWER_SOURCE: source, STORAGE_URL: storage, REST_URL: rest } = env;
for (const url of [storage, rest]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
const actor = JSON.parse(env.VERIFIED_ACTOR);
const legacy = env.SCENE_SCHEMA === "6";
const load = file => import(pathToFileURL(join(source, file)).href);
const { startPreviewServer } = await load("src/server.mjs");
const { creation, photo, zip } = await load("test/fixtures.mjs");
const { CreationStore } = await load("src/store.mjs");

// Model only the gateway's path routing and API-key translation. PostgREST,
// Storage, GoTrue, Postgres and the Viewer receiver are real release code.
const gateway = createServer(async (req, res) => {
  try {
    assert.equal(req.headers.apikey, "local-service-key");
    const prefix = ["/storage/v1", "/rest/v1"].find(path => req.url.startsWith(path + "/"));
    assert.ok(prefix);
    const target = (prefix === "/storage/v1" ? storage : rest) + req.url.slice(prefix.length);
    const headers = { authorization: "Bearer " + env.SERVICE_JWT };
    for (const key of ["content-type", "range", "x-upsert", "cache-control"]) {
      if (req.headers[key]) headers[key] = req.headers[key];
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const response = await fetch(target, {
      method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    const data = Buffer.from(await response.arrayBuffer());
    for (const key of ["content-type", "content-length", "accept-ranges", "content-range"]) {
      if (response.headers.has(key)) res.setHeader(key, response.headers.get(key));
    }
    res.writeHead(response.status).end(data);
  } catch {
    res.writeHead(500).end();
  }
});

async function adminRpc(name, args = {}) {
  const response = await fetch(rest + "/rpc/" + name, {
    method: "POST", headers: { authorization: "Bearer " + env.ADMIN_JWT, "content-type": "application/json" },
    body: JSON.stringify({ ...actor, ...args }), redirect: "error",
  });
  if (!response.ok) throw new Error(name + " returned HTTP " + response.status);
  return response.json();
}

async function publish(base) {
  const manifest = creation("gallery-of-you", {
    "artwork.01.landscapes.image": { uploadId: "photo", fit: "contain" },
    "artwork.01.landscapes.title": "Private rehearsal",
  }, { photo: "media/family.png" });
  const bytes = zip(manifest, { "media/family.png": await photo() });
  const origin = "http://localhost:6555";
  const ticket = await fetch(base + "/api/previews/tickets", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ sha256: createHash("sha256").update(bytes).digest("hex") }),
  });
  assert.equal(ticket.status, 200);
  const posted = await fetch(base + "/api/previews", {
    method: "POST", headers: { origin, "content-type": "application/zip", "x-creation-ticket": (await ticket.json()).ticket },
    body: bytes,
  });
  assert.equal(posted.status, 201);
  const { previewId, previewUrl } = await posted.json();
  assert.match(previewId, legacy ? /^[a-f0-9]{64}$/ : /^[a-z0-9]{16}$/);
  assert.equal(new URL(previewUrl).pathname, legacy ? "/gallery-of-you/" : "/");
  assert.equal(new URL(previewUrl).searchParams.get(legacy ? "preview" : "c"), previewId);
  return previewId;
}

async function mediaDigest(base, id) {
  if (!legacy) assert.equal((await fetch(base + "/?c=" + id, { redirect: "manual" })).status, 302);
  const descriptor = await fetch(base + "/api/previews/" + id);
  assert.equal(descriptor.status, 200);
  const data = await descriptor.json();
  assert.equal(data.sceneId, "gallery-of-you");
  const asset = Object.values(data.assets).find(item => item?.url);
  assert.ok(asset);
  const media = await fetch(base + asset.url);
  assert.equal(media.status, 200);
  assert.match(media.headers.get("content-type"), /image\/webp/);
  const bytes = Buffer.from(await media.arrayBuffer());
  assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
  assert.equal((await fetch(base + asset.url, { method: "HEAD" })).status, 200);
  return createHash("sha256").update(bytes).digest("hex");
}

let server;
try {
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const store = new CreationStore({
    url: "http://127.0.0.1:" + gateway.address().port, key: "local-service-key",
    directory: join(env.FIXTURE_DIRECTORY, "spool"), cleanupInterval: 0,
  });
  server = await startPreviewServer({
    store, retrySecret: randomBytes(32).toString("hex"), port: 0,
    publicBaseUrl: "http://localhost:5999", allowedOrigins: ["http://localhost:6555"],
  });
  const base = "http://127.0.0.1:" + server.server.address().port;
  const file = join(env.FIXTURE_DIRECTORY, "before-upgrade.json");
  if (env.PHASE === "before") {
    const id = await publish(base);
    await writeFile(file, JSON.stringify({ id, digest: await mediaDigest(base, id) }), { mode: 0o600 });
  } else {
    assert.equal(env.PHASE, "after");
    const original = JSON.parse(await readFile(file, "utf8"));
    assert.equal(await mediaDigest(base, original.id), original.digest);
    const published = await publish(base);
    const digest = await mediaDigest(base, published);
    const { rows } = await adminRpc("admin_creation_list");
    assert.equal(rows.length, 2);
    const [row] = rows;
    const grant = await adminRpc("admin_creation_preview", { p_creation_id: row.id });
    assert.equal(await mediaDigest(base, grant.token), digest);
    await adminRpc("admin_creation_edit_expiry", {
      p_creation_id: row.id, p_expected_expires_at: row.expires_at, p_expires_at: row.published_at,
    });
    for (const id of [grant.token, published]) {
      assert.equal((await fetch(base + "/api/previews/" + id)).status, 410);
    }
    await store.cleanup();
    assert.equal((await adminRpc("admin_creation_list")).rows.length, 1);
    assert.equal(await mediaDigest(base, original.id), original.digest);
  }
  console.log(`PASS Viewer schema ${env.SCENE_SCHEMA} ${env.PHASE} Storage upgrade`);
} finally {
  await server?.close();
  gateway.closeAllConnections();
  gateway.close();
}
