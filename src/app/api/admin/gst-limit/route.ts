import { ok, fail, failValidation } from "@/lib/api/response";
import { adminSetGstThresholdSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { payoutRefusal } from "@/lib/payments/payoutRefusal";

/**
 * 283. The GST limit tracker: sales this Indian financial year against the
 * registration threshold. Read-only apart from the threshold, which finance
 * may set (₹10,00,000 in special-category states). No tax is computed here.
 */
export async function GET(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const on = new URL(req.url).searchParams.get("on");
  if (on !== null && !/^\d{4}-\d{2}-\d{2}$/.test(on)) return fail("VALIDATION_FAILED", "Use a date such as 2026-10-16.", 400);
  try {
    return ok({ turnover: await store().payoutMethods.gstTurnover(on) });
  } catch (e) {
    return payoutRefusal(e);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = adminSetGstThresholdSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().payoutMethods.setGstThreshold(parsed.data.thresholdPaise, parsed.data.reason);
    return ok({ turnover: await store().payoutMethods.gstTurnover() });
  } catch (e) {
    return payoutRefusal(e);
  }
}
