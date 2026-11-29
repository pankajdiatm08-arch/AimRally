import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { cancelAdvisorySchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { DataError, store } from "@/lib/db";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = cancelAdvisorySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await params;
  try {
    if (!(await isEnabled("enableCareerAdvisory"))) throw new DataError("FEATURE_DISABLED");
    await store().advisory.cancel(id, parsed.data.reason);
    return ok({ id, status: "cancelled" });
  } catch (error) {
    return failFromError(error);
  }
}
