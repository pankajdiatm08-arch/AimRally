import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { assignActionItemSchema, completeActionItemSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

async function requireIdentity() {
  const identity = await getIdentity();
  return identity ? null : fail("UNAUTHENTICATED", "Sign in required.", 401);
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireIdentity();
  if (denied) return denied;
  const { id } = await ctx.params;
  try { return ok({ items: await store().learningFlow.actionPlan(id) }); }
  catch (e) { return failFromError(e); }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireIdentity();
  if (denied) return denied;
  if (!(await isEnabled("enableSessionActionPlans"))) return failDisabled();
  const parsed = assignActionItemSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await ctx.params;
  try {
    return ok({ assigned: await store().learningFlow.assignAction({
      sessionId: id, learnerId: parsed.data.learnerId ?? null, title: parsed.data.title,
      note: parsed.data.note ?? null, dueAt: parsed.data.dueAt ?? null,
    }) });
  } catch (e) { return failFromError(e); }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireIdentity();
  if (denied) return denied;
  if (!(await isEnabled("enableSessionActionPlans"))) return failDisabled();
  const parsed = completeActionItemSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  await ctx.params;
  try {
    await store().learningFlow.setActionCompleted(parsed.data.itemId, parsed.data.completed);
    return ok({ completed: parsed.data.completed });
  } catch (e) { return failFromError(e); }
}
