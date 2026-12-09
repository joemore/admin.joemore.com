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
const assignment = { price_tier_id: "a642830e-0125-4d36-ad1e-4b770042d9cb" };

test("catalogue metadata excludes ownership, stable pointers, status and private identities", () => {
  assert.deepEqual(
    productInput({
      title: "Example",
      ...assignment,
      price_minor: 123,
      currency: "USD",
      created_by: "other",
      current_stable_release_id: "bogus",
      object_key: "x",
    }),
    { title: "Example", ...assignment },
  );
  assert.deepEqual(
    releaseInput({ state: "published", sha256: "bogus", channel: "stable" }),
    { channel: "stable" },
  );
  assert.throws(() => productInput({ ...assignment, cover_url: "javascript:void(0)" }));
  assert.throws(() => productInput({ price_minor: 1999, currency: "GBP" }), /price tier/);
  assert.throws(() => productInput({ price_tier_id: "Tier 8" }), /price tier/);
  assert.throws(() => softwareDatabaseError({ code: "22023", message: "Select an active software price tier" }), { status: 409 });
  assert.throws(() => softwareDatabaseError({ code: "PGRST202", message: "Missing software_save_tier_product" }), /015_software_product_price_tiers/);
});
test("shop fields can be saved deliberately from Details", () => {
  const edit = { ...assignment, included_in_shop: true, shop_compatibility: "WebGL 2" };
  assert.deepEqual(productInput(edit), assignment);
  assert.deepEqual(productDetailsInput(edit), edit);
  assert.deepEqual(productDetailsInput({ ...assignment, included_in_shop: false }), { ...assignment, included_in_shop: false });
  assert.throws(() => productDetailsInput({ ...assignment, included_in_shop: "false" }));
  assert.throws(() => productDetailsInput({ ...assignment, shop_compatibility: "x".repeat(1001) }));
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
