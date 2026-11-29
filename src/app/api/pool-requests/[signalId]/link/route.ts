import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { linkPoolRequestSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { linkPoolRequestCampaign } from "@/lib/pooling/service";

/** Called once the anchor actually opens a real campaign from a matched request. */
export async function POST(request: Request, { params }: { params: Promise<{ signalId: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { signalId } = await params;
  const parsed = linkPoolRequestSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await linkPoolRequestCampaign(signalId, parsed.data.campaignId);
    return ok(null);
  } catch (error) { return failFromError(error); }
}
