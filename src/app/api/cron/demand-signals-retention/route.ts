/**
 * 235 — RETENTION: demand signals are deleted 90 days after they are stored.
 *
 * Runs whatever the feature flag says — rows stored while it was on are
 * still deleted on time after it goes off. Every write to a pool also purges
 * that pool's expired rows, and no reader ever sees an expired row, so this
 * sweep is the backstop for pools nobody touches. Audited in Postgres.
 *
 * Authorisation is the shared CRON_SECRET and fails closed: unset, nobody
 * can run it. Safe to run as often as you like.
 */
import { fail, failFromError, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";

export const dynamic = "force-dynamic";

async function sweep(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail("FORBIDDEN", "CRON_SECRET is not configured.", 403);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return fail("FORBIDDEN", "Invalid cron credentials.", 403);
  try {
    return ok(await serviceStore().demandSignals.purgeExpired());
  } catch (error) {
    return failFromError(error);
  }
}

export const POST = sweep;
export const GET = sweep;
