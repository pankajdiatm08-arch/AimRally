import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 306. What a reviewer checked about a Learning Partner — shown on their
 * profile as a badge ("✓ Identity checked"). Verification scope, never
 * platform: the person clearing the verification queue records these.
 * A reviewer cannot record or withdraw a check about themselves (SELF_REVIEW).
 */
const recordSchema = z.object({
  userId: z.string().uuid(),
  kind: z.enum(["identity", "result", "work_experience", "certification", "qualification"]),
  evidence: z.enum([
    "admit_card", "government_id", "video_call", "result_document",
    "work_proof", "certificate", "degree", "digilocker_link", "other",
  ]),
  note: z.string().trim().max(500).optional(),
});
const revokeSchema = z.object({ checkId: z.string().uuid(), reason: z.string().trim().min(3).max(500) });

export async function GET(request: Request) {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const userId = z.string().uuid().safeParse(new URL(request.url).searchParams.get("userId"));
  if (!userId.success) return failValidation(userId.error);
  try {
    return ok({ checks: await store().partnerOnboarding.checksFor(userId.data) });
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = recordSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().partnerOnboarding.recordCheck(parsed.data));
  } catch (error) { return failFromError(error); }
}

export async function DELETE(request: Request) {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = revokeSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().partnerOnboarding.revokeCheck(parsed.data.checkId, parsed.data.reason));
  } catch (error) { return failFromError(error); }
}
