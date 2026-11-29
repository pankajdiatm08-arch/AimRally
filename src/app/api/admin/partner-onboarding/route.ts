import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 306. How new tutors join, the per-track "proof required to teach here"
 * switch, and the one-tap approval queue. Scopes are checked here AND in
 * each function (they raise FORBIDDEN / SCOPE_REQUIRED themselves); every
 * change needs a reason and writes an audit row there.
 */
const reason = z.string().trim().min(3).max(500);
const patchSchema = z.union([
  z.object({ mode: z.enum(["documents", "approval", "instant"]), reason }),
  z.object({ trackKey: z.string().trim().min(1).max(60), required: z.boolean(), reason }),
]);
const approveSchema = z.object({ userId: z.string().uuid(), note: z.string().trim().max(500).optional() });

export async function GET() {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    const data = store().partnerOnboarding;
    const [mode, pending, tracks] = await Promise.all([data.mode(), data.pendingApplications(), data.tracks()]);
    return ok({ mode, pending, tracks });
  } catch (error) { return failFromError(error); }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const data = store().partnerOnboarding;
    if ("mode" in parsed.data) return ok(await data.setMode(parsed.data.mode, parsed.data.reason));
    return ok(await data.setTrackProof(parsed.data.trackKey, parsed.data.required, parsed.data.reason));
  } catch (error) { return failFromError(error); }
}

/** One-tap approval of a pending applicant, without documents ('approval' mode). */
export async function POST(request: Request) {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = approveSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().partnerOnboarding.approveApplication(parsed.data.userId, parsed.data.note ?? null);
    return ok({ approved: true });
  } catch (error) { return failFromError(error); }
}
