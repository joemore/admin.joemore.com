import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types";
import { MediaError } from "../media/types";
import type { SoftwareFileRow } from "./file-types";
import type { SoftwareFileStore } from "./upload-service";
import { softwareDatabaseError } from "./validation";

export function createSoftwareFileStore(client: SupabaseClient<Database>): SoftwareFileStore {
  async function action(name: string, payload: Record<string, unknown>): Promise<SoftwareFileRow> {
    const { data, error } = await client.rpc("software_action", { p_action: name, p_data: payload });
    if (error) softwareDatabaseError(error);
    if (!data || !("upload_state" in data)) throw new MediaError("Reload the file and retry. Its catalogue record has changed.", 409);
    return data;
  }
  return {
    async get(id) {
      const { data, error } = await client.from("software_release_files").select("*").eq("id", id).maybeSingle();
      if (error) softwareDatabaseError(error);
      return data;
    },
    create: (row) => action("file_create", row),
    update: (row, patch) => action("file_update", { file_id: row.id, expected_state: row.upload_state, expected_token: row.lease_token, patch }),
    async remove(row) {
      const { error } = await client.rpc("software_action", { p_action: "file_remove", p_data: { file_id: row.id, expected_state: "cleanup", expected_token: row.lease_token } });
      if (error) softwareDatabaseError(error);
    },
    async stale(before, accountId, bucket) {
      const { data, error } = await client.from("software_release_files").select("*").in("upload_state", ["pending", "completing", "cancelled", "cleanup"])
        .eq("object_account_id", accountId).eq("object_bucket", bucket).lte("safe_after", before).or(`lease_expires_at.is.null,lease_expires_at.lte.${before}`).order("safe_after").limit(25);
      if (error) softwareDatabaseError(error);
      return data ?? [];
    },
  };
}
