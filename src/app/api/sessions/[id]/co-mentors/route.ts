import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { addCoMentorSchema, removeCoMentorSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * F45 co-teaching — the lead's roster for one session.
 *
 * ⚠️  AN UNANSWERED INVITATION BLOCKS EVERY PAYOUT ON THIS SESSION (036).
 *     The roster is where the lead finds out why money has not moved, so it
 *     returns the pending count explicitly rather than making a screen
 *     derive it from timestamps.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    const roster = await store().community.coMentorRoster(id);

    return ok({
      enabled: await isEnabled("enableCoTeaching"),
      coMentors: roster,
      // Basis points the lead keeps: everything not accepted by somebody
      // else. Declined and pending shares are NOT the lead's yet — pending
      // is undecided, and saying otherwise would overstate their earnings.
      leadShareBps: 10000 - roster
        .filter((c) => c.acceptedAt != null)
        .reduce((sum, c) => sum + c.shareBps, 0),
      pending: roster.filter((c) => c.acceptedAt == null && c.declinedAt == null).length,
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Invite a co-mentor, or change an outstanding invitation's share.
 *
 * Every rule is the database's: the caller must be the lead, the invitee
 * must be verified in this session's track (`NOT_VERIFIED_IN_DOMAIN`), and
 * the shares must leave the lead something (`SHARES_MUST_TOTAL_10000`).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCoTeaching"))) {
    return failDisabled();
  }

  const parsed = addCoMentorSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().community.addCoMentor(id, parsed.data.mentorId, parsed.data.shareBps);
    return ok({ invited: true }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Withdraw an invitation.
 *
 * Refused once accepted (`CONFLICT`) — at that point it is an agreement
 * about money, and deleting it unilaterally is the lead choosing to keep
 * somebody else's share.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  // ⚠️  QUERY PARAMETER, NOT A BODY. A request body on DELETE is legal and
  //     widely mishandled — proxies and some clients drop it, and this route
  //     would then look like "no mentorId supplied" rather than "your
  //     infrastructure ate the body". Caught when a smoke test's DELETE
  //     arrived with the body missing.
  const mentorId = new URL(req.url).searchParams.get("mentorId") ?? "";
  const parsed = removeCoMentorSchema.safeParse({ mentorId });
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().community.removeCoMentor(id, parsed.data.mentorId);
    return ok({ removed: true });
  } catch (e) {
    return failFromError(e);
  }
}
