import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import test from "node:test";
import type { ObjectUpload, R2Head, R2Part } from "../src/lib/media/r2";
import { MediaError } from "../src/lib/media/types";
import type { SoftwareFileRow } from "../src/lib/software/file-types";
import type { SoftwareStorage } from "../src/lib/software/storage";
import { createSoftwareUploads, type SoftwareFileStore } from "../src/lib/software/upload-service";
import { hashSoftwareZip } from "../src/lib/software/verify-zip";

const MiB = 1024 ** 2;
async function sha256(path: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}

// One stored file with CRC, central directory, end record and real payload bytes.
// This can be opened with ordinary ZIP tools; its on-disk size drives multipart.
async function makeZip(path: string, size: number) {
  const data = Buffer.alloc(MiB, 0x41);
  const name = Buffer.from("demo.txt");
  let crc = 0;
  for (let offset = 0; offset < size; offset += data.length) crc = crc32(data.subarray(0, Math.min(size - offset, data.length)), crc);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(size, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50);
  directory.writeUInt16LE(20, 4);
  directory.writeUInt16LE(20, 6);
  directory.writeUInt32LE(crc, 16);
  directory.writeUInt32LE(size, 20);
  directory.writeUInt32LE(size, 24);
  directory.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + size, 16);
  const out = await open(path, "w");
  try {
    await out.write(local);
    await out.write(name);
    for (let offset = 0; offset < size; offset += data.length) await out.write(data.subarray(0, Math.min(size - offset, data.length)));
    await out.write(Buffer.concat([directory, name, end]));
  } finally { await out.close(); }
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "software-upload-test-"));
  const files = new Map<string, SoftwareFileRow>();
  const objects = new Map<string, R2Head>();
  const sessions = new Map<string, { input: ObjectUpload; parts: Map<number, R2Part> }>();
  const grants = new Map<string, { input?: ObjectUpload; session?: string; part?: number; size: number }>();
  let now = Date.now(), completed = 0, loseCompletion = false, failRead = false, failPart = false;
  const objectPath = (key: string) => join(dir, basename(key));
  const head = (input: ObjectUpload): R2Head => ({ size: input.size, mimeType: input.mimeType, etag: randomUUID(), metadata: { "asset-id": input.assetId }, lastModified: null });
  const store: SoftwareFileStore = {
    async get(id) { return files.get(id) || null; },
    async create(request) {
      const row: SoftwareFileRow = {
        ...request, is_primary: request.is_primary ?? !Array.from(files.values()).some((item) => item.release_id === request.release_id && item.is_primary),
        lease_token: null, lease_expires_at: null, error_message: null, upload_state: "pending", etag: null,
        sha256: null, upload_id: null, created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
      };
      files.set(row.id, row);
      return row;
    },
    async update(row, patch) {
      const current = files.get(row.id);
      if (!current || current.upload_state !== row.upload_state || current.lease_token !== row.lease_token) throw new MediaError("Lease/state changed.", 409);
      const saved = { ...current, ...patch, updated_at: new Date(now).toISOString() };
      files.set(row.id, saved);
      return saved;
    },
    async remove(row) { files.delete(row.id); },
    async stale(_before, accountId, bucket) { return [...files.values()].filter(row => row.object_account_id === accountId && row.object_bucket === bucket); },
  };
  function grant(input: { input?: ObjectUpload; session?: string; part?: number; size: number }) {
    const token = randomUUID();
    grants.set(token, input);
    return { url: token, headers: {} };
  }
  const storage: SoftwareStorage = {
    accountId: "a".repeat(32), bucket: "rehearsal-software",
    maxFileSize: 2 * 1024 ** 3, partSize: 16 * MiB, multipartThreshold: 64 * MiB, signedUrlSeconds: 600,
    async head(key) { return objects.get(key) || null; },
    async signPut(input) { return grant({ input, size: input.size }); },
    async initiateMultipart(input) {
      const id = randomUUID();
      sessions.set(id, { input, parts: new Map() });
      return id;
    },
    async signPart(_key, session, part, size) { return grant({ session, part, size }); },
    async listParts(_key, id) { return [...sessions.get(id)!.parts.values()].sort((a, b) => a.partNumber - b.partNumber); },
    async completeMultipart(key, id, ordered, ifAbsent) {
      assert.equal(ifAbsent, true);
      assert.ok(!objects.has(key), "immutable multipart completion");
      const session = sessions.get(id)!;
      const out = await open(objectPath(key), "wx");
      try {
        for (const p of ordered) for await (const chunk of createReadStream(join(dir, id + "-" + p.partNumber))) await out.write(chunk);
      } finally { await out.close(); }
      objects.set(key, head(session.input));
      sessions.delete(id);
      completed++;
      if (loseCompletion) { loseCompletion = false; throw new Error("Response lost after committing object"); }
    },
    async abortMultipart(_key, id) { sessions.delete(id); },
    async remove(key) { await unlink(objectPath(key)); objects.delete(key); },
    async *stream(key, id, size, etag) {
      const h = objects.get(key)!;
      assert.equal(h.metadata["asset-id"], id);
      assert.equal(h.size, size);
      assert.equal(h.etag, etag);
      if (failRead) { failRead = false; throw new Error("Transient S3 error"); }
      yield* createReadStream(objectPath(key));
    },
    async downloadUrl(key, filename) {
      return `https://private.invalid/${key}?filename=${encodeURIComponent(filename)}&signed=test-only`;
    },
  };
  async function transfer(token: string, source: string, start: number, length: number) {
    const g = grants.get(token)!;
    assert.equal(g.size, length);
    if (g.part === 2 && failPart) { failPart = false; throw new Error("Part interrupted"); }
    const destination = g.input ? objectPath(g.input.key) : join(dir, g.session + "-" + g.part);
    if (g.input) assert.ok(!objects.has(g.input.key), "immutable single upload");
    await pipeline(createReadStream(source, { start, end: start + length - 1 }), createWriteStream(destination));
    if (g.input) objects.set(g.input.key, head(g.input));
    else {
      const session = sessions.get(g.session!)!;
      session.parts.set(g.part!, { partNumber: g.part!, size: length, etag: randomUUID() });
    }
  }
  return {
    dir, files, objects, storage, objectPath, transfer,
    service: createSoftwareUploads({ store, storage, userId: randomUUID(), now: () => now }),
    advance: (duration: number) => { now += duration; }, count: () => completed,
    interruptCompletion: () => { loseCompletion = true; }, interruptRead: () => { failRead = true; }, interruptPart: () => { failPart = true; },
    close: () => rm(dir, { recursive: true, force: true }),
  };
}

