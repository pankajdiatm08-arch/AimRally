import { ok, fail, failValidation } from "@/lib/api/response";
import { setPayoutUpiSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { payoutRefusal } from "@/lib/payments/payoutRefusal";

/**
 * 283. The UPI ID a partner is paid at when payouts are made by hand or by a
 * payout API. Rule 9: a UPI ID only — a bank account number, IFSC or PAN is
 * refused here (Zod) and again in Postgres. Readable by the partner and by
 * finance; every change is audited.
 */
export async function GET() {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok({ setup: await store().payoutMethods.mySetup() });
  } catch (e) {
    return payoutRefusal(e);
  }
}

export async function POST(req: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = setPayoutUpiSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().payoutMethods.setMyUpi(parsed.data.vpa));
  } catch (e) {
    return payoutRefusal(e);
  }
}
