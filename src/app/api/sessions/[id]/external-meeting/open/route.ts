import { fail, failDisabled, failFromError, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Open Mentorpool's class workspace for the already-configured external room. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!(await isEnabled("enableExternalMeetingHandoff"))) return failDisabled();
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    return ok(await store().externalDelivery.open(id));
  } catch (error) {
    return failFromError(error);
  }
}
