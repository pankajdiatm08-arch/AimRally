import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { submitDigiLockerCredentialSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { digiLockerReadiness } from "@/lib/credentials/digilocker";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  return ok({ readiness: digiLockerReadiness() });
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = submitDigiLockerCredentialSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const { consented: _consented, ...input } = parsed.data;
    return ok(await store().learnerCredentials.submitDigiLocker(input), 201);
  } catch (error) { return failFromError(error); }
}
