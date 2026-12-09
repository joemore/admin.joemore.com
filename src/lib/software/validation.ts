import { MediaError } from "../media/types";

const productFields = [
  "title",
  "slug",
  "product_type",
  "summary",
  "cover_url",
  "studio_scene_id",
  "studio_url",
  "demo_url",
  "price_tier_id",
  "internal_notes",
  "archived",
] as const;
const releaseFields = [
  "version",
  "channel",
  "release_notes",
  "compatibility",
  "source_ref",
] as const;

export function uuid(value: unknown, label = "ID") {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    throw new MediaError(`Invalid ${label}.`);
  return value;
}
export function revision(body: Record<string, unknown>) {
  const value = body.expected_updated_at;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new MediaError("Reload the record before saving your changes.", 409);
  return value;
}
export function expectedCurrent(body: Record<string, unknown>) {
  return body.expected_current_id === null
    ? null
    : uuid(body.expected_current_id, "current stable release");
}
function pick(body: Record<string, unknown>, fields: readonly string[]) {
  return Object.fromEntries(
    fields
      .filter((key) => Object.hasOwn(body, key))
      .map((key) => [key, body[key]]),
  );
}
export function productInput(body: Record<string, unknown>) {
  const values = pick(body, productFields);
  values.price_tier_id = uuid(values.price_tier_id, "price tier");
  for (const field of productFields) {
    if (
      field !== "archived" &&
      values[field] != null &&
      typeof values[field] !== "string"
    )
      throw new MediaError(
        "Enter text for catalogue descriptions and identifiers.",
      );
  }
  if (
    values.slug !== undefined &&
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(values.slug ?? ""))
  ) {
    throw new MediaError(
      "Use lowercase letters, numbers and single hyphens in the product slug.",
    );
  }
  for (const key of ["cover_url", "studio_url", "demo_url"]) {
    if (values[key] == null || values[key] === "") continue;
    try {
      if (typeof values[key] !== "string") throw new Error();
      const url = new URL(values[key]);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error();
    } catch {
      throw new MediaError(
        "Use an HTTPS URL for artwork, Studio and demo links.",
      );
    }
  }
  if (values.archived !== undefined && typeof values.archived !== "boolean")
    throw new MediaError("Invalid archive setting.");
  return values;
}
export function productDetailsInput(body: Record<string, unknown>) {
  const values = productInput(body);
  if (Object.hasOwn(body, "included_in_shop")) {
    if (typeof body.included_in_shop !== "boolean")
      throw new MediaError("Choose whether to include this product in the software shop.");
    values.included_in_shop = body.included_in_shop;
  }
  if (Object.hasOwn(body, "shop_compatibility")) {
    const text = body.shop_compatibility;
    if (text !== null && (typeof text !== "string" || text.length > 1000))
      throw new MediaError("Use up to 1,000 characters for customer-facing compatibility.");
    values.shop_compatibility = text;
  }
  return values;
}
export function releaseInput(body: Record<string, unknown>) {
  const values = pick(body, releaseFields);
  if (
    Object.values(values).some(
      (value) => value !== null && typeof value !== "string",
    )
  )
    throw new MediaError("Enter release metadata as text.");
  if (
    typeof values.version === "string" &&
    values.channel === "stable" &&
    values.version.split("+")[0].includes("-")
  ) {
    throw new MediaError(
      "Choose Pre-release for a version with a pre-release suffix.",
    );
  }
  return values;
}

export function softwareDatabaseError(error: {
  code?: string;
  message?: string;
}): never {
  const code = error.code || "";
  if (code === "PGRST202" && error.message?.includes("software_save_tier_product"))
    throw new MediaError("Install supabase/schemas/015_software_product_price_tiers.sql and reload the Supabase Data API schema cache.", 503, "schema_required");
  if (code === "22023" && error.message === "Select an active software price tier")
    throw new MediaError("This price tier is unavailable. Reload and choose an active tier.", 409, "conflict");
  if (code === "PGRST202" && error.message?.includes("software_edit_shop_product"))
    throw new MediaError("Install supabase/schemas/006_software_shop.sql and reload the Supabase Data API schema cache.", 503, "schema_required");
  if (
    [
      "42P01",
      "42703",
      "42883",
      "PGRST200",
      "PGRST202",
      "PGRST204",
      "PGRST205",
    ].includes(code)
  )
    throw new MediaError(
      "Install supabase/schemas/005_software_downloads.sql and reload the Supabase Data API schema cache.",
      503,
      "schema_required",
    );
  const message = error.message || "";
  if (code === "23514" && message.includes("software_shop_slug_available"))
    throw new MediaError("Choose a different product slug. The software shop uses cart and checkout for order review.");
  if (code === "23514" && message.includes('"software_releases_version_check"'))
    throw new MediaError(
      "Enter a SemVer version such as 0.0.1, 1.0.0-beta.1 or 1.0.0.",
    );
  const transitionMessages = [
    "Publishing requires verified files and exactly one primary download",
    "Choose a published stable release belonging to this product",
    "Choose a published release",
    "Only drafts can be edited",
    "Only drafts can be published",
    "Restore this product before adding a release",
    "Restore this product before publishing",
    "Restore this product before selecting a release",
    "Restore this product before adding files",
    "File membership is immutable after publication",
    "Published release content and version are immutable",
  ];
  if (code === "23514" && transitionMessages.includes(message))
    throw new MediaError(message + ".", 409);
  if (
    code === "23505" &&
    message.includes("software_releases_product_id_version_key")
  )
    throw new MediaError(
      "This product already has a release with that version. Open the existing release or choose another version.",
      409,
      "duplicate",
    );
  if (code === "23505")
    throw new MediaError(
      "This product slug, Studio scene, release version or primary file already exists.",
      409,
      "duplicate",
    );
  if (code === "40001" || code === "55P03")
    throw new MediaError(
      "The record changed or is busy. Reload it before trying again.",
      409,
      "conflict",
    );
  if (code === "P0002" || code === "PGRST116")
    throw new MediaError(
      "The selected catalogue record could not be found.",
      404,
    );
  if (code === "42501")
    throw new MediaError(
      "Check SUPABASE_SECRET_KEY and the software schema grants.",
      503,
    );
  if (code === "22023" || code === "55000") {
    throw new MediaError(
      "The release or file does not allow this action. Check its channel, state, verified files and primary download.",
      409,
    );
  }
  if (code.startsWith("22") || ["23502", "23503", "23514"].includes(code))
    throw new MediaError(
      "Check the product fields, SemVer version, channel, price and selected file.",
      400,
    );
  throw new MediaError(
    "Software catalogue data is unavailable. Check the Supabase connection and server settings.",
    503,
  );
}
