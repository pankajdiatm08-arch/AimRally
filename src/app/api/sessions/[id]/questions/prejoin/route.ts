import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { askPreJoinQuestionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A signed-in prospective learner asks one concise question before buying.
 * The database owns the attention budget: cooldown, daily cap, duplicate
 * detection, open-question limit and contact-detail refusal.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in to ask before joining.", 401);
  if (!(await isEnabled("enableSessionQuestions")) || !(await isEnabled("enablePreJoinQuestions"))) {
    return failDisabled();
  }
  const { id } = await params;
  const parsed = askPreJoinQuestionSchema.safeParse({
    ...(await req.json().catch(() => ({}))),
    sessionId: id,
  });
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const questionId = await store().discovery.askPreJoin(id, parsed.data.body);
    return ok({ questionId }, 201);
  } catch (error) {
    return failFromError(error);
  }
}
