import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { requestPayoutOnboardingSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try { return ok({ request: await store().payments.myPayoutOnboarding() }); }
  catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = requestPayoutOnboardingSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok(await store().payments.requestPayoutOnboarding(parsed.data.note), 201); }
  catch (error) { return failFromError(error); }
}
