import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { declineAdvisorySchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { DataError, store } from "@/lib/db";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = declineAdvisorySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await params;
  try {
    if (!(await isEnabled("enableCareerAdvisory"))) throw new DataError("FEATURE_DISABLED");
    await store().advisory.decline(id, parsed.data.note || null);
    return ok({ id, status: "declined" });
  } catch (error) {
    return failFromError(error);
  }
}
