import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types";
import { MediaError } from "../media/types";
import { softwareDatabaseError } from "./validation";
import type { ProductRow, ReleaseRow, SoftwareFileView } from "./types";

type Client = SupabaseClient<Database>;
const publicFileFields =
  "id,release_id,display_filename,format,variant,platform,architecture,is_primary,size_bytes,upload_state,sha256,error_message,created_at,updated_at" as const;
const pageSize = 250;

// The Data API caps results. Use stable ordering and page through the catalogue so
// a growing library never silently hides older releases or products.
async function collect<T>(
  read: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
) {
  const rows: T[] = [];
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await read(start, start + pageSize - 1);
    if (error) softwareDatabaseError(error);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}
export async function listProducts(db: Client) {
  const rows = await collect((start, end) =>
    db
      .from("software_products")
      .select(
        "*,stable:software_releases!software_products_current_stable_fkey(version),drafts:software_releases!software_releases_product_id_fkey(id)",
      )
      .eq("drafts.state", "draft")
      .limit(1, { referencedTable: "drafts" })
      .order("title")
      .order("id")
      .range(start, end),
  );
  return rows.map(({ stable, drafts, ...product }) => ({
    ...product,
    current_stable_version: stable?.version ?? null,
    has_draft: drafts.length > 0,
  }));
}

export async function productDetail(db: Client, id: string) {
  const { data: product, error } = await db
    .from("software_products")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) softwareDatabaseError(error);
  if (!product) throw new MediaError("Product not found.", 404);
  const releases = await collect((start, end) =>
    db
      .from("software_releases")
      .select("*")
      .eq("product_id", id)
      .order("created_at", { ascending: false })
      .order("id")
      .range(start, end),
  );
  const files = await collect((start, end) =>
    db
      .from("software_release_files")
      .select(`${publicFileFields},release:software_releases!inner(product_id)`)
      .eq("release.product_id", id)
      .not("upload_state", "in", "(cancelled,cleanup)")
      .order("is_primary", { ascending: false })
      .order("created_at")
      .order("id")
      .range(start, end),
  );
  return {
    product,
    releases,
    files: files.map(({ release, ...file }) => {
      void release;
      return file;
    }),
  };
}
export async function getFileView(
  db: Client,
  id: string,
): Promise<SoftwareFileView> {
  const { data, error } = await db
    .from("software_release_files")
    .select(publicFileFields)
    .eq("id", id)
    .maybeSingle();
  if (error) softwareDatabaseError(error);
  if (!data) throw new MediaError("Release file not found.", 404);
  return data;
}
export async function findRelease(db: Client, id: string) {
  const { data, error } = await db
    .from("software_releases")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) softwareDatabaseError(error);
  if (!data) throw new MediaError("Release not found.", 404);
  return data;
}
export async function mutateCatalogue(
  db: Client,
  action: "create_product" | "edit_product",
  params: Record<string, unknown>,
): Promise<ProductRow>;
export async function mutateCatalogue(
  db: Client,
  action:
    "create_release" | "edit_release" | "publish" | "make_current" | "withdraw",
  params: Record<string, unknown>,
): Promise<ReleaseRow>;
export async function mutateCatalogue(
  db: Client,
  action: string,
  params: Record<string, unknown>,
) {
  const { data, error } = action === "create_product" || action === "edit_product"
    ? await db.rpc("software_save_tier_product", { p_action: action, p_data: params })
    : await db.rpc("software_action", { p_action: action, p_data: params });
  if (error) softwareDatabaseError(error);
  if (!data)
    throw new MediaError("The record changed. Reload the catalogue.", 409);
  return data;
}
