import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminRecoverSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { adminRecover, recoveryQueue } from "@/lib/auth/recovery";

/** The recovery queue. Carries destination emails and identity evidence. */
export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  return ok({ requests: await recoveryQueue() });
}

/**
 * Approve a recovery for somebody who has lost the email AND the phone.
 *
 * There is no automated proof left, so the proof is a human being who
 * looked at something and wrote down what they saw. The RPC enforces all
 * of it:
 *
 *   · `platform` scope, not `verification` — this hands over an account
 *   · at least 20 characters of evidence: "verified" is not evidence
 *   · `CANNOT_RECOVER_SELF`
 *   · **an admin account cannot be recovered this way at all.** Handing an
 *     admin to a new email on one person's say-so is a complete takeover
 *     of the platform, and it is the exact shape a social-engineering
 *     attempt takes.
 */
export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminRecoverSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await adminRecover(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}
