import test from "node:test";
import assert from "node:assert/strict";
import {
  assertMediaAccess,
  assertMediaOrigin,
} from "../src/lib/media/http-policy";
import {
  expectedCurrent,
  productDetailsInput,
  productInput,
  releaseInput,
  revision,
  softwareDatabaseError,
  uuid,
} from "../src/lib/software/validation";

test("software authorization distinguishes signed-out, ordinary and MFA sessions", () => {
  for (const [status, http] of [
    ["signed-out", 401],
    ["denied", 403],
    ["mfa", 403],
    ["configuration", 503],
  ] as const) {
    assert.throws(
      () =>
        assertMediaAccess(
          status === "mfa" ? { status, factors: [] } : { status },
          "Software Downloads",
        ),
      { status: http },
    );
  }
  const request = (origin: string) =>
    new Request("https://admin-jg.joemore.com/api/software/products", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
    });
  assert.doesNotThrow(() =>
    assertMediaOrigin(request("https://admin-jg.joemore.com")),
  );
  assert.throws(() => assertMediaOrigin(request("https://www.joemore.com")), {
    status: 403,
  });
});
test("catalogue metadata excludes ownership, stable pointers, status and private identities", () => {
  assert.deepEqual(
    productInput({
      title: "Example",
      created_by: "other",
      current_stable_release_id: "bogus",
      object_key: "x",
    }),
    { title: "Example" },
  );
  assert.deepEqual(
    releaseInput({ state: "published", sha256: "bogus", channel: "stable" }),
    { channel: "stable" },
  );
  assert.throws(() => productInput({ cover_url: "javascript:void(0)" }));
  assert.throws(() => productInput({ price_minor: 1.5 }));
  assert.throws(() => productInput({ price_minor: -1 }));
  assert.deepEqual(productInput({ price_minor: 0, currency: "GBP" }), {
    price_minor: 0,
    currency: "GBP",
  });
});
test("shop fields can be saved deliberately from Details", () => {
  const edit = { included_in_shop: true, shop_compatibility: "WebGL 2" };
  assert.deepEqual(productInput(edit), {});
  assert.deepEqual(productDetailsInput(edit), edit);
  assert.deepEqual(productDetailsInput({ included_in_shop: false }), { included_in_shop: false });
  assert.throws(() => productDetailsInput({ included_in_shop: "false" }));
  assert.throws(() => productDetailsInput({ shop_compatibility: "x".repeat(1001) }));
  assert.throws(() => softwareDatabaseError({ code: "23514", message: "software_shop_slug_available" }), /cart and checkout/);
});
test("concurrent edits require an explicit expected revision or current pointer", () => {
  assert.equal(expectedCurrent({ expected_current_id: null }), null);
  assert.throws(() => expectedCurrent({}));
  assert.throws(() => uuid("../file"));
  assert.throws(() => revision({}), { status: 409 });
});
test("database errors identify missing installation without exposing backend details", () => {
  assert.throws(
    () =>
      softwareDatabaseError({ code: "PGRST205", message: "private-internal" }),
    /005_software_downloads\.sql/,
  );
  assert.throws(() => softwareDatabaseError({ code: "40001" }), {
    status: 409,
  });
  assert.throws(() => softwareDatabaseError({ code: "23505" }), {
    status: 409,
  });
});
