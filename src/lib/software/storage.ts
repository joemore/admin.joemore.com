import "server-only";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createR2Client, createR2Transfer, type R2Operations } from "../media/r2";
import { MediaError } from "../media/types";
import { contentDisposition } from "../media/validation";

export const PRIVATE_CACHE = "private, no-store";
const MiB = 1024 ** 2;

type Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  signedUrlSeconds: number;
};
type Configuration = { configured: true; missing: []; config: Config } | { configured: false; missing: string[] };
export function getSoftwareStorageConfig(env: Record<string, string | undefined> = process.env): Configuration {
  const missing = ["R2_ACCOUNT_ID", "R2_SOFTWARE_BUCKET", "R2_SOFTWARE_ACCESS_KEY_ID", "R2_SOFTWARE_SECRET_ACCESS_KEY"].filter((name) => !env[name]?.trim());
  const accountId = env.R2_ACCOUNT_ID?.trim() || "";
  const bucket = env.R2_SOFTWARE_BUCKET?.trim() || "";
  if (accountId && !/^[a-f0-9]{32}$/i.test(accountId)) missing.push("R2_ACCOUNT_ID must be the 32-character Cloudflare account ID");
  const forbidden = ["joemore-com-cdn", "joemore-com-photography-originals", env.R2_BUCKET_NAME?.trim(), env.R2_PHOTOGRAPHY_ORIGINALS_BUCKET?.trim()];
  if (bucket && (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || forbidden.includes(bucket))) {
    missing.push("Set R2_SOFTWARE_BUCKET to a valid private bucket dedicated to software, distinct from Media and Photography");
  }
  if (missing.length) return { configured: false, missing };
  return { configured: true, missing: [], config: { accountId, bucket, accessKeyId: env.R2_SOFTWARE_ACCESS_KEY_ID!.trim(), secretAccessKey: env.R2_SOFTWARE_SECRET_ACCESS_KEY!.trim(), signedUrlSeconds: 600 } };
}

type Transfer = Pick<R2Operations, "head" | "signPut" | "initiateMultipart" | "signPart" | "listParts" | "completeMultipart" | "abortMultipart" | "remove" | "downloadUrl">;
export type SoftwareStorage = Transfer & {
  accountId: string;
  bucket: string;
  maxFileSize: number;
  multipartThreshold: number;
  partSize: number;
  signedUrlSeconds: number;
  stream(key: string, fileId: string, size: number, etag: string, mime: string): AsyncIterable<Uint8Array>;
};

export function softwareStorage(config = getSoftwareStorageConfig(), injectedClient?: S3Client): SoftwareStorage {
  if (!config.configured) throw new MediaError(`Configure private software storage: ${config.missing.join(", ")}. See docs/software-downloads-setup.md.`, 503, "software_configuration");
  const client = injectedClient ?? createR2Client(config.config);
  const bucket = config.config.bucket;
  const transfer = createR2Transfer(config.config, client, PRIVATE_CACHE);
  return {
    ...transfer, accountId: config.config.accountId.toLowerCase(), bucket, maxFileSize: 2 * 1024 ** 3, multipartThreshold: 64 * MiB, partSize: 16 * MiB, signedUrlSeconds: config.config.signedUrlSeconds,
    async *stream(key, fileId, size, etag, mime) {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key, IfMatch: etag }));
      if (!result.Body) throw new MediaError("R2 returned no file content. Retry verification.", 502);
      const reader = result.Body.transformToWebStream().getReader();
      try {
        if (result.ContentLength !== size || result.ETag !== etag || result.Metadata?.["asset-id"] !== fileId || result.ContentType !== mime) {
          throw new MediaError("The private R2 object changed. Verify its file identity and size.", 409);
        }
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          yield value;
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },
    async downloadUrl(key, filename) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: contentDisposition(filename, "document"), ResponseCacheControl: PRIVATE_CACHE }), { expiresIn: 300 });
    },
  };
}
