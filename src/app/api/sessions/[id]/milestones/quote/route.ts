import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { quoteMilestonesSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Price a selection of milestones and freeze it as this learner's quote.
 *
 * ⚠️  THE CLIENT SENDS IDS, NEVER AN AMOUNT. A learner who can name their own
 *     price will — 029 wrote that rule down and it holds here. Both branches
 *     return a server-computed total from the chapter rows.
 *
 * Two shapes, because they are genuinely different asks:
 *   · `{ remaining: true }` — "whatever is left", the common case for someone
 *     arriving part-way through.
 *   · `{ milestoneIds: [...] }` — "just these", which is an ordinary
 *     selective purchase and needs no window before the class starts.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = quoteMilestonesSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const data = store();
  try {
    const quote = parsed.data.remaining
      ? await data.liveDelivery.quoteRemainingChapters(id)
      : await data.liveDelivery.requestChapters(id, parsed.data.milestoneIds ?? []);

    return ok({
      requestId: quote.requestId,
      amountPaise: quote.amountPaise,
      parts: quote.chapters,
    });
  } catch (e) {
    return failFromError(e);
  }
}
