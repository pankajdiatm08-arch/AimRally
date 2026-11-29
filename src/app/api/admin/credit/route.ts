import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A staff adjustment to somebody's store credit (159).
 *
 * ⚠️  THIS EXISTS BECAUSE THE LEDGER CANNOT BE EDITED. An append-only table
 *     with no correction path forces somebody to a database console the
 *     first time a mistake needs undoing — so the correction is a first-class
 *     operation that posts an entry rather than changing one.
 *
 * ⚠️  `finance` OR `platform`, and a ten-character reason. The learner can
 *     see this entry on their own credit page, so the reason is written for
 *     them, not for us.
 */
const schema = z.object({
  userId: z.string().uuid(),
  // Signed: negative corrects an over-credit. Integer paise, never a float.
  deltaPaise: z.number().int().refine((v) => v !== 0, "An adjustment of zero changes nothing"),
  reason: z.string().trim().min(10, "The learner can see this — say why").max(1000),
});

export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const balancePaise = await store().payments.adjustCredit(
      parsed.data.userId, parsed.data.deltaPaise, parsed.data.reason
    );
    return ok({ userId: parsed.data.userId, balancePaise }, 201);
  } catch (error) {
    return failFromError(error);
  }
}

/** What somebody's balance is, for a support conversation. */
export async function GET(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return fail("VALIDATION_FAILED", "Which learner?", 422);

  try {
    const data = store();
    return ok({
      balancePaise: await data.payments.creditBalance(userId),
      ledger: await data.payments.creditLedger(userId, 50),
    });
  } catch (error) {
    return failFromError(error);
  }
}
