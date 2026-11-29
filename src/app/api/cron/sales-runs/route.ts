import { fail, failFromError, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { sweepQueuedRuns } from "@/lib/leadops/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LEADOPS INGESTION RAIL
 * ═══════════════════════════════════════════════════════════════════════
 *  Claims queued lead-ingestion runs and executes them. This is where the
 *  fan-out to up to twelve external APIs lives — off the request path,
 *  where `POST /api/sales/runs` used to do it inline.
 *
 *  ⚠️  IT IS A SEPARATE SCHEDULE FROM `campaign-sweep`, DELIBERATELY.
 *
 *      That route's own header argues for one cron job rather than five,
 *      and it is right about the sweeps it covers: they are all fast,
 *      internal, and about the product's own state. This one is the
 *      opposite — every unit of work is an outbound call to somebody
 *      else's API, so a rate-limited connector or a hanging socket would
 *      eat the shared budget and push the refund and payout batches off
 *      the end of it. Money sweeps must not queue behind a lead search.
 *
 *  ⚠️  AUTHORISATION IS A SHARED SECRET AND IT FAILS CLOSED (RULE 7).
 *      An unset `CRON_SECRET` means nobody can run it. Exactly the same
 *      choice `campaign-sweep` and the LeadOps webhooks make: a missing
 *      secret is never "skip the check in development".
 *
 *  ⚠️  SAFE TO RUN AS OFTEN AS YOU LIKE, AND THAT IS ENFORCED IN
 *      POSTGRES RATHER THAN PROMISED HERE.
 *
 *      `leadops_claim_runs` uses `for update skip locked`, so two
 *      overlapping sweeps claim disjoint sets rather than both claiming
 *      the same run. Ingestion itself is idempotent on
 *      `lead_activities.signal_key`, so even a claim that somehow
 *      duplicated would insert nothing twice. And a sweep with an empty
 *      queue claims nothing and calls nobody — there is no per-invocation
 *      cost to running it every minute.
 *
 *      PGlite is single-connection, so the race cannot be DEMONSTRATED
 *      locally. `skip locked` is the pattern `claim_integration_events`
 *      already uses for the same reason, and its history is the argument
 *      for using it: 060 got the claim wrong in a way that applied
 *      cleanly and made every institution webhook batch unclaimable.
 *
 *  ⚠️  IT IS NOT GATED ON `salesLoginConfigured()`.
 *
 *      `/sales` 404s when the credential is unset, so nobody could have
 *      queued a run in that state and this sweep finds nothing to do.
 *      Adding a second gate would only mean a deployment that rotated its
 *      sales credential silently stopped processing runs already queued
 *      under the old one.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * What lands in `audit_log.actor_label` on every `leadops.run_finished`
 * row this rail writes.
 *
 * ⚠️  IT NAMES THE WORKER, NOT A PERSON, AND THAT IS THE POINT. Who ASKED
 *     for the run is on `lead_ingestion_runs.requested_by_label` and is
 *     copied into the same audit row's metadata by `leadops_finish_run`.
 *     Writing the operator's name here instead would claim they were at
 *     the keyboard when the API calls went out, which they were not.
 */
const WORKER_LABEL = "cron:sales-runs";

/** How many runs one invocation will take. */
const BATCH = 5;

async function runSweep(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return fail("FORBIDDEN", "CRON_SECRET is not configured.", 403);
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return fail("FORBIDDEN", "Invalid cron credentials.", 403);
  }

  try {
    const swept = await sweepQueuedRuns(serviceStore(), WORKER_LABEL, BATCH);

    /**
     * `claimed` is reported, not just done. A sweep that answers 200
     * having claimed nothing is otherwise indistinguishable from one that
     * worked, and the count is the only thing that tells an operator — or
     * a probe — which of the two happened.
     */
    return ok({
      claimed: swept.claimed,
      runs: swept.runs.map((r) => ({
        runId: r.runId,
        platforms: r.platforms,
        targetPersona: r.targetPersona,
        inserted: r.inserted,
        skipped: r.skipped,
        merged: r.merged,
        // Named, per source. A run that lost one connector of twelve is a
        // success carrying a failure, and hiding the failure is how a
        // quietly-broken connector survives for months.
        failures: r.failures,
      })),
      failed: swept.failed,
    });
  } catch (e) {
    return failFromError(e);
  }
}

/** Vercel Cron invokes GET and automatically forwards CRON_SECRET as a Bearer token. */
export async function GET(req: Request) {
  return runSweep(req);
}

/** Kept for manual/operator invocation and non-Vercel schedulers. */
export async function POST(req: Request) {
  return runSweep(req);
}
