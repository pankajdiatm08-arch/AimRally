/**
 * Read and change the runtime brand and theme (177).
 *
 * One key per PATCH, mirroring `admin_set_branding`. A batch endpoint would be
 * fewer round trips and would also mean a rejected fifth value leaves the
 * first four applied — a half-changed palette, from an operator's point of
 * view, is a broken product with no obvious way back.
 */
import { z } from "zod";
import { ok, fail, failFromError } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { invalidateConfigCache } from "@/lib/config/flags";
import { BRANDING_KEYS, validateBrandingValue } from "@/lib/branding/runtime";

const KEYS = BRANDING_KEYS.map((s) => s.key) as [string, ...string[]];

const patchSchema = z.object({
  key: z.enum(KEYS),
  /**
   * `null` and `""` both mean "clear this key and fall back to the compiled
   * default". Kept distinct from *absent*, which Zod rejects — an accidental
   * `{key}` with no value field should not silently wipe a brand name.
   */
  value: z.string().max(400).nullable(),
  reason: z.string().trim().min(3).max(500),
});

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    /**
     * The RAW rows, not the resolved brand — the console has to distinguish
     * "set to LearnRelay" from "not set, and the default happens to be
     * LearnRelay". They look identical once resolved, and an operator who
     * cannot see which keys are overridden cannot tell what clearing will do.
     */
    return ok({ values: await store().config.runtimeBranding() });
  } catch (e) { return failFromError(e); }
}

export async function PATCH(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("VALIDATION_FAILED", "Provide a known branding key, a value and a reason.", 422);
  const { key, value, reason } = parsed.data;

  /**
   * Shape validation is separate from the Zod parse because it is per-key:
   * `theme.primary` and `brand.description` have nothing in common. Same
   * function the mock driver and the renderer use, so all three agree.
   */
  const verdict = validateBrandingValue(key, value);
  if (!verdict.ok) return fail(verdict.code, verdict.message, 422);

  try {
    await store().config.setBranding(key, value, reason);
    /**
     * ⚠️  THIS CLEARS THE CACHE IN *THIS* PROCESS ONLY, AND ON MULTI-INSTANCE
     *     PRODUCTION THAT IS NOT ALL OF THEM.
     *
     *     Same limit `flags.ts` documents for feature flags: the other Render
     *     instances carry the old value until their own 5s TTL lapses, and a
     *     browser tab already open picks it up on its next navigation, not in
     *     place. Worst case for a rename to be universally visible is about
     *     five seconds plus one navigation — stated here so nobody reports it
     *     as "branding did not save".
     */
    invalidateConfigCache();
    return ok({ key, cleared: value === null || value.trim() === "" });
  } catch (e) { return failFromError(e); }
}
