import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import { setSourceEnabledSchema, upsertSourceSchema } from "@/lib/leadops/validation";

export const dynamic = "force-dynamic";

/** Every configured source, and the last twenty runs. */
export async function GET() {
  const gate = await salesGate();
  if (!gate.ok) {
    // 404 when the door is not configured, 401 when it is and this
    // caller has no cookie. Every route checks for itself: a page
    // guard does not protect an endpoint reachable with curl.
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  try {
    return ok(await serviceStore().leadops.sources());
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Create or update a source.
 *
 * ⚠️  `enabled` DEFAULTS FALSE IN THE SCHEMA AND IN THE COLUMN. A source
 *     somebody configured is not a source anybody approved, and the gap
 *     between those two is where a connector that calls the wrong API a
 *     thousand times lives. Turning it on is a separate PATCH with its
 *     own reason, so the audit log can answer "who switched this on".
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

  const parsed = upsertSourceSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    return ok(
      await serviceStore().leadops.upsertSource({
        sourceId: d.sourceId ?? null,
        platform: d.platform,
        connector: d.connector,
        authMode: d.authMode,
        label: d.label,
        personaHint: d.personaHint,
        authorisationNote: d.authorisationNote,
        config: d.config,
        secretRef: d.secretRef ?? null,
        retentionDays: d.retentionDays,
        enabled: d.enabled,
        reason: d.reason,
        // 218. "Who configured this source" is the first question after a
        // connector misbehaves, and until now the audit row answered it
        // with a NULL actor.
        actorLabel: gate.operator,
      })
    );
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * The kill switch, on its own verb.
 *
 * This is the only runtime off switch the module has, and it is per
 * source. LeadOps deliberately has no feature flag at all — the sales
 * credential decides who may reach any of it, and an unset credential
 * means `/sales` does not exist. What a credential cannot do is stop a
 * misconfigured connector calling somebody else's API in a loop, and
 * that is what this stops.
 */
export async function PATCH(request: Request) {
  const gate = await salesGate();
  if (!gate.ok) {
    // 404 when the door is not configured, 401 when it is and this
    // caller has no cookie. Every route checks for itself: a page
    // guard does not protect an endpoint reachable with curl.
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  const parsed = setSourceEnabledSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const data = serviceStore();
  try {
    const { sources } = await data.leadops.sources();
    const existing = sources.find((s) => s.id === parsed.data.sourceId);
    if (!existing) return fail("NOT_FOUND", "No such source.", 404);

    return ok(
      await data.leadops.upsertSource({
        sourceId: existing.id,
        platform: existing.platform,
        connector: existing.connector,
        authMode: existing.authMode,
        label: existing.label,
        personaHint: existing.personaHint,
        authorisationNote: existing.authorisationNote,
        retentionDays: existing.retentionDays,
        /**
         * ⚠️  CARRIED THROUGH EXPLICITLY, AND OMITTING IT ERASED IT.
         *
         *     This read-then-write re-sends every field, and `config` was
         *     the one it missed. The repository then turned the missing
         *     field into `{}`, so switching a source off and on again
         *     destroyed its connector arguments — `{ query: "python
         *     mentor" }` became `{}` — and the next run failed with "no
         *     query configured" while nothing said the configuration had
         *     been deleted.
         *
         *     Both halves are fixed: the repository now sends NULL for an
         *     omitted config, which the RPC reads as "leave it alone",
         *     and this caller states the value anyway. Belt and braces on
         *     purpose: a toggle is the action most likely to be re-written
         *     by somebody who does not know about either rule.
         */
        config: existing.config,
        enabled: parsed.data.enabled,
        reason: parsed.data.reason,
        // The kill switch is the one action where "who" matters most.
        actorLabel: gate.operator,
      })
    );
  } catch (e) {
    return failFromError(e);
  }
}
