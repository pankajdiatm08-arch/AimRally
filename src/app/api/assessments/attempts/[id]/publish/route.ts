import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { assessmentPublishResultSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  const parsed = assessmentPublishResultSchema.safeParse({ attemptId: id, ...await request.json().catch(() => ({})) });
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const code = await store().assessments.publishResult({ attemptId: id, publish: parsed.data.publish, shareAttendance: parsed.data.shareAttendance, disclosureText: parsed.data.disclosureText || null });
    return ok({ code, href: code ? `/results/${code}` : null });
  } catch (error) { return failFromError(error); }
}
