import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { poolPartnerInviteSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { invitePartnerToPool } from "@/lib/campaigns/service";

const idSchema = z.string().uuid();

/**
 * 265. The pool's creator asks a named partner to offer to teach it.
 *
 * Resolved by username like every other person-picker; an unknown name, an
 * ambiguous one, someone in the pool and someone who cannot teach its track
 * are each refused by the database with their own code. An invitation
 * decides nothing — the partner still offers, and the creator still chooses.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) return fail("NOT_FOUND", "No such pool.", 404);
  const parsed = poolPartnerInviteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await invitePartnerToPool({
      campaignId: id, username: parsed.data.username, inviterId: identity.userId,
    });
    return ok(result, result.invited ? 201 : 200);
  } catch (e) {
    return failFromError(e);
  }
}
