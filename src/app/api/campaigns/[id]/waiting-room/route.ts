import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { campaignWaitingMutationSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

async function enabled() {
  return isEnabled("enableCampaignWaitingRoom");
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await enabled())) return failDisabled();
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const { id } = await ctx.params;
  try {
    return ok({ room: await store().campaigns.waitingRoom(id) });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await enabled())) return failDisabled();
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = campaignWaitingMutationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await ctx.params;
  const data = store();

  try {
    switch (parsed.data.action) {
      case "add_resource": {
        const r = parsed.data.resource;
        const resourceId = await data.campaigns.addWaitingResource({
          campaignId: id,
          kind: r.kind,
          title: r.title,
          url: r.url ?? null,
          note: r.note ?? null,
          sortOrder: r.sortOrder,
        });
        return ok({ resourceId, room: await data.campaigns.waitingRoom(id) });
      }
      case "ask": {
        const questionId = await data.campaigns.submitWaitingQuestion(id, parsed.data.body);
        return ok({ questionId, room: await data.campaigns.waitingRoom(id) });
      }
      case "vote": {
        const vote = await data.campaigns.voteWaitingQuestion(parsed.data.questionId, parsed.data.voted);
        return ok({ vote, room: await data.campaigns.waitingRoom(id) });
      }
      case "moderate": {
        await data.campaigns.moderateWaitingQuestion(parsed.data.questionId, parsed.data.hidden);
        return ok({ room: await data.campaigns.waitingRoom(id) });
      }
    }
  } catch (error) {
    return failFromError(error);
  }
}
