import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { learningCirclePeerSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = learningCirclePeerSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { await store().learningCircles.decline(parsed.data.peerId); return ok({ declined: true }); }
  catch (error) { return failFromError(error); }
}
