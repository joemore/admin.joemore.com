import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { verifyAccessAssertion } from "../src/lib/auth/cloudflare";
import { totpAttempt } from "../src/lib/auth/mfa";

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

test("challenge form accepts six digits and the operator-pinned factor only", () => {
  const pinned = "a529475b-ef7b-4e65-aecd-b22dd7dc72a2";
  assert.deepEqual(totpAttempt(pinned, "000123", pinned), { factorId: pinned, code: "000123" });
  assert.ok(totpAttempt(pinned, "000123", null));
  for (const code of ["12345", "12 3456", "0000000", null]) assert.equal(totpAttempt(pinned, code, pinned), null);
  assert.equal(totpAttempt(pinned, "000123", "a-different-factor"), null);
  assert.equal(totpAttempt("untrusted", "000123", null), null);
});