async function rehearsal(f: Awaited<ReturnType<typeof fixture>>, source: string, release: string, interrupt = false) {
  const size = (await stat(source)).size;
  const plan = await f.service.initiate(release, { filename: basename(source), sizeBytes: size, expectedSha256: await sha256(source) });
  if ("upload" in plan && plan.upload) {
    await f.transfer(plan.upload.url, source, 0, size);
  } else {
    assert.equal(plan.mode, "multipart");
    if (interrupt) f.interruptPart();
    for (let part = 1; part <= plan.partCount; part++) {
      const start = (part - 1) * plan.partSize;
      const length = Math.min(size - start, plan.partSize);
      if (part === 2 && interrupt) {
        const first = await f.service.signPart(plan.fileId, part);
        await assert.rejects(f.transfer(first.url, source, start, length), /interrupted/);
      }
      const permission = await f.service.signPart(plan.fileId, part);
      await f.transfer(permission.url, source, start, length);
    }
    if (interrupt) {
      f.interruptCompletion();
      await assert.rejects(f.service.complete(plan.fileId), /Completion was interrupted/);
    }
  }
  assert.equal((await f.service.complete(plan.fileId)).state, "uploaded");
  assert.equal((await f.service.complete(plan.fileId)).state, "uploaded");
  await assert.rejects(f.service.download(plan.fileId), /Verify/);
  if (interrupt) {
    f.interruptRead();
    await (await f.service.verify(plan.fileId)).run!();
    assert.equal(f.files.get(plan.fileId)?.upload_state, "verification_failed");
  }
  const verification = await f.service.verify(plan.fileId);
  assert.equal((await f.service.verify(plan.fileId)).run, undefined);
  await verification.run!();
  assert.equal((await f.service.complete(plan.fileId)).state, "verified");
  const signed = new URL(await f.service.download(plan.fileId));
  assert.equal(signed.searchParams.get("filename"), basename(source));
  const expected = await sha256(source);
  assert.equal(await sha256(f.objectPath(signed.pathname)), expected);
  assert.equal(f.files.get(plan.fileId)?.sha256, expected);
  return plan.fileId;
}

