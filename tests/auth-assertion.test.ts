import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { acceptsAccessRequest, verifyAccessAssertion } from "../src/lib/auth/cloudflare";

test("the origin accepts only a signed, current, human Access application assertion for this issuer and audience", async () => {
  const config = { issuer: "https://example.cloudflareaccess.com", audience: "fixture-app" };
  const signing = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const claims = { iss: config.issuer, aud: [config.audience], sub: "fixture-subject", email: "admin@example.invalid",
    type: "app", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 };
  for (const [overrides, key, allowed] of [
    [{}, signing.privateKey, true], [{}, other.privateKey, false],
    [{ iss: "https://other.cloudflareaccess.com" }, signing.privateKey, false],
    [{ aud: "different-app" }, signing.privateKey, false], [{ exp: 1 }, signing.privateKey, false],
    [{ exp: undefined }, signing.privateKey, false], [{ nbf: claims.exp }, signing.privateKey, false],
    [{ sub: "" }, signing.privateKey, false], [{ email: undefined }, signing.privateKey, false],
    [{ type: "org" }, signing.privateKey, false],
  ] as const) {
    const assertion = await new SignJWT({ ...claims, ...overrides }).setProtectedHeader({ alg: "RS256" }).sign(key);
    const subject = await verifyAccessAssertion(assertion, config, async () => signing.publicKey);
    assert.equal(subject, allowed ? claims.sub : null);
  }
});

test("only direct development requests to loopback may omit the assertion", async () => {
  const env: NodeJS.Dict<string> = process.env;
  const original = env.NODE_ENV;
  const local = { host: "localhost:3001", "x-forwarded-host": "localhost:3001", "x-forwarded-for": "::1" };
  try {
    env.NODE_ENV = "development";
    assert.equal(await acceptsAccessRequest(new Headers(local)), true);
    for (const [name, value] of [
      ["host", "admin.example.com"], ["x-forwarded-host", "admin.example.com"],
      ["x-forwarded-for", "10.0.0.1"], ["cf-ray", "ray"],
      ["cf-access-authenticated-user-email", "test@example.com"], ["cf-access-jwt-assertion", ""],
    ]) {
      const headers = new Headers(local);
      headers.set(name, value);
      assert.equal(await acceptsAccessRequest(headers), false);
    }
    env.NODE_ENV = "production";
    assert.equal(await acceptsAccessRequest(new Headers(local)), false);
  } finally {
    if (original === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = original;
  }
});
