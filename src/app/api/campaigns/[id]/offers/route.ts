import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { poolOfferSchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { offerToTeachPool } from "@/lib/campaigns/service";
import { store } from "@/lib/db";

const idSchema = z.string().uuid();

/**
 * 265. Who may teach this pool, for the signed-in viewer: their own offer,
 * and — for the pool's creator and staff only — every offer and invitation.
 * The database decides what each viewer may read (`pool_partner_view`).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) return fail("NOT_FOUND", "No such pool.", 404);

  try {
    return ok({ view: await store().campaigns.partnerView(id) });
  } catch (e) {
    return failFromError(e);
  }
}

/** 265. A verified partner offers to teach an open pool, with their plan. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) return fail("NOT_FOUND", "No such pool.", 404);
  const parsed = poolOfferSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const offer = await offerToTeachPool({
      campaignId: id, outline: parsed.data.outline, partnerId: guard.identity.userId,
    });
    return ok({ offerId: offer.offerId }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
