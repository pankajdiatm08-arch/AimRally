import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { createLearnerCredentialSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    const [profile, credentials] = await Promise.all([
      store().learnerCredentials.profile(guard.identity.userId),
      store().learnerCredentials.listMine(),
    ]);
    return ok({ profile, credentials });
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = createLearnerCredentialSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok(await store().learnerCredentials.create(parsed.data), 201); }
  catch (error) { return failFromError(error); }
}
