import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import {
  assignLeadSchema,
  logOutreachSchema,
  suppressLeadSchema,
} from "@/lib/leadops/validation";

export const dynamic = "force-dynamic";

/**
 * The three things a sales user DOES to a lead: assign it, log what
 * happened, or record that the person asked to be left alone.
 *
 * One route with an `action` discriminator rather than three, because
 * all three are the same shape — gate, validate, one RPC, one audit row
 * written inside it — and three near-identical files drift.
 *
 * ⚠️  THE GATE BELOW IS NOT THE ONLY THING STOPPING A STRANGER. Under
 *     217 the LeadOps tables carry RLS with no policy and EXECUTE on
 *     every LeadOps function is revoked from `authenticated` — so a
 *     signed-in product user who reached this handler somehow would
 *     still read and write nothing. This check is the early, nameable
 *     refusal; PostgreSQL is the enforcement.
 *
 * ⚠️  ALL THREE PASS `gate.operator` AS `actorLabel` (218). These are the
 *     actions a person later has to justify — who assigned this lead, who
 *     called them, who recorded that they asked to be left alone — and
 *     until 218 every one of them was audited with a NULL actor because a
 *     sales caller has no Supabase session. The name comes out of the
 *     HMAC-signed cookie, so it is evidence rather than a claim, and it
 *     goes to `audit_log.actor_label` rather than `actor_id`.
 */
export async function POST(request: Request) {
  const gate = await salesGate();
  if (!gate.ok) {
    // 404 when the door is not configured, 401 when it is and this
    // caller has no cookie. Every route checks for itself: a page
    // guard does not protect an endpoint reachable with curl.
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  const body: unknown = await request.json().catch(() => ({}));
  const action =
    typeof body === "object" && body !== null && "action" in body
      ? String((body as { action: unknown }).action)
      : "";

  const data = serviceStore();

  try {
    if (action === "assign") {
      const parsed = assignLeadSchema.safeParse(body);
      if (!parsed.success) return failValidation(parsed.error);
      const result = await data.leadops.assign(
        parsed.data.leadId,
        parsed.data.ownerUserId,
        parsed.data.reason,
        gate.operator
      );
      return ok(result);
    }

    if (action === "outreach") {
      const parsed = logOutreachSchema.safeParse(body);
      if (!parsed.success) return failValidation(parsed.error);
      const d = parsed.data;
      const result = await data.leadops.logOutreach({
        leadId: d.leadId,
        channel: d.channel,
        direction: d.direction,
        outcome: d.outcome,
        startedAt: d.startedAt ?? null,
        endedAt: d.endedAt ?? null,
        notes: d.notes ?? null,
        nextActionAt: d.nextActionAt ?? null,
        recordingUrl: d.recordingUrl ?? null,
        recordingConsentAt: d.recordingConsentAt ?? null,
        actorLabel: gate.operator,
      });
      return ok(result);
    }

    if (action === "suppress") {
      const parsed = suppressLeadSchema.safeParse(body);
      if (!parsed.success) return failValidation(parsed.error);
      const result = await data.leadops.suppress(
        parsed.data.leadId,
        parsed.data.reason,
        parsed.data.source,
        gate.operator
      );
      return ok(result);
    }

    return fail("VALIDATION_FAILED", "Unknown action.", 422, "action");
  } catch (e) {
    return failFromError(e);
  }
}
