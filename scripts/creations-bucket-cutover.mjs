// Run during the write pause described in docs/creations-cutover.md.
// Enumeration must finish before deletion so offsets cannot skip objects.
const bucket = "s2v__creation_media";
const args = process.argv.slice(2);
const remove = args[0] === "--delete" && args.length === 1;
if (args.length && !remove) throw new Error("Use no arguments to count, or --delete to empty the creations bucket.");
const origin = new URL(process.env.S2V_SUPABASE_URL || "");
const local = ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) && origin.protocol === "http:";
if ((!local && origin.origin !== "https://api-supabase.joemore.com") || origin.href !== origin.origin + "/") {
  throw new Error("Expected the JoeMore Supabase origin or a loopback test stack.");
}
const apiKey = process.env.S2V_SUPABASE_SECRET_KEY;
if (!apiKey) throw new Error("Set S2V_SUPABASE_SECRET_KEY from the Viewer server configuration.");
const pageSize = 100;

async function storage(method, path, body) {
  const result = await fetch(new URL("/storage/v1/" + path, origin), {
    method, redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { apikey: apiKey, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!result.ok) throw new Error("Storage " + method + " failed with HTTP " + result.status + ". Check the server configuration and rerun the inventory.");
  return result.json();
}

async function inventory() {
  const folders = [""];
  const keys = new Set();
  while (folders.length) {
    const prefix = folders.pop();
    for (let offset = 0; ; offset += pageSize) {
      const entries = await storage("POST", "object/list/" + bucket, {
        prefix, limit: pageSize, offset, sortBy: { column: "name", order: "asc" },
      });
      if (!Array.isArray(entries)) throw new Error("Unexpected Storage listing.");
      for (const entry of entries) {
        if (!entry.name || entry.name.includes("/")) throw new Error("Unexpected Storage entry name.");
        const key = prefix ? prefix + "/" + entry.name : entry.name;
        if (entry.id === null && entry.metadata === null) folders.push(key);
        else if (typeof entry.id === "string") keys.add(key);
        else throw new Error("Unrecognized Storage entry. Check the listing before continuing.");
      }
      if (entries.length < pageSize) break;
    }
  }
  return [...keys];
}

const details = await storage("GET", "bucket/" + bucket);
if (details.id !== bucket || details.public !== false) throw new Error("Expected a private creations bucket.");
if ((details.versioning_status ?? "DISABLED") !== "DISABLED") throw new Error("The creations bucket must have versioning disabled.");
const keys = await inventory();
console.log(origin.origin, bucket, "contains", keys.length, "objects.");
if (remove) {
  for (let offset = 0; offset < keys.length; offset += pageSize) {
    await storage("DELETE", "object/" + bucket, { prefixes: keys.slice(offset, offset + pageSize) });
  }
  if ((await inventory()).length) throw new Error("The bucket still contains objects. Keep writes paused and inspect before clearing SQL records.");
  console.log("Confirmed empty via Storage API.");
}
