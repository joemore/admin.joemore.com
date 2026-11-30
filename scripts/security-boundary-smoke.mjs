// Run with Node 22+ from the Admin checkout. Only loopback fixtures are contacted.
// Actual Next forms, Server Actions, SSR cookie handling and route handlers are exercised.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const project = process.cwd();
const temporary = await mkdtemp(join(tmpdir(), "joemore-admin-boundary-"));
const issuer = "https://fixture.cloudflareaccess.com";
const audience = "a".repeat(64);
const signingKey = await generateKeyPair("RS256");
const authKey = await generateKeyPair("ES256");
const fixtureUser = randomUUID();
const fixtureSession = randomUUID();
const factor = randomUUID();
const backend = "fixture-backend-role";
const now = Math.floor(Date.now() / 1000);
let role = "editor", live = true, enrolled = false, pinned = null, proven = false;
let allowedWork = 0, signIns = 0, challenges = 0, refreshes = 0;
const tokens = new Set();
const account = () => ({ id: fixtureUser, email: "operator@example.invalid", aud: "authenticated",
  role: "authenticated", factors: enrolled ? [{ id: factor, factor_type: "totp", status: "verified" }] : [] });

async function session(aal) {
  const token = await new SignJWT({ role: "authenticated", session_id: fixtureSession, aal, is_anonymous: false })
    .setProtectedHeader({ alg: "ES256", kid: "auth-fixture" }).setSubject(fixtureUser).setAudience("authenticated")
    .setIssuedAt().setExpirationTime("1h").sign(authKey.privateKey);
  tokens.add(token);
  return { access_token: token, token_type: "bearer", refresh_token: "fixture-refresh", expires_in: 3600,
    expires_at: now + 3600, user: account() };
}
function assertion(sub) {
  return new SignJWT({ type: "app", email: "access@example.invalid" }).setProtectedHeader({ alg: "RS256", kid: "access-fixture" })
    .setSubject(sub).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime("5m").sign(signingKey.privateKey);
}

