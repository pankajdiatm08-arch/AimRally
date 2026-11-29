import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { devPersonaSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { MOCK_DB } from "@/lib/db";
import { createTestPersona } from "@/lib/db/mock/testLab";

/**
 * Create an arbitrary test persona in a chosen state — the persona
 * factory `enableLowerEnvTestLab` declared and nothing ever built.
 *
 * ⚠️  MOCK-ONLY, TWICE OVER: `MOCK_DB` is hard-refused in production
 *     (client.ts) regardless of this check, and the flag is the
 *     operator's own OFF-by-default switch on top of that. A persona
 *     factory has no meaning against a real Supabase project with real
 *     people in it, so there is no real-driver implementation to fall
 *     back to — this 404s rather than doing nothing silently.
 */
export async function POST(req: Request) {
  if (!MOCK_DB) {
    return fail("NOT_FOUND", "The Test Lab only exists in offline mock mode.", 404);
  }

  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled("enableLowerEnvTestLab"))) {
    return fail("FEATURE_DISABLED", "The Test Lab is switched off.", 403);
  }

  const parsed = devPersonaSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = createTestPersona(parsed.data);
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
