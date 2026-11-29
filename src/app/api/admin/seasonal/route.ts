import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { seasonalEventSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    return ok(await store().v16.adminSeasonalEvents());
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Create or update a seasonal spotlight.
 *
 * ⚠️  THIS TOOK FIFTEEN FIELDS STRAIGHT FROM THE BODY AND PASSED THEM TO THE
 *     RPC UNVALIDATED. Found by `npm run verify:boundary-validation`, which
 *     lists every mutating route that reads a body without a schema.
 *
 *     Staff-scoped, so a learner could never reach it — but rule 8 is about
 *     the boundary, not about who is behind it, and two of these fields are
 *     rendered TO learners. `sourceUrl` becomes a link on the spotlight card:
 *     unconstrained it accepted `javascript:`, which is the same hole the
 *     mentor profile-link allowlist exists to close. `priority` went through
 *     `Number(b.priority ?? 50)`, so any non-numeric string reached the
 *     database as NaN.
 *
 *     Nothing about the RPC call below changed. Only the fact that its
 *     arguments are now known to be what they claim.
 */
export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = seasonalEventSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const body = parsed.data;

  try {
    const id = await store().v16.upsertSeasonalEvent({
      p_id: body.id ?? null,
      p_title: body.title,
      p_summary: body.summary ?? null,
      p_event_type: body.eventType,
      p_vertical_key: body.verticalKey ?? null,
      p_domain_key: body.domainKey ?? null,
      p_source_url: body.sourceUrl ?? null,
      p_source_label: body.sourceLabel ?? null,
      p_official: body.official,
      p_important_at: body.importantAt ?? null,
      p_visible_from: body.visibleFrom,
      p_visible_until: body.visibleUntil,
      p_priority: body.priority,
      p_cta_label: body.ctaLabel,
      p_cta_href: body.ctaHref,
      p_status: body.status,
      p_reason: body.reason,
    });
    return ok({ id }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
