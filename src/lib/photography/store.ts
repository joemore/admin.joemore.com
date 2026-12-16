import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types";
import { MediaError } from "../media/types";
import type { PhotographyAlbum, PhotographyItem, PhotographyMetadata } from "./types";
import type { PhotographyQuery } from "./validation";

export function photographyDatabaseError(error: { code?: string } | null): never {
  if (["42P01", "PGRST205", "42703", "PGRST204", "PGRST202", "42883"].includes(error?.code || "")) throw new MediaError("Check Photography schemas 004 and 016_photography_library.sql before using Photography. See docs/photography-setup.md.", 503, "schema_required");
  if (error?.code === "23505") throw new MediaError("This tag, album slug or photograph already exists.", 409, "duplicate");
  if (error?.code === "40001") throw new MediaError("This item changed or is busy. Reload it before saving your changes.", 409, "conflict");
  if (error?.code === "P0002") throw new MediaError("The selected photograph or album was not found.", 404);
  if (["23503", "23514", "22023", "22007", "22008"].includes(error?.code || "")) throw new MediaError("The metadata or selected memberships are invalid. Review your changes, including the original-download acknowledgement.", 400);
  throw new MediaError("Photography metadata is unavailable. Check the schema and server configuration.", 503);
}
export interface PhotographyStore {
  get(id: string): Promise<PhotographyItem | null>;
  insert(item: PhotographyItem): Promise<void>;
  update(id: string, patch: Partial<PhotographyItem>, expectedStorageStatuses?: PhotographyItem["storage_status"][], expectedUpdatedAt?: string): Promise<PhotographyItem | null>;
  stale(before: string, limit: number): Promise<PhotographyItem[]>;
}
// Keep PostgREST URLs bounded and avoid silently truncating large albums or
// densely tagged pages at the Data API's row limit.
async function batches<T>(ids: string[], load: (chunk: string[]) => Promise<T[]>) {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 100) rows.push(...await load(ids.slice(i, i + 100)));
  return rows;
}