test("small and multipart ZIPs share one release; a failed part, lost completion and failed verification each recover independently", async () => {
  const f = await fixture();
  try {
    const release = randomUUID();
    const a = join(f.dir, "birthday-project.zip"), b = join(f.dir, "birthday-assets.zip");
    await makeZip(a, 129);
    await makeZip(b, 64 * MiB);
    const first = await rehearsal(f, a, release);
    const second = await rehearsal(f, b, release, true);
    assert.equal(f.count(), 1);
    assert.equal(f.files.get(first)?.is_primary, true);
    assert.equal(f.files.get(second)?.is_primary, false);
    assert.deepEqual(await f.service.cleanup(), { cleaned: 0, failed: 0 });
    const row = f.files.get(first)!;
    f.objects.get(row.object_key)!.metadata["asset-id"] = "foreign";
    await assert.rejects(f.service.download(first), /ownership/);
    await f.service.cancel(first);
    assert.deepEqual(await f.service.cleanup(), { cleaned: 0, failed: 0 });
    f.advance(601_000);
    assert.deepEqual(await f.service.cleanup(), { cleaned: 0, failed: 1 });
    f.objects.get(row.object_key)!.metadata["asset-id"] = first;
    assert.deepEqual(await f.service.cleanup(), { cleaned: 1, failed: 0 });
    assert.equal(f.files.has(first), false);
    assert.equal(f.files.get(second)?.upload_state, "verified");
  } finally { await f.close(); }
});

test("unfinished or disguised software files cannot verify", async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.service.initiate(randomUUID(), { filename: "app.exe", sizeBytes: 42 }), /not allowed/);
    const plan = await f.service.initiate(randomUUID(), { filename: "sample.zip", sizeBytes: 42, expectedSha256: "a".repeat(64) });
    await assert.rejects(f.service.complete(plan.fileId), /missing/);
    const path = join(f.dir, "sample.zip");
    await writeFile(path, Buffer.concat([Buffer.from([0x50,0x4b,3,4]), Buffer.alloc(38)]));
    assert.ok("upload" in plan && plan.upload);
    await f.transfer(plan.upload.url, path, 0, 42);
    await f.service.complete(plan.fileId);
    await (await f.service.verify(plan.fileId)).run!();
    assert.match(f.files.get(plan.fileId)?.error_message ?? "", /end record/);
    assert.equal(f.files.get(plan.fileId)?.sha256, null);
    f.advance(30 * 3600000);
    await f.service.cleanup();
    assert.ok(f.files.has(plan.fileId), "independent verification retry keeps the stored bytes");
  } finally { await f.close(); }
});

test("full-file verifier checks split headers, the entire payload, trailing ZIP comments and truncated streams", async () => {
  const f = await fixture();
  try {
    const file = join(f.dir, "commented.zip");
    await makeZip(file, 7);
    const zip = await readFile(file);
    zip.writeUInt16LE(65535, zip.length - 2);
    const data = Buffer.concat([zip, Buffer.alloc(65535, 33)]);
    async function* chunks() {
      yield data.subarray(0, 2);
      yield data.subarray(2, 1024);
      yield data.subarray(1024);
    }
    assert.equal(await hashSoftwareZip(chunks(), data.length), createHash("sha256").update(data).digest("hex"));
    await assert.rejects(hashSoftwareZip(chunks(), data.length + 1), /size differs/);
    await assert.rejects(hashSoftwareZip(chunks(), data.length - 1), /exceeds/);
  } finally { await f.close(); }
});

const candidate = process.env.SOFTWARE_REHEARSAL_ZIP;
test("Command Center 0.0.2 private release-matrix rehearsal", { skip: !candidate }, async () => {
  assert.equal(basename(candidate!), "command-center-v0.0.2-product.zip");
  assert.equal((await stat(candidate!)).size, 175928131);
  const f = await fixture();
  try {
    const id = await rehearsal(f, candidate!, randomUUID(), true);
    assert.equal(f.files.get(id)?.sha256, "d82c1fc9c4b7458d0d49d51dd38ce73bb4a5ead54bed15e8ef9a1bf3a94e25e9");
  } finally { await f.close(); }
});

test("an interrupted verification lease can be reclaimed and a stale worker cannot replace the winner's result", async () => {
  const f = await fixture();
  try {
    const path = join(f.dir, "recover.zip");
    await makeZip(path, 70);
    const sizeBytes = (await stat(path)).size;
    const plan = await f.service.initiate(randomUUID(), { filename: "recover.zip", sizeBytes, expectedSha256: await sha256(path) });
    assert.ok("upload" in plan && plan.upload);
    await f.transfer(plan.upload.url, path, 0, sizeBytes);
    await f.service.complete(plan.fileId);
    const stopped = await f.service.verify(plan.fileId);
    assert.ok(stopped.run);
    await assert.rejects(f.service.cancel(plan.fileId), /busy/);
    f.advance(6 * 60_000);
    const replacement = await f.service.verify(plan.fileId);
    assert.ok(replacement.run);
    await stopped.run();
    assert.equal(f.files.get(plan.fileId)?.upload_state, "verifying");
    await replacement.run();
    assert.equal(f.files.get(plan.fileId)?.sha256, await sha256(path));
    assert.equal(f.files.get(plan.fileId)?.upload_state, "verified");
  } finally { await f.close(); }
});

