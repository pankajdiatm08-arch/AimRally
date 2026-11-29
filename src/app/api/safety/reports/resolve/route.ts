import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { resolveReportSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Uphold or dismiss a report, with a reason recorded immutably.
 *
 * Three upheld reports inside 90 days suspends the mentor AUTOMATICALLY,
 * inside the same transaction. A threshold that requires a human to notice
 * is a threshold that gets missed on a weekend.
 */
export async function POST(req: Request) {
  const guard = await requireScope("safety"); // 272: the scope the database now requires too
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = resolveReportSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const result = await store().safety.resolve(d.reportId, d.outcome, d.resolution);
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
