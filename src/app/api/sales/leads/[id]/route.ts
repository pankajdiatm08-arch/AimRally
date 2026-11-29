import { fail, failFromError, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";

export const dynamic = "force-dynamic";

/**
 * One lead, with every account, contact route, observation and outreach
 * attached.
 *
 * This is the only surface that returns a contact VALUE. The board shows
 * that a phone number exists and on what basis; seeing the number itself
 * takes a deliberate navigation, and that navigation is a row in
 * `audit_log` only when something is DONE with it — reading is not
 * audited, and pretending otherwise by logging every open would make the
 * audit trail unreadable rather than safer.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await salesGate();
  if (!gate.ok) {
    // 404 when the door is not configured, 401 when it is and this
    // caller has no cookie. Every route checks for itself: a page
    // guard does not protect an endpoint reachable with curl.
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  const { id } = await context.params;
  try {
    return ok(await serviceStore().leadops.detail(id));
  } catch (e) {
    return failFromError(e);
  }
}
