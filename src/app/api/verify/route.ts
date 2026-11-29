import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { submitVerificationSchema } from "@/lib/api/validation";
import { getIdentity, requireAdmin } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { listReviewQueue, submitVerification } from "@/lib/verification/service";

/**
 * GET /api/verify              — my own latest submission and its outcome
 * GET /api/verify?status=pending — the admin review queue
 */
export async function GET(req: Request) {
  const status = new URL(req.url).searchParams.get("status");

  if (status) {
    const guard = await requireAdmin();
    if (!guard.ok) return fail(guard.code, guard.message, guard.status);
    if (status !== "pending" && status !== "approved" && status !== "rejected") {
      return fail("VALIDATION_FAILED", "status must be pending, approved or rejected.", 422, "status");
    }
    return ok({ submissions: await listReviewQueue(status) });
  }

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const data = store();
  const submission = await data.verification.latestForUser(identity.userId);
  const mentor = await data.identity.getMentorProfile(identity.userId);

  return ok({
    submission,
    // The immutable public title, once approved. Feature 41 scenario 4:
    // what was verified is exactly what may be claimed.
    verifiedTitle: mentor?.verifiedTitle ?? null,
    canPublish: Boolean(mentor?.verifiedTitle),
  });
}

/** Submit for verification. Creates a PENDING submission — never an approval. */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = submitVerificationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const submission = await submitVerification({
      userId: identity.userId,
      claimedTitle: d.claimedTitle,
      exam: d.exam,
      stage: d.stage,
      verticalKey: d.verticalKey,
      serviceStatus: d.serviceStatus,
      documents: d.documents,
    });
    return ok({
      submission,
      canPublish: false,
      requiresSanctionLetter: d.serviceStatus === "serving",
    }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
