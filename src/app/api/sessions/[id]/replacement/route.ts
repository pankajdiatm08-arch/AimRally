import { ok, fail, failDisabled, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { replacementResponseSchema } from "@/lib/api/validation";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE TWO DOORS A REPLACEMENT NEEDS (migration 130)
 * ═══════════════════════════════════════════════════════════════════════
 *  POST  — the PROPOSED PARTNER accepts the class
 *  PUT   — a LEARNER accepts or declines the substitute
 *
 *  ⚠️  TWO SEPARATE ACTIONS ON PURPOSE, NOT ONE "RESPOND" ENDPOINT WITH A
 *      ROLE SWITCH. They are different decisions by different people with
 *      different consequences: a partner accepting takes on work; a
 *      learner declining releases their seat and triggers a refund. One
 *      endpoint that did both would need to decide which you meant from
 *      your role, and would eventually get it wrong for a dual-role
 *      account — which Anita is, and which this codebase has by design.
 *
 *  Ownership and eligibility are re-checked inside the RPCs, not just
 *  here: `accept_replacement` refuses anybody who was not the one
 *  proposed, and `respond_to_replacement` refuses a non-participant.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableMentorReplacement"))) return failDisabled();

  const { id } = await params;
  try {
    await store().scheduling.acceptReplacement(id);
    return ok({ accepted: true });
  } catch (e) {
    return failFromError(e);
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableMentorReplacement"))) return failDisabled();

  const parsed = replacementResponseSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const { id } = await params;
  try {
    const result = await store().scheduling.respondToReplacement(id, parsed.data.response);
    // The figure comes back so the UI can say "₹200 is on its way" rather
    // than "a refund may apply".
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