const expectedActor = { p_user_id: fixtureUser, p_session_id: fixtureSession, p_access_subject: "mapped-operator" };
const unexpected = [];
const fixture = createServer(async (req, res) => {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  const body = parts.length ? JSON.parse(Buffer.concat(parts)) : {};
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  const send = (status, data) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  try {
    if (req.url === "/access-keys") return send(200, { keys: [{ ...await exportJWK(signingKey.publicKey), alg: "RS256", kid: "access-fixture" }] });
    if (req.url === "/auth/v1/.well-known/jwks.json") return send(200, { keys: [{ ...await exportJWK(authKey.publicKey), alg: "ES256", kid: "auth-fixture" }] });
    if (req.url === "/auth/v1/token?grant_type=password") {
      signIns++;
      assert.equal(body.email, account().email);
      return send(200, await session("aal1"));
    }
    if (req.url === "/auth/v1/token?grant_type=refresh_token") {
      assert.equal(body.refresh_token, "fixture-refresh");
      refreshes++;
      return send(200, await session(proven ? "aal2" : "aal1"));
    }
    if (req.url.startsWith("/auth/v1/")) {
      assert.ok(tokens.has(token));
      if (req.url === "/auth/v1/user") return send(200, account());
      if (req.url === "/auth/v1/factors") return send(200, { id: factor, type: "totp", totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg"/>' } });
      if (req.url === `/auth/v1/factors/${factor}/challenge`) {
        challenges++;
        return send(200, { id: "fixture-challenge", type: "totp" });
      }
      if (req.url === `/auth/v1/factors/${factor}/verify`) {
        if (body.code !== "000123") return send(400, { code: "mfa_verification_failed", message: "Invalid fixture code" });
        enrolled = true;
        proven = true;
        return send(200, await session("aal2"));
      }
      if (req.url === "/auth/v1/logout?scope=global") { live = false; return send(200, {}); }
    }
    assert.equal(token, backend);
    if (req.url === "/rest/v1/rpc/admin_session_context") {
      if (!live || body.p_access_subject !== expectedActor.p_access_subject) return send(200, null);
      assert.deepEqual(body, expectedActor);
      return send(200, { role, user_id: fixtureUser, is_active: true, created_at: "2026-01-01", created_by: null,
        pinned_factor_id: pinned, verified_session_factor: Boolean(pinned && proven) });
    }
    assert.equal(req.headers["x-admin-user-id"], fixtureUser);
    assert.equal(req.headers["x-admin-session-id"], fixtureSession);
    assert.equal(req.headers["x-admin-access-subject"], expectedActor.p_access_subject);
    assert.equal(req.url, "/rest/v1/rpc/admin_creation_list");
    assert.deepEqual(body, expectedActor);
    allowedWork++;
    return send(200, { rows: [], has_more: false, server_now: new Date().toISOString(), summary: {} });
  } catch {
    unexpected.push(req.url.split("?")[0]);
    send(500, { message: "Unexpected fixture request" });
  }
});

// General fetch is restricted to loopback in this isolated child. Only the known
// fixture team's JWKS URL is translated; production code uses its normal verifier.
await writeFile(join(temporary, "loopback.cjs"), `
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.href === "https://fixture.cloudflareaccess.com/cdn-cgi/access/certs")
    return nativeFetch(process.env.FIXTURE_BASE + "/access-keys", init);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Only loopback is allowed");
  return nativeFetch(input, init);
};`);

let app, appLog = "";
try {
  await Promise.all(["src", "package.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs"].map(file =>
    cp(join(project, file), join(temporary, file), { recursive: true })));
  await symlink(join(project, "node_modules"), join(temporary, "node_modules"), "dir");
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const fixtureBase = "http://127.0.0.1:" + fixture.address().port;
  app = spawn(process.execPath, [join(project, "node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: temporary, detached: true,
    env: { PATH: process.env.PATH, HOME: temporary, TMPDIR: tmpdir(), NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: fixtureBase, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
      CLOUDFLARE_ACCESS_ISSUER: issuer, CLOUDFLARE_ACCESS_AUD: audience, ADMIN_DATABASE_JWT: backend,
      FIXTURE_BASE: fixtureBase, NODE_OPTIONS: "--require=" + join(temporary, "loopback.cjs") },
  });
  let base;
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => {
    appLog = (appLog + data).slice(-16000);
    base ||= appLog.match(/Local:\s*(http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  });
  const deadline = Date.now() + 60000;
  while (!base || !appLog.includes("Ready")) {
    if (app.exitCode !== null || Date.now() > deadline) throw new Error("Fixture Next process failed to start");
    await new Promise(resolve => setTimeout(resolve, 80));
  }

  const jar = new Map();
  const approved = await assertion(expectedActor.p_access_subject);
  async function request(path, { method = "GET", body, access = approved, origin = base, headers = {} } = {}) {
    const response = await fetch(base + path, { method, body, redirect: "manual",
      headers: { origin, cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
        ...(access ? { "cf-access-jwt-assertion": access } : {}), ...headers } });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.slice(0, cookie.indexOf(";"));
      const key = pair.slice(0, pair.indexOf("=")), value = pair.slice(pair.indexOf("=") + 1);
      if (key.startsWith("joemore-admin-session") && value) {
        assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=lax/i); assert.doesNotMatch(cookie, /Domain=/i);
      }
      if (value) jar.set(key, value); else jar.delete(key);
    }
    return response;
  }
  const formData = (html, label) => {
    const form = [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)].find(([, content]) => content.includes(label));
    assert.ok(form, "Expected form for " + label);
    const data = new FormData();
    for (const [input] of form[1].matchAll(/<input\b[^>]*>/g)) {
      if (!input.includes('type="hidden"')) continue;
      const decode = value => value.replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
      const name = input.match(/\bname="([^"]+)"/)?.[1];
      if (name) data.append(decode(name), decode(input.match(/\bvalue="([^"]*)"/)?.[1] || ""));
    }
    return data;
  };

  assert.equal((await request("/api/creations")).status, 401);
  const login = formData(await (await request("/login")).text(), 'name="password"');
  login.set("email", account().email); login.set("password", "local-fixture");
  const deniedLogin = await request("/login", { method: "POST", body: login, access: null });
  assert.match(await deniedLogin.text(), /through Cloudflare Access/); assert.equal(signIns, 0);
  const signedIn = await request("/login", { method: "POST", body: login });
  assert.equal(signedIn.status, 303); assert.equal(signedIn.headers.get("location"), "/mfa"); assert.equal(signIns, 1);
  const aal1Cookie = jar.get("joemore-admin-session");
  assert.ok(aal1Cookie);
  assert.equal((await request("/api/creations")).status, 403);
  assert.equal((await request("/dashboard")).headers.get("location"), "/mfa");
  assert.equal((await request("/api/creations", { access: null })).status, 403);
  assert.equal((await request("/api/creations", { access: await assertion("another-operator") })).status, 403);
  const enroll = formData(await (await request("/mfa")).text(), "Set up authenticator");
  const setup = await (await request("/mfa", { method: "POST", body: enroll })).text();
  assert.match(setup, /data:image\/svg\+xml;base64,/);
  const verify = formData(setup, "Verify code");
  verify.set("factorId", factor); verify.set("code", "000000");
  assert.match(await (await request("/mfa", { method: "POST", body: verify })).text(), /invalid or expired/);
  assert.equal(challenges, 1);
  verify.set("code", "000123");
  assert.match(await (await request("/mfa", { method: "POST", body: verify })).text(), /Authenticator verified/);
  assert.equal((await request("/api/creations")).status, 403);
  pinned = factor;
  assert.equal((await request("/dashboard")).status, 200);
  const forgedHeaders = { "x-admin-user-id": "untrusted", "x-admin-session-id": "untrusted", "x-admin-access-subject": "untrusted" };
  const allowed = await request("/api/creations", { headers: forgedHeaders });
  assert.equal(allowed.status, 200); assert.match(allowed.headers.get("cache-control"), /private.*no-store/);
  assert.equal((await request("/api/creations/" + randomUUID() + "/expiry", { method: "PATCH" })).status, 403);
  role = "admin";
  assert.equal((await request("/api/creations/" + randomUUID() + "/preview", { method: "POST", origin: "https://other.invalid" })).status, 403);
  role = "super_admin";
  assert.equal((await request("/api/creations")).status, 200);
  const verifiedCookie = jar.get("joemore-admin-session");
  jar.set("joemore-admin-session", aal1Cookie);
  assert.equal((await request("/api/creations")).status, 403);
  jar.set("joemore-admin-session", verifiedCookie);
  proven = false;
  assert.equal((await request("/api/creations")).status, 403);
  proven = true;
  const cookieSession = JSON.parse(Buffer.from(verifiedCookie.replace(/^base64-/, ""), "base64url"));
  cookieSession.expires_at = now - 10;
  jar.set("joemore-admin-session", "base64-" + Buffer.from(JSON.stringify(cookieSession)).toString("base64url"));
  assert.equal((await request("/api/creations")).status, 200);
  assert.ok(refreshes > 0, "an expired session should refresh");
  const signOut = formData(await (await request("/dashboard")).text(), "Sign out");
  const signedOut = await request("/dashboard", { method: "POST", body: signOut });
  assert.equal(signedOut.status, 303); assert.equal(signedOut.headers.get("location"), "/login");
  assert.equal((await request("/api/creations")).status, 401);
  jar.set("joemore-admin-session", verifiedCookie);
  assert.equal((await request("/api/creations")).status, 403);
  assert.equal(allowedWork, 3);
  assert.deepEqual(unexpected, []);
  console.log("PASS Next sign-in, setup, QR, rejected and verified code, pin approval, Access identity, AAL1/AAL2, actor attribution, editor scope, origin, refresh, logout, revoked session");
} finally {
  if (app?.pid) {
    try { process.kill(-app.pid, "SIGTERM"); } catch {}
    if (app.exitCode === null && app.signalCode === null) await once(app, "exit");
  }
  fixture.closeAllConnections(); fixture.close();
  await rm(temporary, { recursive: true, force: true });
}
