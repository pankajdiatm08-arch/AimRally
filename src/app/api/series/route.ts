import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { createSeriesSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { createSeries } from "@/lib/sessions/service";

/**
 * I4 — a verified mentor publishes a recurring series: one definition,
 * N independently-scheduled classes sharing a series id.
 *
 * OFF by default (`enableSeries`) — a series enrolment is a bigger
 * commitment than one class, so this ships gated exactly like every other
 * money-adjacent flag in this codebase.
 */
export async function POST(req: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled("enableSeries"))) {
    return failDisabled();
  }

  const parsed = createSeriesSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const result = await createSeries({
      mentorId: guard.identity.userId,
      title: d.title,
      verticalKey: d.verticalKey,
      cadence: d.cadence,
      occurrences: d.occurrences,
      pricePaise: d.pricePaise,
      firstAt: d.firstAt,
      durationMinutes: d.durationMinutes,
      timezone: d.timezone,
      floorLearners: d.floorLearners,
      capacity: d.capacity,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
