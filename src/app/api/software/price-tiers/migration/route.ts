import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { softwareRoute } from "@/lib/software/api";

const filename = "014_software_price_history.sql";

export function GET(request: Request) {
  return softwareRoute(request, async () => {
    const sql = await readFile(join(process.cwd(), "supabase", "schemas", filename), "utf8");
    return new Response(sql, {
      headers: {
        "Content-Type": "application/sql; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
