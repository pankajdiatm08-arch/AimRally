import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import { leadBoardQuerySchema } from "@/lib/leadops/validation";

export const dynamic = "force-dynamic";

/**
 * The merged, deduplicated, scored board.
 *
 * ⚠️  ONE LIST ACROSS EVERY PLATFORM, NOT ONE LIST PER PLATFORM. The
 *     filter narrows which platforms are INCLUDED; it never splits the
 *     result, because the same human found on YouTube and on Reddit is
 *     one row and splitting by platform would show them twice.
 *
 * Read as a query string rather than a POST body because it is a read,
 * and a read that cannot be linked to is a read nobody can share with a
 * colleague. `platforms` repeats: `?platforms=youtube&platforms=reddit`.
 */
export async function GET(request: Request) {
  const gate = await salesGate();
  if (!gate.ok) {
    // 404 when the door is not configured, 401 when it is and this
    // caller has no cookie. Every route checks for itself: a page
    // guard does not protect an endpoint reachable with curl.
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  const url = new URL(request.url);
  const platforms = url.searchParams.getAll("platforms").filter(Boolean);
  const limit = url.searchParams.get("limit");

  const parsed = leadBoardQuerySchema.safeParse({
    stage: url.searchParams.get("stage") ?? null,
    persona: url.searchParams.get("persona") ?? null,
    platforms: platforms.length ? platforms : null,
    query: url.searchParams.get("q") ?? null,
    limit: limit === null ? undefined : Number(limit),
  });
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await serviceStore().leadops.board(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}
