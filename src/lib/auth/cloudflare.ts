import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type AccessConfig = { issuer: string; audience: string };

function configuration(): AccessConfig {
  const issuer = process.env.CLOUDFLARE_ACCESS_ISSUER?.trim();
  const audience = process.env.CLOUDFLARE_ACCESS_AUD?.trim();
  if (!issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
      !audience || !/^[a-f0-9]{64}$/i.test(audience)) {
    throw new Error("Configure the Cloudflare Access team issuer and Admin audience.");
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

export async function accessSubject(assertion: string | null) {
  if (!assertion || assertion.length > 16384) return null;
  const config = configuration();
  if (remote?.issuer !== config.issuer) {
    const endpoint = new URL("/cdn-cgi/access/certs", config.issuer);
    remote = { issuer: config.issuer, keys: createRemoteJWKSet(endpoint, { timeoutDuration: 5000 }) };
  }
  return verifyAccessAssertion(assertion, config, remote.keys);
}
