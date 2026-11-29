import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { respondInstitutionInviteSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * "A college wants to name you as one of theirs" — and the answer (158).
 *
 * ⚠️  THIS IS THE CONSENT HALF, AND IT WAS UNREACHABLE. 158 correctly made
 *     affiliation require the teacher's agreement, then shipped no way for
 *     them to see they had been asked: `respond_institution_mentor` existed
 *     and nothing could tell anybody it was waiting. Accepting changes who
 *     sets the refund terms on their classes, so it is a decision, not a
 *     notification.
 */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    return ok({ invites: await store().cohorts.myInstitutionInvites() });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = respondInstitutionInviteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    await data.cohorts.respondToInstitutionInvite(parsed.data.institutionId, parsed.data.accept);
    return ok({ invites: await data.cohorts.myInstitutionInvites() });
  } catch (e) {
    return failFromError(e);
  }
}
