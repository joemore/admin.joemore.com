import { mediaRequest, MediaRequestError, uploadBytes, type SignedUpload } from "@/components/media/client";
import { Sha256Js } from "@smithy/core/checksum";
import type { SoftwareFileView } from "@/lib/software/types";

export type Ticket = { file: Pick<SoftwareFileView, "id">; mode: "single" | "multipart"; partSize: number; upload?: SignedUpload };
export type Transfer = { ticket: Ticket; nextPart: number; bytesSent: boolean };

export async function sourceChecksum(file: Blob, signal: AbortSignal, onProgress: (hashed: number) => void) {
  const digest = new Sha256Js();
  const blockSize = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += blockSize) {
    signal.throwIfAborted();
    const end = Math.min(file.size, offset + blockSize);
    const bytes = await file.slice(offset, end).arrayBuffer();
    signal.throwIfAborted();
    digest.update(new Uint8Array(bytes));
    onProgress(end);
  }
  signal.throwIfAborted();
  return Array.from(await digest.digest(), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function transferZip(
  session: Transfer, file: File, signal: AbortSignal, onProgress: (loaded: number) => void,
) {
  if (session.bytesSent) return;
  const { ticket } = session;
  const multipart = ticket.mode === "multipart";
  const partSize = multipart ? ticket.partSize : file.size;
  if (partSize <= 0) throw new Error("No upload part size was supplied. Restart this upload.");
  const count = Math.ceil(file.size / partSize);
  while (session.nextPart <= count) {
    const partNumber = session.nextPart;
    const offset = (partNumber - 1) * partSize;
    const bytes = multipart ? file.slice(offset, offset + partSize) : file;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const permission = multipart
          ? (await mediaRequest<{ upload: SignedUpload }>(`/api/software/files/${ticket.file.id}/parts`, {
            method: "POST", body: JSON.stringify({ partNumber }), signal,
          })).upload
          : ticket.upload;
        if (!permission) throw new Error("Upload permission is missing. Restart this upload.");
        await uploadBytes(permission, bytes, loaded => onProgress(offset + loaded), signal);
        break;
      } catch (reason) {
        if (!multipart && reason instanceof MediaRequestError && reason.status === 412) break;
        const permanent = reason instanceof MediaRequestError && reason.status >= 400 && reason.status < 500 && reason.status !== 429;
        if (signal.aborted || permanent || attempt >= 2) throw reason;
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
    session.nextPart++;
  }
  session.bytesSent = true;
}
