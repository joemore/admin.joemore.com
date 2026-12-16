import type { ProductRow, ReleaseRow } from "../software/types";
import type { OrderActivity, OrderFilter, SoftwareOrder, TestOrderProduct } from "../software/order-types";
import type { SoftwareFileRow } from "../software/file-types";
import type { AmountRow, CurrencyRow, FxRow, PriceHistoryRow, TierRow } from "../software/price-tier-types";
import type { MediaAsset } from "../media/types";
import type { CreationListResult, CreationRecord, PreviewGrant } from "../creations/types";
import type { PhotographyAlbum, PhotographyAlbumItem, PhotographyItem, PhotographyItemTag, PhotographyTag } from "../photography/types";

/** Schema contract; update alongside supabase/schemas changes. */
export type AdminRole = "super_admin" | "admin" | "editor";

export type AdminMembership = {
  user_id: string;
  role: AdminRole;
  is_active: boolean;
  created_at: string;
  created_by: string | null;
};

export type Database = {
  public: {
    Tables: {
      software_price_currencies: { Row: CurrencyRow; Insert: never; Update: never; Relationships: [] };
      software_price_history: { Row: PriceHistoryRow; Insert: never; Update: never; Relationships: [] };
      software_price_tiers: {
        Row: TierRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      software_price_tier_amounts: {
        Row: AmountRow;
        Insert: never;
        Update: never;
        Relationships: [
          { foreignKeyName: "software_price_tier_amounts_tier_id_fkey"; columns: ["tier_id"]; isOneToOne: false; referencedRelation: "software_price_tiers"; referencedColumns: ["id"] },
          { foreignKeyName: "software_price_tier_amounts_currency_reviewed_rate_on_fkey"; columns: ["currency", "reviewed_rate_on"]; isOneToOne: false; referencedRelation: "software_price_fx_rates"; referencedColumns: ["currency", "observed_on"] }
        ];
      };
      software_price_fx_rates: {
        Row: FxRow;
        Insert: Omit<FxRow, "fetched_at">;
        Update: never;
        Relationships: [];
      };
      software_products: { Row: ProductRow; Insert: never; Update: never; Relationships: [
        { foreignKeyName: "software_products_price_tier_id_fkey"; columns: ["price_tier_id"]; isOneToOne: false; referencedRelation: "software_price_tiers"; referencedColumns: ["id"] },
        { foreignKeyName: "software_products_current_stable_fkey"; columns: ["id", "current_stable_release_id"]; isOneToOne: false; referencedRelation: "software_releases"; referencedColumns: ["product_id", "id"] }
      ] };
      software_releases: { Row: ReleaseRow; Insert: never; Update: never; Relationships: [
        { foreignKeyName: "software_releases_product_id_fkey"; columns: ["product_id"]; isOneToOne: false; referencedRelation: "software_products"; referencedColumns: ["id"] }
      ] };
      software_release_files: { Row: SoftwareFileRow; Insert: never; Update: never; Relationships: [
        { foreignKeyName: "software_release_files_release_id_fkey"; columns: ["release_id"]; isOneToOne: false; referencedRelation: "software_releases"; referencedColumns: ["id"] }
      ] };
      photography_items: { Row: PhotographyItem; Insert: PhotographyItem; Update: Partial<PhotographyItem>; Relationships: [] };
      photography_tags: { Row: PhotographyTag; Insert: Partial<PhotographyTag> & Pick<PhotographyTag, "name" | "slug">; Update: Partial<Pick<PhotographyTag, "name" | "slug">>; Relationships: [] };
      photography_item_tags: { Row: PhotographyItemTag; Insert: PhotographyItemTag; Update: Partial<PhotographyItemTag>; Relationships: [] };
      photography_albums: { Row: PhotographyAlbum; Insert: Partial<PhotographyAlbum> & Pick<PhotographyAlbum, "title" | "slug">; Update: Partial<PhotographyAlbum>; Relationships: [] };
      photography_album_items: { Row: PhotographyAlbumItem; Insert: PhotographyAlbumItem; Update: Partial<PhotographyAlbumItem>; Relationships: [] };
      media_assets: {
        Row: MediaAsset;
        Insert: MediaAsset;
        Update: Partial<MediaAsset>;
        Relationships: [];
      };
      admin_users: {
        Row: AdminMembership;
        Insert: {
          user_id: string;
          role: AdminRole;
          is_active?: boolean;
          created_at?: string;
          created_by?: string | null;
        };
        Update: {
          role?: AdminRole;
          is_active?: boolean;
          created_by?: string | null;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      software_price_write: { Args: { p_actor: string; p_action: string; p_data: Record<string, unknown> }; Returns: string | null };
      software_order_activity: {
        Args: { p_filter: OrderFilter };
        Returns: OrderActivity;
      };
      software_stripe_order: {
        Args: { p_action: string; p_data: Record<string, unknown> };
        Returns: unknown;
      };
      software_test_order_admin: {
        Args: { p_action: string; p_data: Record<string, unknown> };
        Returns: TestOrderProduct[] | SoftwareOrder[] | SoftwareOrder | boolean | null;
      };
      software_save_tier_product: { Args: { p_action: string; p_data: Record<string, unknown> }; Returns: ProductRow };
      software_edit_shop_product: { Args: { p_data: Record<string, unknown> }; Returns: ProductRow };
      software_action: { Args: { p_action: string; p_data: Record<string, unknown> }; Returns: ProductRow | ReleaseRow | SoftwareFileRow | null };
      s2v__admin_creations: {
        Args: { p_before_time?: string; p_before_id?: string };
        Returns: CreationListResult;
      };
      s2v__admin_edit_expiry: {
        Args: { p_creation_id: string; p_expected_expires_at: string; p_expires_at: string };
        Returns: CreationRecord & { server_now: string };
      };
      s2v__admin_open_preview: {
        Args: { p_creation_id: string };
        Returns: PreviewGrant;
      };
      photography_edit_items: {
        Args: {
          p_ids: string[];
          p_metadata?: Record<string, unknown>;
          p_tag_ids?: string[] | null;
          p_album_ids?: string[] | null;
          p_expected_updated_at?: string | null;
          p_gps_reviewed?: boolean;
          p_assignment_mode?: "replace" | "add";
          p_expected_versions?: Record<string, string> | null;
          p_overwrite?: boolean;
        };
        Returns: PhotographyItem[];
      };
      photography_order_album: { Args: { p_album_id: string; p_item_ids: string[] }; Returns: undefined };
      photography_list: { Args: { p_filters: Record<string, unknown> }; Returns: { items: PhotographyItem[]; count: number } };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
