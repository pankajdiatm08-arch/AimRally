/**
 * 228 — the staff catalog of public places.
 *
 * ⚠️  `requireScope("platform")`, never bare `requireAdmin()`: the catalog is
 *     curated platform content, the same scope as seasonal spotlights and
 *     search synonyms. Postgres re-checks the scope inside every function.
 *
 * ⚠️  NOT GATED ON `enablePromoteChannels`, deliberately, matching
 *     /api/admin/faq-review: the catalog must exist before organisers are
 *     switched on, and switching the feature off must not take away the
 *     screen for suggestions already waiting.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { adminChannelSchema, adminFiltersSchema } from "@/lib/promote/schemas";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const params = new URL(req.url).searchParams;
  const filters = adminFiltersSchema.safeParse({
    kind: params.get("kind") || undefined,
    vertical: params.get("vertical") || undefined,
    language: params.get("language") || undefined,
    state: params.get("state") || undefined,
  });
  if (!filters.success) return failValidation(filters.error);

  try {
    return ok(await store().promote.adminList(filters.data));
  } catch (error) {
    return promoteFail(error);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminChannelSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { reason, ...input } = parsed.data;

  try {
    const channel = await store().promote.adminSave(null, input, reason);
    return ok({ channel }, 201);
  } catch (error) {
    return promoteFail(error);
  }
}
