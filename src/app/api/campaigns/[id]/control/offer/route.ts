import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { respondCampaignControlOffer } from "@/lib/campaigns/service";
import { z } from "zod";

const schema = z.object({ offerId: z.string().uuid(), decision: z.enum(["accept", "decline"]) });

export async function POST(req: Request) {
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok(await respondCampaignControlOffer(parsed.data)); }
  catch (error) { return failFromError(error); }
}
