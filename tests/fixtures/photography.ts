import { createPhotographyService, photographyFiles, type PhotographyStorageStore } from "../../src/lib/photography/service";
import type { PhotographyItem, PhotographyImportRequest } from "../../src/lib/photography/types";
import type { MediaConfig } from "../../src/lib/media/config";
import type { ObjectUpload, R2Head, R2Part } from "../../src/lib/media/r2";
import type { PhotographyR2 } from "../../src/lib/photography/storage";


export const config: MediaConfig = { accountId: "a".repeat(32), accessKeyId: "test", secretAccessKey: "test", bucket: "public", publicBaseUrl: "https://cdn.example", prefix: "u/", maxFileSize: 10000, multipartThreshold: 100, partSize: 50, signedUrlSeconds: 600, sessionSeconds: 86400 };
class Store implements PhotographyStorageStore {
  rows = new Map<string, PhotographyItem>();
  async get(id: string) { const row = this.rows.get(id); return row ? structuredClone(row) : null; }
  async insert(row: PhotographyItem) { this.rows.set(row.id, structuredClone(row)); }
  async update(id: string, patch: Partial<PhotographyItem>, statuses?: PhotographyItem["storage_status"][], at?: string) {
    const row = this.rows.get(id); if (!row || (statuses && !statuses.includes(row.storage_status)) || (at && at !== row.updated_at)) return null;
    const next = { ...row, ...patch }; this.rows.set(id, structuredClone(next)); return structuredClone(next);
  }
  version = 0;
  async getForDeletion(id: string) { return this.get(id); }
  async trash() { return structuredClone([...this.rows.values()].filter((row) => row.trashed_at)); }
  async updateDeletion(row: PhotographyItem, patch: Partial<PhotographyItem>) {
    const updated_at = new Date(Date.parse(row.updated_at) + 1).toISOString().replace("Z", (++this.version % 1000).toString().padStart(3, "0") + "Z");
    return this.update(row.id, { ...patch, updated_at }, ["ready"], row.updated_at);
  }
  async removeTrashed(row: PhotographyItem) {
    return this.rows.get(row.id)?.updated_at === row.updated_at && this.rows.delete(row.id);
  }
  async stale(before: string, limit: number) { return [...this.rows.values()].filter((row) => row.upload_expires_at < before && row.updated_at < before).slice(0, limit); }
}
class R2 implements PhotographyR2 {
  objects = new Map<string, R2Head>(); removed: string[] = []; copied: string[] = []; aborted: string[] = []; parts: R2Part[] = []; failCopy = false; failRemove = false; invalidSignature = false;
  async head(key: string) { return this.objects.get(key) || null; }
  async reserve(file: ObjectUpload) { this.objects.set(file.key, { size: 0, mimeType: file.mimeType, metadata: { "asset-id": file.assetId, reservation: "1" }, etag: null, lastModified: null }); }
  async signPut(file: ObjectUpload) { return { url: `https://r2.example/${file.key}`, headers: { "Cache-Control": "private, no-store" } }; }
  async initiateMultipart() { return "multipart-session"; }
  async signPart(_key: string, _id: string, partNumber: number, size: number) { return { url: `https://r2.example/${partNumber}/${size}`, headers: {} }; }
  async listParts() { return this.parts; }
  async completeMultipart(key: string) { const old = this.objects.get(key)!; this.objects.set(key, { ...old, size: this.parts.reduce((n, p) => n + p.size, 0), metadata: { "asset-id": old.metadata["asset-id"] } }); }
  async abortMultipart(_key: string, id: string) { this.aborted.push(id); }
  async remove(key: string) { if (this.failRemove) throw new Error("R2 unavailable"); this.removed.push(key); this.objects.delete(key); }
  async readSignature(key: string) { if (this.invalidSignature) return new Uint8Array(); return this.objects.get(key)?.mimeType === "image/png" ? new Uint8Array([137,80,78,71,13,10,26,10]) : new TextEncoder().encode("RIFF0000WEBP"); }
  async list(prefix = "") { return { objects: [], prefixes: [], nextCursor: null, prefix }; }
  async downloadUrl() { return "https://r2.example/signed-original"; }
  async previewUrl() { return "https://r2.example/signed-preview"; }
  async publishFrom(_bucket: string, _source: string, key: string, id: string, mime: string, size: number, signal: AbortSignal) { signal.throwIfAborted(); if (this.failCopy) throw new Error("copy unavailable"); this.copied.push(key); this.objects.set(key, { size, mimeType: mime, metadata: { "asset-id": id }, etag: "test", lastModified: null }); }
}
export const request: PhotographyImportRequest = { original: { filename: "photo.png", mimeType: "image/png", sizeBytes: 24 }, preview: { filename: "preview.webp", mimeType: "image/webp", sizeBytes: 20 }, thumbnail: { filename: "thumbnail.webp", mimeType: "image/webp", sizeBytes: 20 }, fingerprint: "a".repeat(64), originalHasGps: true, metadata: { title: "My photograph" } };
export function fixture(userId = "admin") {
  const store = new Store(), privateR2 = new R2(), publicR2 = new R2(); let date = new Date("2026-10-30T12:00:00Z");
  const service = createPhotographyService({ store, privateR2, publicR2, config, privateBucket: "private", userId, now: () => date });
  const upload = (row: PhotographyItem) => { for (const file of photographyFiles(row)) privateR2.objects.set(file.key, { size: file.size, mimeType: file.mimeType, metadata: { "asset-id": row.id }, etag: "test", lastModified: null }); };
  return { service, store, privateR2, publicR2, config, privateBucket: "private", now: () => date, upload, advance: (ms: number) => { date = new Date(date.getTime() + ms); } };
}
export async function ready(f: ReturnType<typeof fixture>) { const ticket = await f.service.initiate(request); f.upload((await f.store.get(ticket.id))!); return f.service.complete(ticket.id); }
