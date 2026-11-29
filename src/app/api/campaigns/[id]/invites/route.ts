import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { createInviteSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { createInvite } from "@/lib/campaigns/service";

/**
 * Generate an invite link. Fires `invite_received` when the invite names a
 * user we can actually reach; a bare link the learner forwards themselves
 * carries its own delivery.
 *
 * Any member may invite, not only the originator — a learner who joined via
 * an invite generating their own is Feature 16's invite-chain scenario.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = createInviteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await createInvite({
      inviterId: identity.userId,
      campaignId: id,
      inviteeUserId: parsed.data.inviteeUserId ?? null,
      inviteeContact: parsed.data.inviteeContact ?? null,
      origin: new URL(req.url).origin,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
