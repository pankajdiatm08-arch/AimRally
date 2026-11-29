import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { mergeTopicsSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { serviceStore, store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Preview what a merge would move, before anybody commits to it.
 *
 * serviceStore(), not store(): `topic_follows` RLS (032) is owner-only
 * with no admin clause, unlike the tables next to it, so the caller's own
 * session would only ever see its own follow. See the note on
 * `communityRepo.topicMergePreview`. Read-only, and nothing sensitive by
 * it — the same counts are already public through unmet_demand().
 */
export async function GET(req: Request) {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const url = new URL(req.url);
  const source = url.searchParams.get("source")?.trim() ?? "";
  const target = url.searchParams.get("target")?.trim() ?? "";
  if (!source || !target) {
    return fail("VALIDATION_FAILED", "Provide both a source and a target topic.", 422);
  }
  if (source === target) {
    return fail("CONFLICT", "Source and target must be different topics.", 409);
  }

  try {
    const admin = serviceStore();
    const [sourcePreview, targetPreview] = await Promise.all([
      admin.community.topicMergePreview(source),
      admin.community.topicMergePreview(target),
    ]);

    if (!sourcePreview) return fail("NOT_FOUND", "That source topic does not exist.", 404);
    if (!targetPreview) return fail("NOT_FOUND", "That target topic does not exist.", 404);

    return ok({ source: sourcePreview, target: targetPreview });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Commit the merge. `store()`, not serviceStore() — `merge_topics` checks
 * `has_scope(auth.uid(), 'safety')` itself and audits the actor, so this
 * has to run as the admin's own session or the RPC sees no uid at all.
 */
export async function POST(req: Request) {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = mergeTopicsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().community.mergeTopics(
      parsed.data.source, parsed.data.target, parsed.data.reason
    );
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
