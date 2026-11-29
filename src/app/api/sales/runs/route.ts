import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import { startRunSchema } from "@/lib/leadops/validation";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One run's progress.
 *
 * ⚠️  THIS EXISTS BECAUSE THE QUEUE CREATED A REPORTING GAP, AND FILLING
 *     IT WITH AN ANIMATION WOULD HAVE BEEN WORSE THAN LEAVING IT.
 *
 *     Moving the fan-out off the request path (see POST below) means the
 *     response can no longer carry counts — and the console was still
 *     rendering them, so an operator saw "undefined new, undefined
 *     matched somebody we already had". The honest repair is for the page
 *     to be able to ASK, which is this; the dishonest one is a spinner
 *     that tracks nothing and never resolves.
 *
 *     It returns the stored row and nothing else. `status` is the
 *     authority: `queued` means nothing has been fetched, `running` means
 *     a worker holds it, and the counts are meaningful only once it is
 *     `success` or `failed`.
 *
 *     404 when the run has aged out of the last twenty, rather than a
 *     guess. The console treats that as "cannot tell you any more" and
 *     points at the run list, which is the truthful answer.
 */
export async function GET(request: Request) {
  const gate = await salesGate();
  if (!gate.ok) {
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  const runId = new URL(request.url).searchParams.get("runId");
  if (!runId || !UUID.test(runId)) {
    return fail("VALIDATION_FAILED", "Name a run id.", 422, "runId");
  }

  try {
    const run = await serviceStore().leadops.runById(runId);
    if (!run) return fail("NOT_FOUND", "No such run, or it is no longer recent.", 404);
    return ok(run);
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Queue a MULTI-PLATFORM, PERSONA-TARGETED search.
 *
 * ⚠️  THE PERSONA IS A PROPERTY OF THE RUN, NOT OF THE SOURCE. The same
 *     Reddit source is used to look for partners on Monday and learners
 *     on Tuesday; a persona baked into the source could not express
 *     that, and would quietly mislabel every lead the second time.
 *
 * ⚠️  THIS HANDLER CALLS NO EXTERNAL API. IT USED TO CALL TWELVE (218).
 *
 *     Until 218 this route ran the whole fan-out inline while a browser
 *     waited. It was bounded — twelve sources by schema cap, each one
 *     switchable off — which made it survivable rather than correct: a
 *     request handler that calls somebody else's API twelve times is
 *     discovered in production under a platform timeout, with the run row
 *     stuck at `running` and nothing able to resume it.
 *
 *     Now it writes ONE row and returns. `POST /api/cron/sales-runs`
 *     claims queued runs and does the work, on the same rail and with the
 *     same `CRON_SECRET` discipline as `/api/cron/campaign-sweep`.
 *
 * ⚠️  THE SOURCES ARE STILL CHECKED HERE, AND AGAIN AT EXECUTION.
 *
 *     Here so the refusal names WHICH source is off while the operator is
 *     still looking at the screen. Again in the worker because the gap
 *     between queueing and claiming is exactly when somebody switches a
 *     misbehaving source off, and the kill switch has to apply to work
 *     already queued or it is not a kill switch.
 *
 * ⚠️  IT RETURNS `status: "queued"`, AND THE UI MUST SAY SO. A response
 *     shaped like a finished run — counts of zero — would read as "your
 *     search found nothing", which is a different and much worse answer
 *     than "not yet run".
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

  const parsed = startRunSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { sourceIds, targetPersona, reason } = parsed.data;

  const data = serviceStore();
  try {
    const { sources } = await data.leadops.sources();
    const chosen = sources.filter((s) => sourceIds.includes(s.id));

    if (chosen.length !== new Set(sourceIds).size) {
      return fail("NOT_FOUND", "One of those sources does not exist.", 404);
    }

    // Refused here as well as in `leadops_enqueue_run`, so the console can
    // name WHICH source is off rather than showing a generic refusal.
    const off = chosen.find((s) => !s.enabled);
    if (off) {
      return fail(
        "SOURCE_DISABLED",
        `${off.label} is configured but has not been approved to run. Switch it on first.`,
        409,
        "sourceIds"
      );
    }

    const queued = await data.leadops.enqueueRun({
      sourceIds,
      targetPersona,
      reason,
      // The gate-verified operator. Reaches `audit_log.actor_label` and
      // `lead_ingestion_runs.requested_by_label` — never `actor_id`.
      actorLabel: gate.operator,
    });

    return ok(queued);
  } catch (e) {
    return failFromError(e);
  }
}