async function pages<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>) {
  const rows: T[] = [];
  const size = 500;
  for (;;) {
    const { data, error } = await read(rows.length, rows.length + size - 1);
    if (error) photographyDatabaseError(error);
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

/** Service client is constructed only after fresh identity/membership checks. */
export function createPhotographyStore(client: SupabaseClient<Database>) {
  return {
    async get(id: string) {
      const { data, error } = await client.from("photography_items").select("*").eq("id", id).is("trashed_at", null).maybeSingle();
      if (error) photographyDatabaseError(error);
      return data;
    },
    async getForDeletion(id: string) {
      const { data, error } = await client.from("photography_items").select("*").eq("id", id).maybeSingle();
      if (error) photographyDatabaseError(error);
      return data;
    },
    async trash() {
      // Page by a stable key, independent of the Data API's response cap.
      const rows: PhotographyItem[] = [];
      let after: string | undefined;
      for (;;) {
        let query = client.from("photography_items").select("*").not("trashed_at", "is", null).order("id").limit(100);
        if (after) query = query.gt("id", after);
        const { data, error } = await query;
        if (error) photographyDatabaseError(error);
        if (!data?.length) return rows;
        rows.push(...data);
        after = data[data.length - 1].id;
        if (data.length < 100) return rows;
      }
    },
    async updateDeletion(row: PhotographyItem, patch: Partial<PhotographyItem>) {
      let query = client.from("photography_items").update(patch).eq("id", row.id)
        .eq("storage_status", "ready").eq("updated_at", row.updated_at);
      query = row.trashed_at ? query.eq("trashed_at", row.trashed_at) : query.is("trashed_at", null);
      const { data, error } = await query.select("*").maybeSingle();
      if (error) photographyDatabaseError(error);
      return data;
    },
    async removeTrashed(row: PhotographyItem) {
      if (!row.trashed_at) return false;
      const { data, error } = await client.from("photography_items").delete().eq("id", row.id)
        .eq("trashed_at", row.trashed_at).eq("updated_at", row.updated_at)
        .eq("storage_status", "ready").eq("deletion_state->>purging", "true").select("id").maybeSingle();
      if (error) photographyDatabaseError(error);
      return !!data;
    },
    async insert(item: PhotographyItem) {
      const { error } = await client.from("photography_items").insert(item);
      if (error) photographyDatabaseError(error);
    },
    async update(id: string, patch: Partial<PhotographyItem>, expectedStorageStatuses?: PhotographyItem["storage_status"][], expectedUpdatedAt?: string) {
      let query = client.from("photography_items").update(patch).eq("id", id).is("trashed_at", null);
      if (expectedStorageStatuses?.length) query = query.in("storage_status", expectedStorageStatuses);
      if (expectedUpdatedAt) query = query.eq("updated_at", expectedUpdatedAt);
      const { data, error } = await query.select("*").maybeSingle();
      if (error) photographyDatabaseError(error);
      return data;
    },
    async stale(before: string, limit: number) {
      const { data, error } = await client.from("photography_items").select("*").is("trashed_at", null).in("storage_status", ["pending", "uploading", "failed", "cleanup"]).eq("status", "draft").is("public_key", null).lt("upload_expires_at", before).lt("updated_at", before).order("upload_expires_at", { ascending: true }).limit(limit);
      if (error) photographyDatabaseError(error);
      return data || [];
    },
    async findDuplicate(fingerprint: string) {
      const { data, error } = await client.from("photography_items").select("*").eq("fingerprint", fingerprint).not("storage_status", "in", "(failed,cleanup)").limit(1).maybeSingle();
      if (error) photographyDatabaseError(error);
      return data;
    },
    async list(filters: PhotographyQuery) {
      const { data, error } = await client.rpc("photography_list", { p_filters: filters });
      if (error) photographyDatabaseError(error);
      return data || { items: [], count: 0 };
    },
    async catalog() {
      const [tags, albums] = await Promise.all([
        pages((from, to) => client.from("photography_tags").select("*").order("name").order("id").range(from, to)),
        pages((from, to) => client.from("photography_albums").select("*").order("display_order").order("title").order("id").range(from, to)),
      ]);
      return { tags, albums };
    },
    async relations(ids: string[]) {
      const [itemTags, albumItems] = await Promise.all([
        batches(ids, (chunk) => pages((from, to) => client.from("photography_item_tags")
          .select("*").in("item_id", chunk).order("item_id").order("tag_id").range(from, to))),
        batches(ids, (chunk) => pages((from, to) => client.from("photography_album_items")
          .select("*").in("item_id", chunk).order("item_id").order("album_id").range(from, to))),
      ]);
      const tagIds = [...new Set(itemTags.map((t) => t.tag_id))];
      const tags = await batches(tagIds, async (chunk) => {
        const { data, error } = await client.from("photography_tags").select("*").in("id", chunk);
        if (error) photographyDatabaseError(error);
        return data || [];
      });
      return { itemTags, albumItems, tags };
    },
    async editItems(input: { ids: string[]; metadata: Partial<PhotographyMetadata>; tagIds?: string[]; albumIds?: string[]; expectedUpdatedAt?: string; gpsReviewed?: boolean; assignmentMode?: "add" | "replace"; expectedVersions?: Record<string, string>; overwrite?: boolean }) {
      const { data, error } = await client.rpc("photography_edit_items", {
        p_ids: input.ids, p_metadata: input.metadata, p_tag_ids: input.tagIds ?? null,
        p_album_ids: input.albumIds ?? null, p_expected_updated_at: input.expectedUpdatedAt ?? null,
        p_gps_reviewed: input.gpsReviewed || false, p_assignment_mode: input.assignmentMode || "replace",
        p_expected_versions: input.expectedVersions ?? null, p_overwrite: input.overwrite ?? false,
      });
      if (input.assignmentMode === "add" && ["40001", "P0002"].includes(error?.code || "")) {
        throw new MediaError("A selected item changed or became unavailable. No bulk edits were saved. Refresh and review the selection.", 409, "conflict");
      }
      if (error) photographyDatabaseError(error);
      return data || [];
    },
    async createTag(name: string, slug: string) {
      // Existing normalized tags are returned; a simultaneous create is handled
      // with an exact slug lookup after the unique constraint wins the race.
      const existing = await client.from("photography_tags").select("*").eq("slug", slug).maybeSingle();
      if (existing.error) photographyDatabaseError(existing.error);
      if (existing.data) return existing.data;
      const result = await client.from("photography_tags").insert({ name, slug }).select("*").single();
      if (result.error?.code === "23505") {
        const retry = await client.from("photography_tags").select("*").eq("slug", slug).maybeSingle();
        if (retry.data && !retry.error) return retry.data;
      }
      if (result.error) photographyDatabaseError(result.error);
      return result.data!;
    },
    async renameTag(id: string, name: string, slug: string) {
      const { data, error } = await client.from("photography_tags").update({ name, slug }).eq("id", id).select("*").maybeSingle();
      if (error) photographyDatabaseError(error);
      if (!data) throw new MediaError("Tag not found.", 404);
      return data;
    },
    async createAlbum(patch: Partial<PhotographyAlbum> & Pick<PhotographyAlbum, "title" | "slug">) {
      const { data, error } = await client.from("photography_albums").insert(patch).select("*").single();
      if (error) photographyDatabaseError(error);
      return data!;
    },
    async updateAlbum(id: string, patch: Partial<PhotographyAlbum>) {
      if (patch.cover_item_id) {
        const membership = await client.from("photography_album_items").select("item_id").eq("album_id", id).eq("item_id", patch.cover_item_id).maybeSingle();
        if (membership.error) photographyDatabaseError(membership.error);
        if (!membership.data) throw new MediaError("Choose a cover from this album's photographs.");
      }
      const { data, error } = await client.from("photography_albums").update(patch).eq("id", id).select("*").maybeSingle();
      if (error) photographyDatabaseError(error);
      if (!data) throw new MediaError("Album not found.", 404);
      return data;
    },
    async deleteAlbum(id: string) {
      const { error } = await client.from("photography_albums").delete().eq("id", id);
      if (error) photographyDatabaseError(error);
    },
    async albumItems(id: string) {
      const memberships = await pages((from, to) => client.from("photography_album_items")
        .select("item_id").eq("album_id", id).order("sort_position").range(from, to));
      const items = await batches(memberships.map((entry) => entry.item_id), async (chunk) => {
        const { data, error } = await client.from("photography_items").select("*").is("trashed_at", null).in("id", chunk);
        if (error) photographyDatabaseError(error);
        return data || [];
      });
      const byId = new Map(items.map((item) => [item.id, item]));
      return memberships.flatMap(({ item_id }) => byId.get(item_id) ?? []);
    },
    async orderAlbum(id: string, itemIds: string[]) {
      const { error } = await client.rpc("photography_order_album", { p_album_id: id, p_item_ids: itemIds });
      if (error) photographyDatabaseError(error);
    },
  };
}
