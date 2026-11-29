import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { reviewVerificationSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { DataError } from "@/lib/db";
import { reviewVerification } from "@/lib/verification/service";

/**
 * Approve or reject a submission.
 *
 * Approval ADDS the mentor role and writes the immutable verified_title.
 * Both happen inside the database RPC, together with the separation-of-
 * duties check and the serving-government acknowledgement rule — so there
 * is no ordering this route could get wrong.
 */
export async function POST(req: Request) {
  const guard = await requireScope("verification"); // 272: the scope the database now requires too
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = reviewVerificationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const result = await reviewVerification({
      submissionId: d.submissionId,
      decision: d.decision,
      note: (d.note ?? "").trim(),
      conductAcknowledged: d.conductAcknowledged,
    });
    return ok(result);
  } catch (e) {
    // The database evaluates the applicant's verified profile phone at the
    // approval boundary. Tell the reviewer whose next action is needed;
    // the generic applicant-facing copy would otherwise sound as if the
    // reviewer had to verify their own number.
    if (e instanceof DataError && e.code === "PHONE_VERIFICATION_REQUIRED") {
      return fail(
        "PHONE_VERIFICATION_REQUIRED",
        "The applicant must verify their phone number before you can approve them.",
        403,
      );
    }
    return failFromError(e);
  }
}
