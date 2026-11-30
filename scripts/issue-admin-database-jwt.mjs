// SEC-002. Execute OFFLINE on the trusted signing host. Never grant the app
// access to the signing JWK. Read a protected file or pipe runtime keys on stdin,
// never echo secrets or overwrite an existing token. Renew by day 23.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";

const [signingFile, issuer, outputFile] = process.argv.slice(2);
if (!signingFile || !issuer || !outputFile) {
  console.error("Usage: node scripts/issue-admin-database-jwt.mjs <mode-0600-JWK-file|-> <configured-https-GoTrue-issuer> <new-token-file>");
  process.exit(2);
}
function readKeys(source) {
  if (source === "-") {
    if (process.stdin.isTTY) throw Error();
    return JSON.parse(readFileSync(0, "utf8"));
  }
  const stat = statSync(source);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw Error();
  return JSON.parse(readFileSync(source, "utf8"));
}

function selectSigner(config) {
  const set = Array.isArray(config) ? config : config?.keys;
  if (set !== undefined) {
    if (!Array.isArray(set)) throw Error();
    // GoTrue v2.197.0 selects a single key marked "sign" across all algorithms.
    // A rotated verify-only key may still contain private fields.
    const signers = set.filter((key) => Array.isArray(key?.key_ops) && key.key_ops.includes("sign"));
    if (signers.length !== 1 || set.filter((key) => key?.kid === signers[0].kid).length !== 1) throw Error();
    return signers[0];
  }
  return config;
}

try {
  const parsedIssuer = new URL(issuer);
  if (parsedIssuer.protocol !== "https:" || parsedIssuer.search || parsedIssuer.hash ||
      parsedIssuer.username || parsedIssuer.password) throw Error();
  const jwk = selectSigner(readKeys(signingFile));
  if (jwk?.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d || typeof jwk.kid !== "string" || !jwk.kid.trim() ||
      (jwk.alg && jwk.alg !== "ES256") || (jwk.use && jwk.use !== "sig") ||
      (jwk.key_ops && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes("sign")))) throw Error();
  const privateKey = createPrivateKey({ key: jwk, format: "jwk" });
  const issued = Math.floor(Date.now() / 1000);
  const expires = issued + 30 * 86400;
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const parts = [encode({ alg: "ES256", typ: "JWT", kid: jwk.kid }),
    encode({ role: "joemore_admin_backend", aud: "authenticated", iss: issuer, iat: issued, exp: expires })].join(".");
  const signature = sign("sha256", Buffer.from(parts), { key: privateKey, dsaEncoding: "ieee-p1363" });
  writeFileSync(outputFile, parts + "." + signature.toString("base64url"), { flag: "wx", mode: 0o600 });
  console.log("Scoped Admin JWT created. Expires " + new Date(expires * 1000).toISOString());
} catch {
  console.error("Unable to issue the scoped token. Check the single active ES256 signer, key input, HTTPS issuer and unused output filename.");
  process.exitCode = 1;
}
