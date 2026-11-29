import { callerKey, consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import {
  cohortMemberSchema, inviteToCohortSchema, respondCohortInviteSchema,
} from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * One cohort — roster and attached sessions.
 *
 * ⚠️  A PEER SEES ACTIVE MEMBERS ONLY. Who was invited and has not replied
 *     goes to administrators; it is the institution's business, not the
 *     other students'. Enforced in `cohort_roster`, not here — this route
 *     could not restrict it even if it wanted to.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return failDisabled();
  }

  try {
    const data = store();
    const cohorts = await data.cohorts.myCohorts();
    const cohort = cohorts.find((c) => c.cohortId === id);

    // 404 rather than 403: confirming the cohort exists tells a stranger
    // something about an institution's programme.
    if (!cohort) return fail("NOT_FOUND", "No such cohort.", 404);

    return ok({
      cohort,
      roster: await data.cohorts.roster(id),
      sessions: await data.cohorts.sessions(id),
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Invite somebody.
 *
 * ⚠️  THIS ENROLS THEM IN NOTHING. It writes one row with status `invited`.
 *     No session, no order, no rupee — a cohort grants visibility, never
 *     liability, because a bulk-purchase path would put us between a payer
 *     and a beneficiary (rule 10, regulatory).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return failDisabled();
  }

  const parsed = inviteToCohortSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  // Validate first, then spend a token: a rejected request must not cost
  // one, or a registrar mistyping a username burns their batch allowance.
  //
  // ⚠️  SHARED, NOT IN-PROCESS (J1). A batch of forty invitations is
  //     infrequent enough that a DB round trip costs nothing noticeable,
  //     and a scripted loop spraying invitations at guessed usernames is
  //     exactly the notification-spam vector this limit exists to stop —
  //     the same "genuinely matters" tier as support and topic writes.
  const gate = await consumeBoth("cohortInvite", identity.userId || callerKey(req), consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many invitations. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`,
      429
    );
  }

  try {
    const data = store();

    let userId = parsed.data.userId ?? null;
    if (!userId && parsed.data.username) {
      const found = await data.cohorts.findByUsername(parsed.data.username);
      if (!found) return fail("NOT_FOUND", "No account with that username.", 404, "username");
      userId = found.userId;
    }
    if (!userId) return fail("VALIDATION_FAILED", "Who?", 422, "username");

    return ok(await data.cohorts.inviteToCohort(id, userId, parsed.data.memberRole), 201);
  } catch (e) {
    return failFromError(e);
  }
}

/** Accept or decline an invitation addressed to the caller. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = respondCohortInviteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().cohorts.respondToCohortInvite(id, parsed.data.accept));
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Remove a member, or leave.
 *
 * The row is kept as `removed` rather than deleted — the roster is evidence
 * of who could see what, and deleting it loses the fact that they were once
 * there.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  // Query parameter rather than a body — a DELETE body is legal and widely
  // mishandled, and losing it silently would read as a validation failure
  // rather than as infrastructure dropping it.
  const userId = new URL(req.url).searchParams.get("userId") ?? "";
  const parsed = cohortMemberSchema.safeParse({ userId });
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().cohorts.removeCohortMember(id, parsed.data.userId);
    return ok({ removed: true });
  } catch (e) {
    return failFromError(e);
  }
}
