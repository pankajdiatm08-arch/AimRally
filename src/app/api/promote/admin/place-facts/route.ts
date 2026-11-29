/**
 * 246 — the facts staff keep about each approved place, and the topics a
 * place can be about. `platform` scope; not gated on the flag, so places are
 * checked before organisers are switched on.
 */
import { fail, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().promote.adminPlaceFacts());
  } catch (error) {
    return promoteFail(error);
  }
}
