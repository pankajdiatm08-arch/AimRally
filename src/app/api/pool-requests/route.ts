import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { holdPoolRequestSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { checkAndNotifyPoolMatches, holdPoolRequest, myPoolRequests, poolRequestSettings } from "@/lib/pooling/service";

export async function GET() {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    const [requests, settings] = await Promise.all([myPoolRequests(), poolRequestSettings()]);
    return ok({ requests, settings });
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = holdPoolRequestSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const signalId = await holdPoolRequest(parsed.data.signalId, parsed.data.expiryDays ?? null);
    // The match check runs HERE, on the signal that was JUST marked
    // discoverable — never on an ordinary search. This is what makes
    // matching mutual: both the anchor and whoever matches them had to
    // reach this same endpoint independently.
    await checkAndNotifyPoolMatches(signalId, guard.identity.userId).catch((error) => {
      console.error("[pooling] match/notify failed for signal", signalId, error);
    });
    return ok({ signalId }, 201);
  } catch (error) { return failFromError(error); }
}
