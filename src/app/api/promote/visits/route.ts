/**
 * 228 — the `?src=` visit beacon.
 *
 * Callable signed out, because most people arriving from a public place are
 * not signed in. What it records: the pool, the place reference, the
 * signed-in visitor's id or null, and the time. What it never records: an
 * IP address, a user agent or anything else about the visitor. The caller
 * key below is used only to rate-limit in memory and is never stored.
 *
 * Flag first, so with the feature off this does nothing and says so.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { callerKey } from "@/lib/api/rateLimit";
import { store } from "@/lib/db";
import { visitSchema } from "@/lib/promote/schemas";
import { allowBeacon, promoteEnabled, promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await promoteEnabled())) return failDisabled();

  const parsed = visitSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  if (!allowBeacon(`${callerKey(req)}:${parsed.data.campaignId}`)) {
    return fail("RATE_LIMITED", "Too many attempts. Wait a moment and try again.", 429);
  }

  try {
    return ok(await store().promote.recordVisit(parsed.data.campaignId, parsed.data.src));
  } catch (error) {
    return promoteFail(error);
  }
}
