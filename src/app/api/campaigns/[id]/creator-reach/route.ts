import { fail, failDisabled, failFromError, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { campaignCreatorInsightsOn } from "@/lib/campaigns/creatorInsights";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * This endpoint does not accept viewer data, but it still writes an
 * aggregate-event row. Require the browser's JSON fetch from this app so a
 * cross-site HTML form cannot inflate a signed-in person's campaign views.
 */
function isSameOriginJsonRequest(request: Request): boolean {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json(?:;|$)/i.test(contentType)) return false;

  const originText = request.headers.get("origin");
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "")
    .split(",")[0]?.trim() ?? "";
  if (!originText || !host) return false;

  try {
    const origin = new URL(originText);
    if (origin.host !== host) return false;
    const forwardedProto = (request.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() ?? "";
    return !forwardedProto || origin.protocol === `${forwardedProto}:`;
  } catch {
    return false;
  }
}

/**
 * The private creator card polls this aggregate. The RPC is the authority for
 * ownership and the privacy floor; this route keeps a disabled feature off
 * the HTTP surface too.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await campaignCreatorInsightsOn())) return failDisabled();
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  try {
    return ok(await store().campaigns.creatorReach(id));
  } catch (error) {
    return failFromError(error);
  }
}

/**
 * A detail-page beacon calls this after a short visible dwell. It intentionally
 * returns a harmless false result for a signed-out visitor: an anonymous
 * request must not be counted, and the beacon must not turn the public page
 * into a visible auth/error state.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await campaignCreatorInsightsOn())) return failDisabled();
  if (!isSameOriginJsonRequest(request)) return fail("FORBIDDEN", "Campaign reach accepts same-origin views only.", 403);
  if (!(await getIdentity())) return ok({ recorded: false });

  const { id } = await ctx.params;
  try {
    return ok(await store().campaigns.recordCreatorView(id));
  } catch (error) {
    return failFromError(error);
  }
}
