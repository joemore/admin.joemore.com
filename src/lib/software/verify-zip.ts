import { createHash } from "node:crypto";
import { MediaError } from "../media/types";

// The ZIP end record is 22 bytes plus up to 65,535 bytes of archive comment.
// Keep a rolling window so a multi-gigabyte archive uses the same memory as a tiny ZIP.
const END_WINDOW = 22 + 0xffff;

export async function hashSoftwareZip(source: AsyncIterable<Uint8Array>, size: number, heartbeat?: () => Promise<void>) {
  const digest = createHash("sha256");
  const first = Buffer.alloc(4);
  const tail = Buffer.alloc(END_WINDOW);
  let length = 0;
  for await (const chunk of source) {
    const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (length < 4) bytes.copy(first, length, 0, Math.min(bytes.length, 4 - length));
    const keep = Math.min(bytes.length, END_WINDOW);
    const start = (length + bytes.length - keep) % END_WINDOW;
    const atEnd = Math.min(keep, END_WINDOW - start);
    bytes.copy(tail, start, bytes.length - keep, bytes.length - keep + atEnd);
    bytes.copy(tail, 0, bytes.length - keep + atEnd);
    length += bytes.length;
    if (length > size) throw new MediaError("The stored file exceeds its declared byte size.", 422);
    digest.update(bytes);
    if (heartbeat) await heartbeat();
  }
  if (length !== size) throw new MediaError("The stored file size differs from the upload. Retry verification.", 422);
  const signature = first.readUInt32LE();
  if (signature !== 0x04034b50 && signature !== 0x06054b50 && signature !== 0x08074b50) throw new MediaError("The uploaded file does not have a ZIP signature.", 422);
  const end = length > END_WINDOW ? Buffer.concat([tail.subarray(length % END_WINDOW), tail.subarray(0, length % END_WINDOW)]) : tail.subarray(0, length);
  // Search backwards including comments containing embedded EOCD signatures.
  for (let i = end.length - 22; i >= 0; i--) {
    if (end.readUInt32LE(i) === 0x06054b50 && i + 22 + end.readUInt16LE(i + 20) === end.length) {
      return digest.digest("hex");
    }
  }
  throw new MediaError("The ZIP end record is missing or truncated. Choose the complete archive.", 422);
}
