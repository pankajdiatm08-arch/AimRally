/**
 * 235 — staff: every pool's signals, recent imports and how each score band
 * has turned out. `platform` scope, checked here for an early answer and in
 * Postgres as the authority. Gated on the flag like every signal function.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { adminFiltersSchema } from "@/lib/demandSignals/schemas";
import { demandFail } from "@/lib/demandSignals/server";
import { DEMAND_SIGNALS_FLAG } from "@/lib/demandSignals/vocabulary";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await isEnabled(DEMAND_SIGNALS_FLAG))) return failDisabled();
  const sp = new URL(req.url).searchParams;
  const parsed = adminFiltersSchema.safeParse({
    campaignId: sp.get("campaignId") || undefined,
    platform: sp.get("platform") || undefined,
    language: sp.get("language") || undefined,
    status: sp.get("status") || undefined,
  });
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().demandSignals.adminList(parsed.data));
  } catch (error) {
    return demandFail(error);
  }
}
