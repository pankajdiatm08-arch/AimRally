import { consume, callerKey } from "@/lib/api/rateLimit";
import { ok, fail, failFromError,failDisabled } from "@/lib/api/response";
import { searchSchema } from "@/lib/api/validation";
import { isEnabled } from "@/lib/config/flags";
import { store, type SearchFilters } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * F4 deep search + F12 ranking transparency.
 *
 * Public: somebody has to be able to look before they sign up, and a
 * search that requires an account is a search nobody uses.
 *
 * ⚠️  `rankReasons` IS PART OF THE RESPONSE, NOT A DEBUG FIELD. F12 is the
 *     reason it exists — a learner is entitled to know why one session is
 *     above another. Stripping it to slim the payload would remove the
 *     feature, not optimise it.
 *
 * Dormant verticals are unreachable here by construction: the projection
 * joins `verticals` on `enabled = true`, so no query string reaches one.
 */
export async function GET(req: Request) {
  // Keyed by caller, because this is the one expensive read available
  // without an account.
  //
  // ⚠️  IN-PROCESS ONLY, DELIBERATELY — not upgraded to the shared/Postgres
  //     limiter (sharedRateLimit.ts) alongside support/topics/cohortInvite.
  //     100 req/min is a script-and-stuck-retry backstop, not fraud
  //     prevention: search costs no money and reaches nobody's phone, and
  //     a mandatory DB round trip on every keystroke-triggered search
  //     would cost more in latency than a doubled effective limit across
  //     two instances would ever cost in abuse.
  const gate = consume("publicRead", callerKey(req));
  if (!gate.allowed) {
    return fail("RATE_LIMITED", "Too many searches. Try again shortly.", 429);
  }

  if (!(await isEnabled("enableDeepSearch"))) {
    return failDisabled();
  }

  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = searchSchema.safeParse(params);
  if (!parsed.success) {
    // A bad filter should narrow to nothing, not 422 — this is a URL a
    // person can edit by hand.
    return ok({ results: [], filtered: false });
  }

  try {
    const results = await store().discovery.search({
      query: parsed.data.query,
      vertical: parsed.data.vertical ?? null,
      language: parsed.data.language ?? null,
      maxPricePaise: parsed.data.maxPricePaise ?? null,
      freeOnly: parsed.data.freeOnly,
      limit: parsed.data.limit,
      // 193. `?states=open,in_progress`. Absent keeps the previous meaning
      // of this endpoint exactly: upcoming classes only.
      states: parsed.data.states as SearchFilters["states"],
    });
    return ok({ results, filtered: true });
  } catch (e) {
    return failFromError(e);
  }
}
