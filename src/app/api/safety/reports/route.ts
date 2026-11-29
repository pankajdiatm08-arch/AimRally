import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { fileReportSchema } from "@/lib/api/validation";
import { getIdentity, requireAdmin } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * GET  — my own reports; `?status=open` is the admin queue.
 * POST — file a report.
 *
 * The reported party is never told who reported them. That is not a
 * courtesy: disclosing the reporter is how retaliation happens, and it is
 * the single thing that stops people reporting at all.
 */
export async function GET(req: Request) {
  const status = new URL(req.url).searchParams.get("status");

  if (status) {
    const guard = await requireAdmin();
    if (!guard.ok) return fail(guard.code, guard.message, guard.status);
    if (status !== "open" && status !== "upheld" && status !== "dismissed") {
      return fail("VALIDATION_FAILED", "status must be open, upheld or dismissed.", 422, "status");
    }
    return ok({ reports: await store().safety.queue(status) });
  }

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  return ok({ reports: await store().safety.mine(identity.userId) });
}

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = fileReportSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    // Participation is checked in the RPC: reporting someone from a session
    // you never joined is a harassment vector, not a safety feature.
    const result = await store().safety.file({
      reportedId: d.reportedId,
      sessionId: d.sessionId ?? null,
      category: d.category,
      detail: d.detail,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
