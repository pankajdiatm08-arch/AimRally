import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { profileLinkSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { validateProfileLink } from "@/lib/mentors/links";
import { removeProfileLink, updateProfileLink } from "@/lib/mentors/service";

/**
 * Change a destination. The link returns to `pending_review` and the prior
 * decision is cleared — enforced by a database trigger as well as here,
 * because an approved-then-repointed link is the whole attack.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableMentorProfileLinks"))) {
    return failDisabled();
  }

  const { id } = await ctx.params;
  const parsed = profileLinkSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const check = validateProfileLink(parsed.data.url);
  if (!check.ok) return fail(check.code, check.message, 422, "url");

  try {
    const link = await updateProfileLink({
      userId: identity.userId,
      linkId: id,
      platform: check.platform,
      url: check.url,
      hostname: check.hostname,
    });
    return ok({
      link,
      status: link.status,
      note: "Changing a link returns it to review, so it is hidden from your public profile until approved.",
    });
  } catch (e) {
    return failFromError(e);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;

  try {
    await removeProfileLink(identity.userId, id);
    return ok({ deleted: true });
  } catch (e) {
    return failFromError(e);
  }
}
