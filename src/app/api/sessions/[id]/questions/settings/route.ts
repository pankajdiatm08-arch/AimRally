import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { preJoinQuestionSettingsSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    return ok(await store().discovery.questionSettings(id));
  } catch (error) {
    return failFromError(error);
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const { id } = await params;
  const parsed = preJoinQuestionSettingsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().discovery.setPreJoinQuestions(id, parsed.data.enabled);
    return ok({ enabled: parsed.data.enabled });
  } catch (error) {
    return failFromError(error);
  }
}
