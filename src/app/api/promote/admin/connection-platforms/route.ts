/**
 * 237 — the copy for each connectable platform (names, descriptions, help
 * text, and the post it shares per language). DATA, edited by staff; the
 * code keeps only the platform keys.
 *
 * `requireScope("platform")`, like 228's catalog, and not gated on the flag
 * for the same reason: the words have to be right before organisers are on.
 * Postgres re-checks the scope and audits every change.
 */
import { fail, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { connectionsFail } from "@/lib/promote/connections/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok({ platforms: await store().promoteConnections.adminPlatforms() });
  } catch (error) {
    return connectionsFail(error);
  }
}
