import { ok, fail, failValidation } from "@/lib/api/response";
import { adminSetAutomaticPayoutScheduleSchema, adminSetPayoutMethodSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { payoutRefusal } from "@/lib/payments/payoutRefusal";
import { payoutProvider } from "@/lib/payments/payoutProvider";

/**
 * 283. How a released payout reaches the partner — route, manual or
 * automatic — and the automatic schedule. Finance scope here and again in
 * Postgres; every change needs a reason and writes an audit row.
 */
export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    const provider = payoutProvider();
    return ok({ settings: await store().payoutMethods.settings(), automaticReady: provider.ready, automaticNotReadyReason: provider.notReadyReason });
  } catch (e) {
    return payoutRefusal(e);
  }
}

/** Body: `{ method, reason }`, or `{ schedule, weekday, daysAfterClass, reason }` for the automatic schedule. */
export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const body = await req.json().catch(() => ({}));
  try {
    if (body && typeof body === "object" && "schedule" in body) {
      const parsed = adminSetAutomaticPayoutScheduleSchema.safeParse(body);
      if (!parsed.success) return failValidation(parsed.error);
      await store().payoutMethods.setAutomaticSchedule(parsed.data);
      return ok({ settings: await store().payoutMethods.settings() });
    }
    const parsed = adminSetPayoutMethodSchema.safeParse(body);
    if (!parsed.success) return failValidation(parsed.error);
    const result = await store().payoutMethods.setMethod(parsed.data.method, parsed.data.reason);
    return ok(result);
  } catch (e) {
    return payoutRefusal(e);
  }
}
