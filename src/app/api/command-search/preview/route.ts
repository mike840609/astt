import { withAuth } from "@/lib/api-handler";
import { ok } from "@/lib/api-responses";
import { getCommandPreviews } from "@/lib/services/command-preview-service";

export const GET = withAuth(
  async (_request, _ctx, userId) =>
    ok(await getCommandPreviews(userId), { headers: { "Cache-Control": "private, no-store" } }),
  { demo: "allow" },
);
