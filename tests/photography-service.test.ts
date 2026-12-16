import assert from "node:assert/strict";
import test from "node:test";
import { createPhotographyService } from "../src/lib/photography/service";
import type { PhotographyR2 } from "../src/lib/photography/storage";
import { stripWebpMetadata } from "../src/lib/photography/webp";
import { config, fixture, ready, request } from "./fixtures/photography";

test("draft import signs only private files and completion verifies every derivative", async () => {
  const f = fixture(), ticket = await f.service.initiate(request);
  assert.equal(ticket.files.length, 3); assert.equal(f.publicR2.copied.length, 0);
  await assert.rejects(f.service.complete(ticket.id), /missing/);
  f.upload((await f.store.get(ticket.id))!); const row = await f.service.complete(ticket.id);
  assert.equal(row.status, "draft"); assert.equal(row.storage_status, "ready"); assert.equal(row.public_key, null);
  assert.equal((await f.service.complete(ticket.id)).storage_status, "ready");
});
test("missing identity, unsafe originals and unreviewed downloads are rejected at import", async () => {
  await assert.rejects(fixture("").service.initiate(request), /administrator/);
  await assert.rejects(fixture().service.initiate({ ...request, original: { filename: "x.svg", mimeType: "image/svg+xml", sizeBytes: 20 } }), /not allowed/);
  await assert.rejects(fixture().service.initiate({ ...request, metadata: { allow_original_download: true } }), /Review/);
});
test("owner isolation and exact MIME/signature verification protect completion", async () => {
  const f = fixture(), ticket = await f.service.initiate(request);
  const other = createPhotographyService({ ...f, config, privateBucket: "private", userId: "other" });
  await assert.rejects(other.complete(ticket.id), /Only the uploader/); await assert.rejects(other.abort(ticket.id), /Only the uploader/);
  f.upload((await f.store.get(ticket.id))!); f.privateR2.invalidSignature = true;
  await assert.rejects(f.service.complete(ticket.id), /approved/); assert.equal((await f.store.get(ticket.id))?.storage_status, "failed");
});
test("multipart signing and completion validate server-known part count and size", async () => {
  const f = fixture(), ticket = await f.service.initiate({ ...request, original: { ...request.original, sizeBytes: 101 } });
  assert.equal(ticket.files[0].mode, "multipart");
  await assert.rejects(f.service.signParts(ticket.id, "original", [0]), /part number/);
  await assert.rejects(f.service.signParts(ticket.id, "original", [1,1]), /Invalid multipart/);
  const parts = await f.service.signParts(ticket.id, "original", [3]); assert.match(parts[0].upload.url, /3\/1$/);
  f.privateR2.parts = [{ partNumber: 1, size: 50, etag: "1" }, { partNumber: 2, size: 1, etag: "2" }];
  await assert.rejects(f.service.complete(ticket.id), /parts are missing/);
});
test("publication tracks retryable partial operations and publishes only derivatives", async () => {
  const f = fixture(), row = await ready(f); f.publicR2.failCopy = true;
  await assert.rejects(f.service.publish(row.id), /unavailable/);
  const interrupted = (await f.store.get(row.id))!;
  assert.equal(interrupted.status, "draft"); assert.equal(interrupted.storage_status, "publishing"); assert.ok(interrupted.public_key);
  f.publicR2.failCopy = false; const published = await f.service.publish(row.id);
  assert.equal(published.status, "published"); assert.equal(f.publicR2.copied.length, 2);
  assert.ok(f.publicR2.copied.every((key) => key.startsWith(`u/photography/${row.id}/`) && !key.includes("original")));
});
test("unpublish hides metadata before deletion and retains originals through failures", async () => {
  const f = fixture(), row = await ready(f); await f.service.publish(row.id); f.publicR2.failRemove = true;
  await assert.rejects(f.service.unpublish(row.id), /unavailable/);
  assert.equal((await f.store.get(row.id))?.status, "draft"); assert.equal(f.privateR2.removed.length, 0);
  f.publicR2.failRemove = false; const hidden = await f.service.unpublish(row.id);
  assert.equal(hidden.public_key, null); assert.equal(hidden.storage_status, "ready"); assert.ok(f.privateR2.objects.has(row.original_key));
});
test("private original download requires published, reviewed, explicit permission", async () => {
  const f = fixture(), row = await ready(f);
  await assert.rejects(f.service.download(row.id), /individually reviewed/);
  await f.service.publish(row.id); await assert.rejects(f.service.download(row.id), /individually reviewed/);
  await f.store.update(row.id, { allow_original_download: true, original_gps_reviewed: true });
  assert.equal(await f.service.download(row.id), "https://r2.example/signed-original");
  await f.service.unpublish(row.id); await assert.rejects(f.service.download(row.id), /individually reviewed/);
});
test("cleanup waits until bearer permissions expire and never deletes ready originals", async () => {
  const f = fixture(), retained = await ready(f), ticket = await f.service.initiate({ ...request, fingerprint: "b".repeat(64) });
  f.upload((await f.store.get(ticket.id))!); await f.service.abort(ticket.id);
  assert.equal((await f.service.cleanup()).cleaned, 0); f.advance((86400 + 721) * 1000);
  assert.equal((await f.service.cleanup()).cleaned, 1); assert.ok(f.privateR2.objects.has(retained.original_key));
  assert.equal((await f.service.cleanup()).cleaned, 0);
});
test("object ownership markers prevent deleting unrelated objects", async () => {
  const f = fixture(), row = await ready(f); const published = await f.service.publish(row.id);
  f.publicR2.objects.get(published.public_key!)!.metadata = { "asset-id": "unrelated" };
  await assert.rejects(f.service.unpublish(row.id), /ownership marker/); assert.equal(f.publicR2.removed.length, 0);
});
test("a slow publication copy finishing after unpublish is compensated without touching originals", async () => {
  const f = fixture(), row = await ready(f), copy = f.publicR2.publishFrom.bind(f.publicR2);
  let interrupted = false;
  f.publicR2.publishFrom = async (...args: Parameters<PhotographyR2["publishFrom"]>) => {
    if (!interrupted) { interrupted = true; f.advance(120001); await f.service.unpublish(row.id); }
    await copy(...args);
  };
  await assert.rejects(f.service.publish(row.id), /changed during/);
  assert.equal((await f.store.get(row.id))?.status, "draft"); assert.equal(f.publicR2.objects.size, 0);
  assert.ok(f.privateR2.objects.has(row.original_key));
});
test("public WebP sanitizer removes EXIF/XMP and updates RIFF flags and sizes", () => {
  const chunk = (type: string, body: number[]) => { const bytes = new Uint8Array(8 + body.length + body.length % 2); bytes.set(new TextEncoder().encode(type)); new DataView(bytes.buffer).setUint32(4, body.length, true); bytes.set(body, 8); return bytes; };
  const chunks = [chunk("VP8X", [12,0,0,0,0,0,0,0,0,0]), chunk("EXIF", [1,2]), chunk("XMP ", [3,4]), chunk("VP8 ", [5,6])];
  const input = new Uint8Array(12 + chunks.reduce((n,c) => n+c.length,0)); input.set(new TextEncoder().encode("RIFF0000WEBP")); new DataView(input.buffer).setUint32(4,input.length-8,true); let offset=12; for(const c of chunks){input.set(c,offset);offset+=c.length;}
  const output = stripWebpMetadata(input), text = new TextDecoder().decode(output);
  assert.ok(!text.includes("EXIF") && !text.includes("XMP ")); assert.equal(output[20], 0); assert.equal(new DataView(output.buffer).getUint32(4,true),output.length-8);
  assert.throws(()=>stripWebpMetadata(input.slice(0,20)),/Incomplete/);
});
