import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { learningCircleProfileSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try { return ok({ profile: await store().learningCircles.profile() }); }
  catch (error) { return failFromError(error); }
}

export async function PUT(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = learningCircleProfileSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().learningCircles.saveProfile({
      ...parsed.data,
      areaLabel: parsed.data.areaLabel || null,
      intro: parsed.data.intro || null,
    });
    return ok({ saved: true });
  } catch (error) { return failFromError(error); }
}
