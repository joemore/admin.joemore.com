import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { sourceChecksum, transferZip, type Transfer } from "../src/components/software/upload";

test("source SHA-256 matches Node across bounded reads and can be cancelled between slices", async () => {
  const MiB = 1024 * 1024;
  const bytes = Buffer.alloc(2 * MiB + 37);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const source = new Blob([bytes]);
  Object.defineProperty(source, "arrayBuffer", { value: () => { throw new Error("Unexpected whole-file read"); } });
  const progress: number[] = [];
  assert.equal(await sourceChecksum(source, new AbortController().signal, size => progress.push(size)), createHash("sha256").update(bytes).digest("hex"));
  assert.deepEqual(progress, [MiB, 2 * MiB, bytes.length]);

  const stop = new AbortController();
  const cancelled: number[] = [];
  await assert.rejects(sourceChecksum(source, stop.signal, size => { cancelled.push(size); stop.abort(); }), { name: "AbortError" });
  assert.deepEqual(cancelled, [MiB]);
});

test("browser multipart transfer retries a failed part and resumes at the first unfinished part", async t => {
  const requests: number[] = [];
  const puts: { part: number; size: number }[] = [];
  let failPart = 3;
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    assert.equal(path, "/api/software/files/test/parts");
    const { partNumber } = JSON.parse(String(init.body));
    requests.push(partNumber);
    return Response.json({ upload: { url: "https://r2.invalid/" + partNumber, headers: {} } });
  });

  class Xhr {
    url = ""; status = 200;
    upload: { onprogress?: (event: { loaded: number }) => void } = {};
    onload?: () => void;
    open(method: string, url: string) { assert.equal(method, "PUT"); this.url = url; }
    send(body: Blob) {
      const part = Number(new URL(this.url).pathname.slice(1));
      puts.push({ part, size: body.size });
      if (part === 2 && puts.filter(value => value.part === 2).length === 1) this.status = 503;
      if (part === failPart) this.status = 403;
      this.upload.onprogress?.({ loaded: body.size });
      this.onload?.();
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
  Object.defineProperty(globalThis, "XMLHttpRequest", { value: Xhr, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "XMLHttpRequest", descriptor);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });

  const file = new File(["12345"], "bundle.zip");
  const session: Transfer = { ticket: { file: { id: "test" }, mode: "multipart", partSize: 2 }, nextPart: 1, bytesSent: false };
  const positions: number[] = [];
  const send = () => transferZip(session, file, new AbortController().signal, bytes => positions.push(bytes));
  await assert.rejects(send(), /R2 could not accept/);
  assert.deepEqual(requests, [1, 2, 2, 3]);
  assert.equal(session.nextPart, 3);
  assert.equal(session.bytesSent, false);

  failPart = 0;
  await send();
  await send(); // Retry after a lost completion response must never retransmit a finished upload.
  assert.deepEqual(puts.map(entry => entry.size), [2, 2, 2, 1, 1]);
  assert.deepEqual(requests, [1, 2, 2, 3, 3]);
  assert.equal(positions.at(-1), file.size);
  assert.equal(session.bytesSent, true);
});
