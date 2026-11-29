/**
 * The FAQ of one pool. GET is deliberately reachable SIGNED OUT — the
 * whole point of this feature is that somebody deciding whether to join
 * can read it before they have an account.
 *
 * ⚠️  THE FLAG GATES BOTH VERBS, INCLUDING THE READ. This is not a
 *     cosmetic section: it makes a statement about refunds and about who
 *     is teaching, on a page people spend money from. Rule 7 — fail
 *     closed on anything that is not cosmetic.
 */
import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { faqEntryWriteSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { addFaqEntry, readFaq, removeFaqEntry, updateFaqEntry } from "@/lib/faq/service";
import { contactRefusalMessage, scanFaqForOffPlatformContact } from "@/lib/sessions/contentScan";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isEnabled("enablePoolFaq"))) return failDisabled();
  const { id } = await ctx.params;
  try {
    return ok({ faq: await readFaq({ campaignId: id }) });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isEnabled("enablePoolFaq"))) return failDisabled();
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = faqEntryWriteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await ctx.params;

  /*
   * ═══════════════════════════════════════════════════════════════════
   *  CONTACT DETAILS ARE REFUSED HERE, NOT ROUTED TO REVIEW
   * ═══════════════════════════════════════════════════════════════════
   *  `contentScan`'s own header says WARN, DO NOT BLOCK, and for a
   *  session title that is right.
   *
   *  This surface is the exception the owner asked for, and the reason
   *  is who reads it. An FAQ is written FOR people who have not joined,
   *  have no relationship with the creator and have no order, no escrow
   *  and no dispute route to fall back on. It is therefore the
   *  highest-value place in the product to plant a number: the reader
   *  has the most reason to trust it and the least protection if it is
   *  not the creator's.
   *
   *  A review queue does not close that. `pending_review` hides the
   *  entry until somebody looks, which protects the reader but tells
   *  the CREATOR nothing — they believe it is published. Refusing at
   *  the boundary is the only version where the person who can fix it
   *  finds out, immediately, and is told what to write instead.
   *
   *  The scan runs over exactly what is being written. A pure reorder
   *  sends neither field and is not refused for text it is not
   *  changing.
   *
   *  ⚠️  `scanFaqForOffPlatformContact`, NOT the default scan. It is the
   *      same ruleset plus email addresses, which count HERE and are
   *      deliberately still allowed in a mentor bio and a session
   *      description — see the header of `contentScan.ts`. An email in an
   *      FAQ routes a learner off the platform before they have joined,
   *      which is the harm the owner's rule exists to prevent.
   *
   *  ⚠️  THIS IS THE MESSAGE, NOT THE AUTHORITY. `faq/service.ts` runs
   *      the identical scan and throws `CONTACT_DETAILS_NOT_ALLOWED`, so
   *      a caller that is not a route handler is refused too. The check
   *      is here as well only so the creator gets a sentence naming what
   *      was found rather than the generic `humanise()` fallback.
   */
  if (parsed.data.action !== "remove") {
    const findings = scanFaqForOffPlatformContact(parsed.data.question, parsed.data.answer);
    if (findings.length > 0) {
      return fail("CONTACT_DETAILS_NOT_ALLOWED", contactRefusalMessage(findings), 422);
    }
  }

  try {
    switch (parsed.data.action) {
      case "add": {
        const result = await addFaqEntry({
          parent: { campaignId: id },
          question: parsed.data.question,
          answer: parsed.data.answer,
          sortOrder: parsed.data.sortOrder,
        });
        return ok({ ...result, faq: await readFaq({ campaignId: id }) });
      }
      case "update": {
        const result = await updateFaqEntry(parsed.data);
        return ok({ ...result, faq: await readFaq({ campaignId: id }) });
      }
      case "remove": {
        await removeFaqEntry(parsed.data.entryId);
        return ok({ removed: true, faq: await readFaq({ campaignId: id }) });
      }
    }
  } catch (error) {
    return failFromError(error);
  }
}
