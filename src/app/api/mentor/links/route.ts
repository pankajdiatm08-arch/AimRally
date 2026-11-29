import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { profileLinkSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { validateProfileLink } from "@/lib/mentors/links";
import { addProfileLink, myLinks } from "@/lib/mentors/service";

/** The mentor's own links, whatever their review status. */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  return ok({ links: await myLinks(identity.userId) });
}

/**
 * Add a link. Always created as `pending_review` — nothing reaches a
 * learner's screen until an admin has looked at the destination.
 *
 * On rejection the validator's OWN message is returned rather than a
 * generic one: telling a mentor "invalid URL" when the real objection is
 * "shorteners hide where they go" teaches them nothing and they will try
 * again with another shortener.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableMentorProfileLinks"))) {
    return failDisabled();
  }

  const parsed = profileLinkSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const check = validateProfileLink(parsed.data.url);
  if (!check.ok) return fail(check.code, check.message, 422, "url");

  try {
    const link = await addProfileLink({
      userId: identity.userId,
      platform: check.platform,
      url: check.url,
      hostname: check.hostname,
    });
    return ok({ link, status: link.status }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
