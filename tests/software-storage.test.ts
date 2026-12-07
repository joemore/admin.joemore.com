import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

test("private software adapter requires scoped configuration, signs immutable writes and private attachments, and pins streamed reads to the stored ETag", () => {
  // Import the actual server-only adapter under its normal export condition.
  const run = `
    import assert from "node:assert/strict";
    import { getSoftwareStorageConfig, softwareStorage } from "./src/lib/software/storage.ts";
    const bucket = "joemore-com-software-downloads";
    const env = {R2_ACCOUNT_ID:"a".repeat(32),R2_SOFTWARE_BUCKET:bucket,R2_SOFTWARE_ACCESS_KEY_ID:"software-only",R2_SOFTWARE_SECRET_ACCESS_KEY:"fake-secret"};
    const missing = getSoftwareStorageConfig({ R2_ACCESS_KEY_ID:"legacy-key", R2_SECRET_ACCESS_KEY:"legacy-secret" }).missing;
    assert.ok(missing.includes("R2_SOFTWARE_ACCESS_KEY_ID"));
    assert.ok(missing.includes("R2_SOFTWARE_SECRET_ACCESS_KEY"));
    for (const invalid of [{R2_SOFTWARE_BUCKET:"joemore-com-cdn"}, {R2_SOFTWARE_BUCKET:"joemore-com-photography-originals"}, {R2_BUCKET_NAME:bucket}, {R2_PHOTOGRAPHY_ORIGINALS_BUCKET:bucket}]) {
      assert.equal(getSoftwareStorageConfig({...env,...invalid}).configured, false);
    }
    assert.equal(getSoftwareStorageConfig({...env, R2_SOFTWARE_BUCKET:"rehearsal-software"}).configured,true);
    assert.equal(getSoftwareStorageConfig({...env, R2_SOFTWARE_BUCKET:"software..downloads"}).configured,false);
    const config = getSoftwareStorageConfig(env);
    const s3 = softwareStorage(config);
    assert.equal("list" in s3, false);
    const key = "releases/09bf2972-8ebf-4ebc-86ad-e39f5173cb08/851c1ebd-d134-43bd-b64c-0382afe374d6.zip";
    const file = { key, assetId:"851c1ebd-d134-43bd-b64c-0382afe374d6", mimeType:"application/zip", disposition:"attachment", size:24 };
    const ticket = await s3.signPut(file);
    const put = new URL(ticket.url);
    const get = new URL(await s3.downloadUrl(key, "Bênção.zip"));
    assert.equal(put.hostname, bucket + "." + env.R2_ACCOUNT_ID + ".r2.cloudflarestorage.com");
    assert.equal(get.hostname, put.hostname);
    assert.equal(get.pathname, "/" + key);
    assert.equal(put.searchParams.get("X-Amz-Expires"), "600");
    assert.equal(get.searchParams.get("X-Amz-Expires"), "300");
    assert.equal(get.searchParams.get("response-cache-control"),"private, no-store");
    assert.match(get.searchParams.get("response-content-disposition"), /^attachment; .*filename\*/);
    assert.match(get.searchParams.get("response-content-disposition"), /B%C3%AAn%C3%A7%C3%A3o.zip/);
    assert.ok(put.searchParams.has("X-Amz-Signature"));
    assert.equal(ticket.headers["Cache-Control"],"private, no-store");
    assert.equal(ticket.headers["If-None-Match"],"*");
    assert.equal(ticket.headers["x-amz-meta-asset-id"],file.assetId);
    assert.match(put.searchParams.get("X-Amz-SignedHeaders"),/content-length/);
    let mismatched = false;
    const read = softwareStorage(config, {send: async cmd => {
      assert.equal(cmd.input.Bucket,bucket);
      assert.equal(cmd.input.Key,key);
      assert.equal(cmd.input.IfMatch,'"immutable"');
      return {ContentLength:24,ETag:'"immutable"',ContentType:"application/zip",Metadata:{"asset-id":mismatched ? "another-file":file.assetId},
        Body:{transformToWebStream:()=>new ReadableStream({start(c){ c.enqueue(new Uint8Array(24)); c.close(); }})}};
    }});
    let length = 0;
    for await (const chunk of read.stream(key,file.assetId,24,'"immutable"', 'application/zip')) length += chunk.length;
    assert.equal(length,24);
    mismatched = true;
    await assert.rejects(async()=>{for await (const _ of read.stream(key,file.assetId,24,'"immutable"', 'application/zip')) throw new Error("unexpected body");},/object changed/);
  `;
  assert.doesNotThrow(() => execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--input-type=module", "-e", run], { encoding: "utf8" }));
});
