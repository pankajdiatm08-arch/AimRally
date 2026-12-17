import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { optOutCampaignControl } from "@/lib/campaigns/service";
import { z } from "zod";

const bodySchema = z.object({ reason: z.string().trim().min(10).max(500) });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await optOutCampaignControl({ campaignId: (await ctx.params).id, reason: parsed.data.reason }));
  } catch (error) {
    return failFromError(error);
  }
}
