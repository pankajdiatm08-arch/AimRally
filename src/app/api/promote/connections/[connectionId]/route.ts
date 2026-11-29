/**
 * 237 — disconnect one of the organiser's channels. The credential is
 * deleted from the secret store and the connection can post no more.
 *
 * ⚠️  NOT GATED ON THE FLAGS, ONLY ON SIGNING IN. Switching the feature off
 *     must never trap somebody's credential: removing it is always allowed.
 *     Somebody else's connection answers 404, which reveals nothing.
 */
import { failValidation, ok } from "@/lib/api/response";
import { connectionIdSchema } from "@/lib/promote/connections/schemas";
import { connectionsFail, signedInGate } from "@/lib/promote/connections/server";
import { disconnectChannel } from "@/lib/promote/connections/service";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, ctx: { params: Promise<{ connectionId: string }> }) {
  const gate = await signedInGate();
  if (!gate.ok) return gate.response;

  const { connectionId } = await ctx.params;
  const parsed = connectionIdSchema.safeParse(connectionId);
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await disconnectChannel(parsed.data);
    return ok({ disconnected: true, ...result });
  } catch (error) {
    return connectionsFail(error);
  }
}
