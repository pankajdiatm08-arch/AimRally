import { fail, failFromError, failValidation, ok,failDisabled } from "@/lib/api/response";
import { queueIntegrationTestSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export async function POST(req: Request) {
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableLmsConnectors"))) return failDisabled();
  const parsed = queueIntegrationTestSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().integrations.queueTest(parsed.data.integrationId);
    return ok({ queued: true }, 201);
  } catch (error) {
    return failFromError(error);
  }
}
