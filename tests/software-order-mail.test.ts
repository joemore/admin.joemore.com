import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("test-order delivery, retry and provider outcomes", () => {
  // Load the server-only module under the same export condition used by Next.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--test", "--test-reporter=tap", "tests/fixtures/order-mail.mjs"], { encoding: "utf8", env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# pass 4\b/);
});