test("a single PUT grant cannot start its expiry window after the draft is cancelled", async () => {
  const f = await fixture();
  try {
    const signer = f.storage.signPut;
    let releaseSigner!: () => void;
    const wait = new Promise<void>(resolve => { releaseSigner = resolve; });
    let notified!: () => void;
    const signing = new Promise<void>(resolve => { notified = resolve; });
    f.storage.signPut = async input => { notified(); await wait; return signer(input); };
    const opening = f.service.initiate(randomUUID(), { filename: "slow-signing.zip", sizeBytes: 32, expectedSha256: "a".repeat(64) });
    await signing;
    assert.equal(f.files.size, 0, "a slow signer cannot publish a newer grant for an already-cancelled row");
    f.advance(30 * 60000);
    releaseSigner();
    const plan = await opening;
    await f.service.cancel(plan.fileId);
    f.advance(599000);
    assert.deepEqual(await f.service.cleanup(), { cleaned: 0, failed: 0 });
    f.advance(2000);
    assert.deepEqual(await f.service.cleanup(), { cleaned: 1, failed: 0 });
  } finally { await f.close(); }
});

test("saved files keep their original R2 account and bucket across configuration changes", async () => {
  const f = await fixture();
  try {
    const path = join(f.dir, "private.zip");
    await makeZip(path, 88);
    const id = await rehearsal(f, path, randomUUID());
    const saved = f.files.get(id)!;
    assert.equal(saved.object_bucket, "rehearsal-software");
    assert.equal(saved.object_account_id, "a".repeat(32));
    f.storage.bucket = "another-software-bucket";
    await assert.rejects(f.service.download(id), /different R2 account or software bucket/);
    await assert.rejects(f.service.cancel(id), /different R2 account or software bucket/);
    f.storage.bucket = saved.object_bucket;
    f.storage.accountId = "b".repeat(32);
    await assert.rejects(f.service.verify(id), /different R2 account or software bucket/);
    f.storage.accountId = saved.object_account_id;
    await f.service.cancel(id);
    f.advance(601000);
    f.storage.bucket = "another-software-bucket";
    assert.deepEqual(await f.service.cleanup(), { cleaned: 0, failed: 0 });
    assert.ok(f.objects.has(saved.object_key));
    f.storage.bucket = saved.object_bucket;
    assert.deepEqual(await f.service.cleanup(), { cleaned: 1, failed: 0 });
  } finally { await f.close(); }
});

test("software upload policy is ZIP-only and validates filenames, MIME and size independently of Media", async () => {
  const f = await fixture();
  try {
    const parent = randomUUID();
    for (const name of ["cover.png", "manual.pdf", "README.txt", "installer.exe", "zip", "example.constructor"]) {
      await assert.rejects(f.service.initiate(parent, { filename: name, sizeBytes: 42 }), /not allowed/);
    }
    await assert.rejects(f.service.initiate(parent, { filename: "../test.zip", sizeBytes: 42 }), /plain filename/);
    await assert.rejects(f.service.initiate(parent, { filename: "test.zip", sizeBytes: 42, mimeType: "image/jpeg" }), /MIME/);
    await assert.rejects(f.service.initiate(parent, { filename: "test.zip", sizeBytes: 0 }), /File size/);
    assert.equal((await f.service.initiate(parent, { filename: "Studio.ZIP", sizeBytes: 42, mimeType: "application/x-zip-compressed", expectedSha256: "a".repeat(64) })).mode, "single");
  } finally { await f.close(); }
});

test("a well-formed ZIP of the right size cannot verify if its contents differ from the selected original", async () => {
  const f = await fixture();
  try {
    const path = join(f.dir, "digest.zip");
    await makeZip(path, 78);
    const sizeBytes = (await stat(path)).size;
    const release = randomUUID();
    await assert.rejects(f.service.initiate(release, { filename: "digest.zip", sizeBytes }), /full SHA-256/);
    const plan = await f.service.initiate(release, { filename: "digest.zip", sizeBytes, expectedSha256: "f".repeat(64) });
    assert.ok("upload" in plan && plan.upload);
    await f.transfer(plan.upload.url, path, 0, sizeBytes);
    await f.service.complete(plan.fileId);
    await (await f.service.verify(plan.fileId)).run!();
    assert.equal(f.files.get(plan.fileId)?.upload_state, "verification_failed");
    assert.equal(f.files.get(plan.fileId)?.sha256, null);
    assert.match(f.files.get(plan.fileId)?.error_message || "", /SHA-256 differs/);
    await assert.rejects(f.service.download(plan.fileId), /Verify/);
    const retry = await f.service.verify(plan.fileId);
    assert.ok(retry.run);
    await retry.run();
    assert.equal(f.objects.size, 1);
  } finally { await f.close(); }
});
