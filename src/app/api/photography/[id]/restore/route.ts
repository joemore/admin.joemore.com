import { trashMutation } from "@/lib/photography/http";

export const runtime = "nodejs";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return trashMutation(request, params, "restore");
}
