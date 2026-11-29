import { ok, fail } from "@/lib/api/response";
import { publicProfile } from "@/lib/mentors/service";

/**
 * The public mentor profile.
 *
 * 404 — not 403, and not a partial payload — for anyone who is not an
 * active verified mentor. A pending mentor's claimed title must not be
 * disclosed anywhere, and a 403 would itself confirm the account exists.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const profile = await publicProfile(id);
  if (!profile) return fail("NOT_FOUND", "No such mentor.", 404);

  return ok({ mentor: profile });
}
