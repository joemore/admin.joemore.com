import type { SoftwareUploadState } from "./file-types";

export type ProductType =
  | "website_3d"
  | "blender_project"
  | "nextjs_template"
  | "desktop_app"
  | "other";
export type ProductRow = {
  id: string;
  title: string;
  slug: string;
  product_type: ProductType;
  summary: string | null;
  cover_url: string | null;
  studio_scene_id: string | null;
  studio_url: string | null;
  demo_url: string | null;
  price_tier_id: string | null;
  price_minor: number | null;
  currency: string | null;
  internal_notes: string | null;
  archived: boolean;
  included_in_shop: boolean;
  shop_compatibility: string | null;
  current_stable_release_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type ProductListItem = ProductRow & {
  current_stable_version: string | null;
  has_draft: boolean;
};
export type ReleaseRow = {
  id: string;
  product_id: string;
  version: string;
  channel: "prerelease" | "stable";
  state: "draft" | "published" | "withdrawn";
  release_notes: string | null;
  compatibility: string | null;
  source_ref: string | null;
  created_by: string | null;
  published_at: string | null;
  withdrawn_at: string | null;
  created_at: string;
  updated_at: string;
};
export type SoftwareFileView = {
  id: string;
  release_id: string;
  display_filename: string;
  format: string;
  variant: string | null;
  platform: string | null;
  architecture: string | null;
  is_primary: boolean;
  size_bytes: number;
  upload_state: SoftwareUploadState;
  sha256: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};
export type ProductDetail = {
  product: ProductRow;
  releases: ReleaseRow[];
  files: SoftwareFileView[];
  storage_setup: string[];
};
