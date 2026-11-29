import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { declineInvite } from "@/lib/campaigns/service";

/** Declining changes the invite and nothing else — the pool count is untouched. */
export async function POST(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { token } = await ctx.params;

  try {
    await declineInvite(token);
    return ok({ status: "declined" });
  } catch (e) {
    return failFromError(e);
  }
}
