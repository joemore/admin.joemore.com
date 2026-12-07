import { randomUUID } from "node:crypto";
import type { R2Head } from "../media/r2";
import { MediaError } from "../media/types";
import { boundedText, contentDisposition } from "../media/validation";
import type { SoftwareFileRow } from "./file-types";
import type { SoftwareStorage } from "./storage";
import { softwareFormat, validateSoftwarePackage } from "./formats";

type NewFile = Pick<SoftwareFileRow, "id" | "release_id" | "display_filename" | "format" | "variant" | "platform" | "architecture" | "size_bytes" | "expected_sha256" | "object_account_id" | "object_bucket" | "object_key" | "upload_mode" | "part_size" | "upload_expires_at" | "safe_after"> & { is_primary?: boolean };
type Patch = Partial<Pick<SoftwareFileRow, "upload_state" | "upload_id" | "lease_token" | "lease_expires_at" | "etag" | "sha256" | "error_message" | "safe_after">>;
export interface SoftwareFileStore {
  get(id: string): Promise<SoftwareFileRow | null>;
  create(input: NewFile): Promise<SoftwareFileRow>;
  update(row: SoftwareFileRow, patch: Patch): Promise<SoftwareFileRow>;
  remove(row: SoftwareFileRow): Promise<void>;
  stale(before: string, accountId: string, bucket: string): Promise<SoftwareFileRow[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION = 24 * 60 * 60 * 1000;
const LEASE = 5 * 60 * 1000;
const releaseLease = { lease_token: null, lease_expires_at: null };
const fileKey = (releaseId: string, id: string, extension: string) => `releases/${releaseId}/${id}.${extension}`;
const status = (file: SoftwareFileRow) => ({ fileId: file.id, state: file.upload_state });

function assertFileIdentity(row: SoftwareFileRow, storage: SoftwareStorage) {
  if (row.object_account_id !== storage.accountId || row.object_bucket !== storage.bucket) {
    throw new MediaError("This file belongs to a different R2 account or software bucket. Restore its original software storage configuration.", 409);
  }
  if (!UUID.test(row.release_id) || !UUID.test(row.id) || row.object_key !== fileKey(row.release_id, row.id, softwareFormat(row.format).extension)) {
    throw new MediaError("The stored file identity is invalid. Check its catalogue record.", 409);
  }
}
function checkObject(row: SoftwareFileRow, head: R2Head | null): asserts head is R2Head & { etag: string } {
  if (!head) throw new MediaError("The uploaded file is missing. Finish the transfer and retry completion.", 409);
  if (head.metadata["asset-id"] !== row.id || head.metadata.reservation === "1") throw new MediaError("The R2 object ownership does not match this file.", 409);
  if (head.size !== row.size_bytes || head.mimeType !== softwareFormat(row.format).mime || !head.etag || (row.etag && head.etag !== row.etag)) {
    throw new MediaError("The private object's identity, size or format differs from the saved file.", 422);
  }
}
function uploadInput(input: Record<string, unknown>, maxFileSize: number) {
  const file = validateSoftwarePackage(input, maxFileSize);
  if (typeof input.expectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedSha256)) {
    throw new MediaError("Compute the full SHA-256 of the selected file before starting the upload.");
  }
  if (input.isPrimary != null && typeof input.isPrimary !== "boolean") throw new MediaError("Choose a valid primary download.");
  return {
    display_filename: file.filename, size_bytes: file.sizeBytes, expected_sha256: input.expectedSha256, format: file.format.extension,
    variant: boundedText(input.variant, "Variant", 80), platform: boundedText(input.platform, "Platform", 80),
    architecture: boundedText(input.architecture, "Architecture", 80),
    ...(typeof input.isPrimary === "boolean" ? { is_primary: input.isPrimary } : {}),
  };
}

export function createSoftwareUploads({ store, storage, userId, now = Date.now }: { store: SoftwareFileStore; storage: SoftwareStorage; userId: string; now?: () => number }) {
  if (!userId) throw new MediaError("An active administrator session is required.", 403);
  const until = (ms: number) => new Date(now() + ms).toISOString();
  const activeLease = (row: SoftwareFileRow) => Boolean(row.lease_token && row.lease_expires_at && Date.parse(row.lease_expires_at) > now());
  const claim = (row: SoftwareFileRow, state: SoftwareFileRow["upload_state"]) => store.update(row, {
    upload_state: state, lease_token: randomUUID(), lease_expires_at: until(LEASE), error_message: null,
  });

  async function get(id: string) {
    if (!UUID.test(id)) throw new MediaError("Invalid release file ID.");
    const row = await store.get(id);
    if (!row) throw new MediaError("The release file was not found.", 404);
    assertFileIdentity(row, storage);
    return row;
  }

  async function verifyInBackground(row: SoftwareFileRow) {
    try {
      const head = await storage.head(row.object_key);
      checkObject(row, head);
      let nextHeartbeat = now() + LEASE / 3;
      const format = softwareFormat(row.format);
      const content = storage.stream(row.object_key, row.id, row.size_bytes, head.etag, format.mime);
      const digest = await format.verify(content, row.size_bytes, async () => {
        if (now() < nextHeartbeat) return;
        await store.update(row, { lease_expires_at: until(LEASE) });
        nextHeartbeat = now() + LEASE / 3;
      });
      if (digest !== row.expected_sha256) {
        throw new MediaError("The stored SHA-256 differs from the selected file. Retry verification or remove this file and upload the original ZIP again.", 422);
      }
      await store.update(row, { upload_state: "verified", etag: head.etag, sha256: digest, error_message: null, ...releaseLease });
    } catch (error) {
      const message = error instanceof MediaError ? error.message : "Verification was interrupted. Retry verification from the stored upload.";
      // A lost lease means the winning operation will persist its own result.
      await store.update(row, { upload_state: "verification_failed", error_message: message, ...releaseLease }).catch(() => {});
    }
  }

  return {
    async initiate(releaseId: string, input: Record<string, unknown>) {
      releaseId = releaseId.toLowerCase();
      if (!UUID.test(releaseId)) throw new MediaError("Invalid release ID.");
      const metadata = uploadInput(input, storage.maxFileSize);
      const id = randomUUID();
      const multipart = metadata.size_bytes > storage.multipartThreshold;
      const format = softwareFormat(metadata.format);
      const key = fileKey(releaseId, id, format.extension);
      const object = { key, assetId: id, size: metadata.size_bytes, mimeType: format.mime, disposition: contentDisposition(metadata.display_filename, "document") };
      // Presign locally before this file can be seen/cancelled. Issue the bearer only after
      // the database admits this file to a draft. Its TTL always starts before cancellation.
      const upload = multipart ? undefined : await storage.signPut(object);
      const row = await store.create({
        ...metadata, id, release_id: releaseId, object_account_id: storage.accountId, object_bucket: storage.bucket, object_key: key, upload_mode: multipart ? "multipart" : "single",
        part_size: multipart ? storage.partSize : null, upload_expires_at: until(SESSION), safe_after: until(SESSION + storage.signedUrlSeconds * 1000),
      });
      assertFileIdentity(row, storage);
      const plan = { fileId: id, mode: row.upload_mode, partSize: storage.partSize, partCount: multipart ? Math.ceil(row.size_bytes / storage.partSize) : 1 };
      if (upload) return { ...plan, upload };
      let uploadId: string | undefined;
      try {
        uploadId = await storage.initiateMultipart(object);
        try { await store.update(row, { upload_id: uploadId }); }
        catch (error) {
          // An ambiguous DB response might already have persisted the session.
          const persisted = await store.get(id).catch(() => null);
          if (persisted?.upload_id !== uploadId || persisted.upload_state !== "pending") {
            await storage.abortMultipart(row.object_key, uploadId).catch(() => {});
            throw error;
          }
        }
        return plan;
      } catch (error) {
        // Retain the provider ID even if abort failed after an uncertain DB write.
        // Incomplete multipart sessions with a lost provider response also expire by bucket lifecycle.
        await store.update(row, { upload_state: "cancelled", ...(uploadId && { upload_id: uploadId }), safe_after: until(storage.signedUrlSeconds * 1000) }).catch(() => {});
        if (error instanceof MediaError) throw error;
        throw new MediaError("Could not start the private upload. Check the software bucket and scoped R2 credentials.", 502);
      }
    },

    async signPart(fileId: string, number: unknown) {
      const row = await get(fileId);
      if (row.upload_state !== "pending" || !row.upload_id || !row.part_size || Date.parse(row.upload_expires_at) <= now()) throw new MediaError("This multipart session is no longer open.", 409);
      const count = Math.ceil(row.size_bytes / row.part_size);
      if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || number > count) throw new MediaError("Invalid multipart part number.");
      return storage.signPart(row.object_key, row.upload_id, number, Math.min(row.part_size, row.size_bytes - (number - 1) * row.part_size));
    },

    async complete(fileId: string) {
      let row = await get(fileId);
      if (["uploaded", "verifying", "verified", "verification_failed"].includes(row.upload_state)) return status(row);
      if (!["pending", "completing"].includes(row.upload_state)) throw new MediaError("This upload was cancelled.", 409);
      if (activeLease(row)) return status(row);
      row = await claim(row, "completing");
      try {
        let head = await storage.head(row.object_key);
        if (!head && row.upload_mode === "multipart") {
          if (!row.upload_id || !row.part_size) throw new MediaError("This multipart session has not started.", 409);
          const parts = await storage.listParts(row.object_key, row.upload_id);
          if (parts.length !== Math.ceil(row.size_bytes / row.part_size) || parts.some((part, i) =>
            part.partNumber !== i + 1 || part.size !== Math.min(row.part_size!, row.size_bytes - i * row.part_size!))) {
            throw new MediaError("Some multipart bytes are missing. Retry the incomplete parts.", 409);
          }
          // This condition is evaluated by R2 atomically with the final object write.
          await storage.completeMultipart(row.object_key, row.upload_id, parts, true);
          head = await storage.head(row.object_key);
        }
        checkObject(row, head);
        return status(await store.update(row, { upload_state: "uploaded", etag: head.etag, ...releaseLease }));
      } catch (error) {
        // R2 completion or the DB commit may have succeeded before losing its response.
        const message = error instanceof MediaError ? error.message : "Completion was interrupted. Retry completion to recover the stored bytes.";
        await store.update(row, { upload_state: "pending", error_message: message, ...releaseLease }).catch(() => {});
        if (error instanceof MediaError) throw error;
        throw new MediaError(message, 502);
      }
    },

    async verify(fileId: string): Promise<{ state: SoftwareFileRow["upload_state"]; run?: () => Promise<void> }> {
      const row = await get(fileId);
      if (row.upload_state === "verified" || (row.upload_state === "verifying" && activeLease(row))) return { state: row.upload_state };
      if (!["uploaded", "verification_failed", "verifying"].includes(row.upload_state)) throw new MediaError("Finish the upload before verifying this file.", 409);
      const claimed = await claim(row, "verifying");
      return { state: claimed.upload_state, run: () => verifyInBackground(claimed) };
    },

    async cancel(fileId: string) {
      const row = await get(fileId);
      if (["cancelled", "cleanup"].includes(row.upload_state)) return status(row);
      if (activeLease(row)) throw new MediaError("The file is busy. Retry cancellation when the operation finishes.", 409);
      const cancelled = await store.update(row, { upload_state: "cancelled", ...releaseLease, safe_after: until(storage.signedUrlSeconds * 1000) });
      if (row.upload_id) await storage.abortMultipart(row.object_key, row.upload_id).catch(() => {});
      return status(cancelled);
    },

    async cleanup() {
      let cleaned = 0, failed = 0;
      for (const candidate of await store.stale(until(0), storage.accountId, storage.bucket)) {
        try {
          assertFileIdentity(candidate, storage);
          if (Date.parse(candidate.safe_after) > now() || activeLease(candidate) || !["pending", "completing", "cancelled", "cleanup"].includes(candidate.upload_state)) continue;
          const row = await claim(candidate, "cleanup");
          try {
            if (row.upload_id) await storage.abortMultipart(row.object_key, row.upload_id);
            const head = await storage.head(row.object_key);
            if (head) {
              if (head.metadata["asset-id"] !== row.id) throw new MediaError("Object ownership mismatch. Cleanup stopped.", 409);
              await storage.remove(row.object_key);
            }
            await store.remove(row);
            cleaned++;
          } catch (error) {
            await store.update(row, { ...releaseLease, error_message: "Cleanup needs a retry. Check the private object and bucket access." }).catch(() => {});
            throw error;
          }
        } catch { failed++; }
      }
      return { cleaned, failed };
    },

    async download(fileId: string) {
      const row = await get(fileId);
      if (row.upload_state !== "verified" || !row.sha256 || !row.etag) throw new MediaError("Verify this file before test-downloading it.", 409);
      checkObject(row, await storage.head(row.object_key));
      return storage.downloadUrl(row.object_key, row.display_filename);
    },
  };
}
