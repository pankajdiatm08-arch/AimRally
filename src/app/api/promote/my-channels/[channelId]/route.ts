/**
 * 228 — remove one of the organiser's own channels. Only the owner can;
 * anyone else is told it is not theirs (404), which reveals nothing.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { channelIdSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const { channelId } = await ctx.params;
  const parsed = channelIdSchema.safeParse(channelId);
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().promote.removeMyChannel(parsed.data);
    return ok({ removed: true });
  } catch (error) {
    return promoteFail(error, { NOT_FOUND: "That channel is not on your list." });
  }
}
