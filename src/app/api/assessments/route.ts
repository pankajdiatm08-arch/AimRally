import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { createAssessmentTemplateSchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { creatorAssessments, learnerAssessments, requireAssessmentsEnabled } from "@/lib/assessments/service";

export async function GET(request: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  try {
    const mode = new URL(request.url).searchParams.get("mode") || (identity.activeRole === "mentor" ? "creator" : "learner");
    if (mode === "creator") return ok({ templates: await creatorAssessments() });
    return ok({ runs: await learnerAssessments() });
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = createAssessmentTemplateSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await requireAssessmentsEnabled();
    const id = await store().assessments.createTemplate({
      ...parsed.data,
      sessionId: parsed.data.sessionId || null,
      cohortId: parsed.data.cohortId || null,
      description: parsed.data.description || null,
      verticalKey: parsed.data.verticalKey || null,
      nextRunAt: parsed.data.nextRunAt || null,
    });
    return ok({ id }, 201);
  } catch (error) { return failFromError(error); }
}
