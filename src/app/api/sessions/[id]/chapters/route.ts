import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { requestChaptersSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Chapters, and the caller's live quote if they have one.
 *
 * Public read: a price is part of deciding whether to join at all, and a
 * shopfront behind a login is a shopfront nobody visits.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const data = store();
  const identity = await getIdentity();

  return ok({
    enabled: await isEnabled("enableChapterPurchase"),
    chapters: await data.liveDelivery.chapters(id),
    // Only ever the caller's own quote.
    myRequest: identity
      ? await data.liveDelivery.myChapterRequest(id, identity.userId)
      : null,
  });
}

/**
 * Ask for specific chapters and be told what they cost.
 *
 * ⚠️  THE AMOUNT IS COMPUTED HERE, FROM THE CHAPTER ROWS. The request body
 *     carries chapter ids and nothing else. A learner who can name their
 *     own price will, and this is the endpoint where they would.
 *
 * ⚠️  ALL OR NOTHING. An id that is not part of this session refuses the
 *     whole quote with CHAPTER_NOT_IN_SESSION rather than quietly costing
 *     the subset — a smaller total than the learner expects surfaces as a
 *     complaint after the session instead of an error before it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableChapterPurchase"))) {
    return failDisabled();
  }

  const parsed = requestChaptersSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const quote = await store().liveDelivery.requestChapters(id, parsed.data.chapterIds);
    return ok(quote, 201);
  } catch (e) {
    return failFromError(e);
  }
}
