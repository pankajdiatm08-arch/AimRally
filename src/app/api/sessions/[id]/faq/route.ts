/**
 * The FAQ of one class. Same contract as the pool route next door; the
 * parent id is the only difference, and the RPC re-derives who may write
 * from that id rather than trusting the path.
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
    return ok({ faq: await readFaq({ sessionId: id }) });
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
   * Refused, not routed to review. The long-form reasoning is on the pool
   * route next door and is not repeated: an FAQ is read by people who
   * have not joined, so a way to reach the creator off the platform is
   * worth more here than anywhere else in the product — and a
   * `pending_review` row would leave the creator believing it published.
   *
   * ⚠️  BOTH ROUTES OR NEITHER. These two are the same contract with a
   *     different parent id, so a guard on one of them is a guard on
   *     half the feature and an open door on the other half.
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
          parent: { sessionId: id },
          question: parsed.data.question,
          answer: parsed.data.answer,
          sortOrder: parsed.data.sortOrder,
        });
        return ok({ ...result, faq: await readFaq({ sessionId: id }) });
      }
      case "update": {
        const result = await updateFaqEntry(parsed.data);
        return ok({ ...result, faq: await readFaq({ sessionId: id }) });
      }
      case "remove": {
        await removeFaqEntry(parsed.data.entryId);
        return ok({ removed: true, faq: await readFaq({ sessionId: id }) });
      }
    }
  } catch (error) {
    return failFromError(error);
  }
}
