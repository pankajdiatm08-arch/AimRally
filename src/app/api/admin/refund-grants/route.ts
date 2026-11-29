import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The staff refund matrix (158/159): who may refund, who may set terms, and
 * on which rail — at platform, mentor, mentor-group, institution or
 * institution-group.
 *
 * ⚠️  `finance` OR `platform`, NOT `admin`. Being staff is not the same as
 *     being allowed to decide who may move money; the scope exists so a
 *     verification reviewer cannot.
 *
 * ⚠️  A REASON IS REQUIRED ON EVERY GRANT. Ten characters, checked here and
 *     again by the CHECK on the table. These rows withhold capability from
 *     named people, and "why is my refund button gone" needs an answer that
 *     is not "somebody changed a row".
 */
const upsertSchema = z.object({
  scope: z.enum(["platform", "mentor", "mentor_group", "institution", "institution_group"]),
  subjectId: z.string().uuid().nullish(),
  canInitiate: z.boolean(),
  canSetPolicy: z.boolean(),
  allowedTiers: z.array(z.enum(["flexible", "standard", "strict"])).min(1).nullish(),
  defaultRefundRail: z.enum(["cash", "credit"]).nullish(),
  allowLearnerRailChoice: z.boolean().nullish(),
  reason: z.string().trim().min(10, "Say why in at least ten characters").max(1000),
}).refine(
  (v) => (v.scope === "platform") === (v.subjectId == null),
  { message: "Only the platform row has no subject", path: ["subjectId"] }
);

export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok({ grants: await store().payments.refundGrants() });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = upsertSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().payments.upsertRefundGrant(parsed.data), 201);
  } catch (error) {
    return failFromError(error);
  }
}
