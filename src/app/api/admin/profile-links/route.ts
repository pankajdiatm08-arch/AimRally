import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { reviewProfileLinkSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { listPendingLinks, reviewProfileLink } from "@/lib/mentors/service";

/** The review queue: links awaiting a human look at the destination. */
export async function GET() {
  const guard = await requireScope("verification"); // 272: the scope the database now requires too
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  return ok({ links: await listPendingLinks() });
}

/**
 * Approve or reject. The RPC records actor, action, the URL and the reason
 * in the audit log in the same transaction — reviewing a link is a
 * judgement about a specific destination, and destinations change.
 */
export async function POST(req: Request) {
  const guard = await requireScope("verification"); // 272: the scope the database now requires too
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = reviewProfileLinkSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const result = await reviewProfileLink({
      linkId: d.linkId,
      decision: d.decision,
      note: (d.note ?? "").trim() || null,
    });
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
