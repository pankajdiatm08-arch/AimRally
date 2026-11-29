import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { learnerCredentialProfileSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function PUT(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = learnerCredentialProfileSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().learnerCredentials.saveProfile(parsed.data);
    return ok({ saved: true });
  } catch (error) { return failFromError(error); }
}
