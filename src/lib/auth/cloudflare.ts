import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type AccessConfig = { issuer: string; audience: string };

function configuration(): AccessConfig | null {
  const issuer = process.env.CLOUDFLARE_ACCESS_ISSUER?.trim();
  const audience = process.env.CLOUDFLARE_ACCESS_AUD?.trim();
  if (!issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
      !audience || !/^[a-f0-9]{64}$/i.test(audience)) {
    return null;
  }
  return { issuer, audience };
}

let remote: { issuer: string; keys: JWTVerifyGetKey } | undefined;

export async function verifyAccessAssertion(
  assertion: string,
  config: AccessConfig,
  keys: JWTVerifyGetKey,
): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(assertion, keys, {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "sub"],
    });
    return payload.type === "app" && typeof payload.sub === "string" && payload.sub.length > 0 &&
      typeof payload.email === "string" && payload.email.length > 0
      ? payload.sub : null;
  } catch {
    // Do not expose the assertion, its claims, or details of signature failures.
    return null;
  }
}

async function accessSubject(assertion: string) {
  if (!assertion || assertion.length > 16384) return null;
  const config = configuration();
  if (!config) return null;
  if (remote?.issuer !== config.issuer) {
    const endpoint = new URL("/cdn-cgi/access/certs", config.issuer);
    remote = { issuer: config.issuer, keys: createRemoteJWKSet(endpoint, { timeoutDuration: 5000 }) };
  }
  return verifyAccessAssertion(assertion, config, remote.keys);
}

// Next supplies x-forwarded-* on direct development requests, including the
// loopback peer. An Access request always takes the signed-token path below.
function isLocalDevelopmentRequest(headers: Pick<Headers, "get">) {
  if (process.env.NODE_ENV !== "development") return false;
  const host = headers.get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(host)) return false;
  const forwardedHost = headers.get("x-forwarded-host");
  const peer = headers.get("x-forwarded-for");
  return (!forwardedHost || forwardedHost === host) &&
    (!peer || ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)) &&
    ["forwarded", "cf-ray", "cf-connecting-ip", "cf-access-authenticated-user-email"].every(name => headers.get(name) === null);
}

export async function acceptsAccessRequest(headers: Pick<Headers, "get">): Promise<boolean> {
  const assertion = headers.get("cf-access-jwt-assertion");
  if (assertion === null) return isLocalDevelopmentRequest(headers);
  return (await accessSubject(assertion)) !== null;
}
