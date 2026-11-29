import "server-only";
import { safeNext } from "@/lib/auth/session";
import { serviceStore } from "@/lib/db";

export const CAMPAIGN_REQUEST_AUTH_RETURN_FLAG = "enableCampaignRequestAuthReturn";
export const CAMPAIGN_REQUEST_AUTH_FALLBACK = "/discover";

/**
 * The only return path this acquisition flow is allowed to carry through
 * authentication. Keeping the allow-list here means the campaign gate,
 * sign-in doors, sign-up and username setup cannot each grow their own
 * slightly different `next` check.
 */
export function campaignRequestReturnPath(raw: string | null | undefined): string | null {
  const target = safeNext(raw ?? null, "");
  if (!target) return null;

  const pathname = target.split(/[?#]/, 1)[0];
  return pathname === "/campaigns/new" ? target : null;
}

/**
 * The master flag is a real undo control, including after a link has already
 * been issued. Preserve every ordinary internal `next` route, but send a
 * campaign-form return to the normal signed-in destination once its rollout
 * is off.
 */
export function campaignRequestAuthDestination(
  raw: string | null | undefined,
  enabled: boolean,
): string {
  const target = safeNext(raw ?? null);
  return campaignRequestReturnPath(target) && !enabled
    ? CAMPAIGN_REQUEST_AUTH_FALLBACK
    : target;
}

/**
 * Resolve the campaign return for the account that has just authenticated.
 * This is deliberately per-user: an existing mentor must not inherit a
 * learner-acquisition experiment merely because they opened an old link.
 * A missing flag row or an unavailable flag store fails closed to the normal
 * signed-in destination.
 */
export async function campaignRequestAuthDestinationForUser(
  raw: string | null | undefined,
  userId: string,
): Promise<string> {
  const target = safeNext(raw ?? null);
  if (!campaignRequestReturnPath(target)) return target;

  try {
    const flag = await serviceStore().config.flagForUser(
      CAMPAIGN_REQUEST_AUTH_RETURN_FLAG,
      userId,
      null,
    );
    return campaignRequestAuthDestination(target, flag.enabled);
  } catch {
    return CAMPAIGN_REQUEST_AUTH_FALLBACK;
  }
}

/** Build an internal auth link without ever serialising an absent return path. */
export function authReturnHref(path: "/login" | "/login/phone" | "/signup", next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
