import assert from "node:assert/strict";
import test from "node:test";
import { environmentFavicon } from "../src/lib/favicon";

test("local hosts get L even in a production build", () => {
  for (const host of ["localhost:3001", "dev.localhost", "[::1]:3001", "127.0.0.2", "0.0.0.0"]) {
    assert.equal(environmentFavicon(host, false), "/favicon-local-badge.svg");
    assert.equal(environmentFavicon(host, true), "/favicon-local-badge.svg");
  }
});

test("development hosts and non-local development servers get D", () => {
  for (const host of ["admin.dev.joemore.com", "dev-admin.joemore.com", "admin-development.joemore.com:443"]) {
    assert.equal(environmentFavicon(host, false), "/favicon-dev-badge.svg");
  }
  assert.equal(environmentFavicon("192.168.1.20:3001", true), "/favicon-dev-badge.svg");
});

test("production retains its file-based favicon", () => {
  for (const host of ["admin.joemore.com", "developers.joemore.com", ""]) {
    assert.equal(environmentFavicon(host, false), undefined);
  }
});
