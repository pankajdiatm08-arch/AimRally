/**
 * 228 — set the language a pool is promoted in. Organiser only (Postgres
 * decides); it chooses which places match and which post version is copied.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { campaignIdSchema, setLanguageSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);
  const parsed = setLanguageSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().promote.setLanguage(campaignId.data, parsed.data.language));
  } catch (error) {
    return promoteFail(error);
  }
}
