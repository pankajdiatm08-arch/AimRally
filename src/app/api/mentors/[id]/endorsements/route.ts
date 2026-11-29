import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { mentorSkillEndorsementSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try { return ok({ endorsements: await store().recommendations.endorsements(id) }); }
  catch (error) { return failFromError(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = mentorSkillEndorsementSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try { return ok({ id: await store().recommendations.endorse({ mentorId: id, skillSlug: parsed.data.skillSlug, note: parsed.data.note || null, visible: parsed.data.visible }) }, 201); }
  catch (error) { return failFromError(error); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const skill = new URL(request.url).searchParams.get("skill") || "";
  const parsed = mentorSkillEndorsementSchema.pick({ skillSlug: true }).safeParse({ skillSlug: skill });
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try { await store().recommendations.withdraw(id, parsed.data.skillSlug); return ok({ deleted: true }); }
  catch (error) { return failFromError(error); }
}
